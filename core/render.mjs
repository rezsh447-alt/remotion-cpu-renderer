/** Evaluates frames on all cores, draws them in order and encodes them. The workers stay up between jobs. */
import {spawn, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {native} from '../native/build.mjs';
import {Threads} from './threads.mjs';

/** Trouble that a second try may get over: a lost drawing process, a stuck encoder. */
const again = (e) => Object.assign(e, {again: true});

/** The drawing process (native/worker.rs): one request, one answer, in order. */
class Drawer {
  constructor() {
    this.p = spawn(native(), [String(process.pid)], {stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true});
    this.waiting = [];
    this.buf = [];
    this.size = 0;
    this.need = 4;
    this.log = '';
    this.p.stderr.on('data', (d) => (this.log = (this.log + d).slice(-4000)));
    this.p.stdout.on('data', (d) => this.read(d));
    this.p.on('exit', (code) => {
      this.dead = again(new Error(`The drawing process stopped (${code}). ${this.log.trim().split('\n').slice(-3).join(' ')}`));
      for (const w of this.waiting.splice(0)) w.reject(this.dead);
    });
    this.p.stdin.on('error', () => {});
    this.gone = new Promise((r) => this.p.once('exit', r));
    this.ready = new Promise((resolve, reject) => this.waiting.push({resolve, reject})).then((r) => (this.name = r.head.ready));
    this.ready.catch(() => {});
  }
  read(d) {
    this.buf.push(d);
    this.size += d.length;
    while (this.size >= this.need) {
      const all = this.buf.length > 1 ? Buffer.concat(this.buf) : this.buf[0], n = 4 + all.readUInt32LE(0);
      this.buf = [all];
      if (all.length < n) return void (this.need = n);
      const head = JSON.parse(all.toString('utf8', 4, n)), end = n + head.bytes;
      if (all.length < end) return void (this.need = end);
      const w = this.waiting.shift(), data = Buffer.from(all.subarray(n, end));
      this.buf = [all.subarray(end)];
      this.size = all.length - end;
      this.need = 4;
      if (head.error) w.reject(new Error(head.error));
      else w.resolve({head, data});
    }
  }
  send(message, blob) {
    if (this.dead) return Promise.reject(this.dead);
    const text = Buffer.from(JSON.stringify(message)), size = Buffer.alloc(4);
    size.writeUInt32LE(text.length);
    // every part must be written, even when the pipe is already full
    let free = this.p.stdin.write(Buffer.concat([size, text]));
    if (blob) free = this.p.stdin.write(blob);
    this.drain = free ? null : new Promise((r) => this.p.stdin.once('drain', r));
    return new Promise((resolve, reject) => this.waiting.push({resolve, reject}));
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), gb = (mb) => `${(mb / 1024).toFixed(1)} GB`;
/** Removes a half-made file. The encoder of a lost process holds it for a moment longer, and would write into the new one. */
export async function discard(file) {
  for (let i = 0; i < 150; i++) {
    try {
      for (const end of ['.part', '.log']) fs.rmSync(file + end, {force: true});
      return;
    } catch {
      await sleep(100);
    }
  }
  throw new Error(`Another program holds ${file}.part`);
}
export class Studio {
  /** `workers`: the most threads to use; by default what the processor and the free memory allow. `say(text)` hears what
   *  happens on the way: fewer threads, a second try. */
  constructor({workers = Math.min(10, Math.max(2, os.availableParallelism() - 4)), say = (t) => console.error(t)} = {}) {
    this.most = workers;
    this.threads = new Threads(workers);
    this.say = say;
    this.changed = -Infinity;
    this.lock = Promise.resolve();
  }
  get drawer() {
    if (!this._drawer || this._drawer.dead) this._drawer = new Drawer();
    return this._drawer;
  }
  /** One job at a time. */
  exclusive(work) {
    const run = this.lock.then(async () => {
      try {
        return await work();
      } finally {
        this.threads.drop();
      }
    });
    this.lock = run.catch(() => {});
    return run;
  }
  /** Ends the running job as soon as it can, with an error. */
  stop(why = 'Stopped') {
    this.stopped = new Error(why);
  }

  /** An answer of the drawing process, or an error when it takes minutes: then it is stuck and gets ended. */
  async answer(promise, what) {
    let timer;
    const late = new Promise((_, no) => (timer = setTimeout(() => {
      this._drawer.p.kill();
      no(again(new Error(`The drawing process did not answer for 3 minutes (${what})`)));
    }, 180000)));
    try {
      const r = await Promise.race([promise, late]);
      if (r.head.s) this.state = r.head.s;
      return r;
    } finally {
      clearTimeout(timer);
    }
  }
  async look() {
    return (await this.answer(this.drawer.send({cmd: 'status'}), 'status')).head.s;
  }
  /** Keeps the work within what this computer has: uses fewer threads when memory runs short, and ends
   *  with an error before the memory or the disk is full. */
  async fit() {
    if (this.stopped) throw this.stopped;
    let s = this.state;
    if (!s) return;
    if (s.disk < 1500) throw new Error(`Only ${gb(s.disk)} are free on the disk`);
    const now = performance.now(), {count} = this.threads;
    if ((s.commit < 3500 || s.ram < 700) && now - this.changed > 2500) {
      if (s.commit < 1000 && count <= 2) throw new Error(`Only ${gb(s.commit)} of memory are free: close other programs`);
      if (count > 2) {
        this.threads.resize(Math.max(2, count - 2));
        this.changed = now;
        this.say(`Memory is short (${gb(Math.min(s.commit, s.ram))} free): going on with ${this.threads.count} threads`);
      }
    } else if (count < this.most && s.commit > 7000 && s.ram > 3000 && now - this.changed > 15000) {
      this.threads.resize(count + 1);
      this.changed = now;
    }
  }
  /** Before the first frame: only as many threads as the free memory can feed. A 4K frame is about
   *  twice the work to hold. */
  async begin(scale = 1) {
    const s = (this.state = await this.look());
    await this.fit();
    this.threads.resize(Math.max(2, Math.min(this.most, Math.floor((s.commit - 5500) / (400 + 150 * scale * scale)))));
  }

  /** The frames of a list in order. They are evaluated ahead of their use, as many as fit the memory. */
  async *evaluate(program, list, {scale = 1, background = '#000'}) {
    const made = [], room = 2 ** 20 * Math.min(1536, Math.max(256, ((this.state || {}).commit || 6000) / 6));
    let next = 0, size = 0;
    for (let i = 0; i < list.length; i++) {
      while (next < list.length && made.length < this.threads.count + 4 && (!made.length || (made.length + 3) * size < room)) {
        const job = this.threads.frame({url: program.url, frame: list[next++], scale, background});
        job.catch(() => {});
        made.push(job);
      }
      const m = await made.shift();
      size = Math.max(m.blob.length, size * 0.95);
      yield m;
    }
  }

  /** Stills: returns [{frame, width, height, rgb, warnings}]; with `each(still)` they are handed over one by one. */
  stills(program, frames, {scale = 1, background, dither = 1, each} = {}) {
    return this.exclusive(async () => {
      await this.begin(scale);
      const out = [];
      let i = 0;
      for await (const m of this.evaluate(program, frames, {scale, background})) {
        await this.fit();
        const r = await this.answer(this.drawer.send({cmd: 'frame', sink: 'rgb', dither, ...m.head}, m.blob), `frame ${frames[i]}`);
        this.threads.done(m.blob);
        const still = {frame: frames[i++], width: m.head.w, height: m.head.h, rgb: r.data, warnings: m.warnings, ms: m.ms};
        if (each) await each(still);
        else out.push(still);
      }
      return out;
    });
  }

  /** Renders frames [from, to) to a silent MP4. `blur` > 1 averages that many sub-frames over half a frame. With `cut` the
   *  film is made in pieces of so many frames: `file` is then a function of a piece's first and last frame, and pieces
   *  that are there already are kept. Beside each piece lies a list of what is heard in its frames, `<piece>.json`; a piece
   *  without it is made again. `sounds` of the result is that list for all frames. */
  video(program, file, {from = 0, to = program.frames, fps = program.fps, scale = 1, blur = 1, quality = 17, background, progress, cut} = {}) {
    return this.exclusive(async () => {
      const start = performance.now(), total = to - from, warnings = new Map(), sounds = new Array(total).fill(null), size = {}, ms = [0, 0], name = (a, b) => path.resolve(typeof file === 'function' ? file(a, b - 1) : file);
      const pieces = [];
      for (let a = from; a < to; a += cut || total) pieces.push({a, b: Math.min(to, a + (cut || total)), file: name(a, Math.min(to, a + (cut || total)))});
      fs.mkdirSync(path.dirname(pieces[0].file), {recursive: true});
      let first = 0, bytes = 0, drawn = 0, drawing = 0;
      const run = async () => {
        const open = pieces.filter((p) => !(cut && fs.existsSync(p.file) && fs.existsSync(`${p.file}.json`))), list = [], pending = [];
        for (const p of open) await discard(p.file);
        for (const p of open) for (let f = p.a; f < p.b; f++) for (let s = 0; s < blur; s++) list.push({f, s, p});
        let i = 0, done = total - open.reduce((n, p) => n + p.b - p.a, 0);
        if (progress) progress(done, total);
        const {drawer} = this; // the same process to the end: a new one would know nothing of the open file
        const take = async () => this.answer(...pending.shift());
        try {
          await this.begin(scale);
          for await (const m of this.evaluate(program, list.map(({f, s}) => (blur > 1 ? Math.max(0, f + (s / blur - 0.5 + 0.5 / blur) * 0.5) : f)), {scale, background})) {
            const {f, s, p} = list[i++], w = m.head;
            await this.fit();
            for (const t of m.warnings) if (!warnings.has(t)) warnings.set(t, f);
            if (!s) sounds[f - from] = m.sounds;
            ms[0] += m.ms[0];
            ms[1] += m.ms[1];
            bytes += m.blob.length;
            drawn++;
            first ||= performance.now();
            const send = (message, blob) => {
              const r = drawer.send(message, blob);
              r.catch(() => {});
              pending.push([r, `frame ${f}`]);
              return r;
            };
            if (f === p.a && !s) send({cmd: 'open', file: p.file, fps, quality, ...Object.assign(size, {w: w.w, h: w.h})});
            send({cmd: 'frame', sink: 'video', sub: s, subs: blur, ...w}, m.blob).then(() => this.threads.done(m.blob), () => {});
            if (drawer.drain) await Promise.race([drawer.drain, drawer.gone]);
            if (f === p.b - 1 && s === blur - 1) {
              if (cut) fs.writeFileSync(`${p.file}.json`, JSON.stringify(sounds.slice(p.a - from, p.b - from)));
              send({cmd: 'close'});
            }
            while (pending.length > 3) await take();
            if (s === blur - 1 && progress) progress(++done, total);
          }
          while (pending.length) await take();
          drawing += (await this.answer(drawer.send({cmd: 'settle'}), 'end of the file')).head.draw_seconds;
        } catch (e) {
          if (!drawer.dead) await this.answer(drawer.send({cmd: 'close', lost: true}), 'end').then(() => this.answer(drawer.send({cmd: 'settle'}), 'end')).catch(() => {});
          throw e;
        } finally {
          this.threads.drop();
        }
      };
      for (let tries = 0; ; ) {
        try {
          await run();
          break;
        } catch (e) {
          if (!e.again || ++tries > 2) throw e;
          this.say(`${e.message}. Trying again`);
        }
      }
      if (cut) for (const p of pieces) JSON.parse(fs.readFileSync(`${p.file}.json`, 'utf8')).forEach((q, i) => (sounds[p.a - from + i] = q));
      const seconds = (performance.now() - start) / 1000, n = Math.max(1, drawn);
      return {files: pieces.map((p) => p.file), frames: total, drawn: drawn / blur, seconds: +seconds.toFixed(3), fps: +(drawn / blur / seconds).toFixed(1), start_seconds: +((first - start) / 1000).toFixed(3), ...size,
        warnings: [...warnings].map(([t, f]) => `${t} (frame ${f})`), sounds,
        cpu_ms: {react: +(ms[0] / n).toFixed(1), geometry: +(ms[1] / n).toFixed(1)}, draw_ms: +((1000 * drawing) / n).toFixed(2), mb_per_frame: +(bytes / n / 2 ** 20).toFixed(2), threads: this.threads.count};
    });
  }
  async close() {
    await this.lock;
    await this.threads.close();
    if (!this._drawer) return;
    this._drawer.p.stdin.end();
    await this._drawer.gone;
  }
}

/** Pictures side by side as one JPEG or PNG; they may differ in size. */
export function sheet(images, {cols = 1, file, type = 'jpg', quality = 4}) {
  const w = Math.max(...images.map((im) => im.width)), h = Math.max(...images.map((im) => im.height)), rows = Math.ceil(images.length / cols), gap = images.length > 1 ? 4 : 0;
  const W = cols * w + (cols - 1) * gap, H = rows * h + (rows - 1) * gap, out = Buffer.alloc(W * H * 3, 24);
  images.forEach((im, i) => {
    const x = (i % cols) * (w + gap), y = Math.floor(i / cols) * (h + gap);
    for (let r = 0; r < im.height; r++) im.rgb.copy(out, ((y + r) * W + x) * 3, r * im.width * 3, (r + 1) * im.width * 3);
  });
  const args = ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-i', '-', '-frames:v', '1'];
  if (file) fs.mkdirSync(path.dirname(path.resolve(file)), {recursive: true});
  const r = spawnSync('ffmpeg', [...args, ...(type === 'png' ? ['-c:v', 'png'] : ['-c:v', 'mjpeg', '-pix_fmt', 'yuvj444p', '-q:v', String(quality)]), '-f', 'image2pipe', '-'], {input: out, maxBuffer: 1 << 28, windowsHide: true});
  if (r.status) throw new Error(String(r.stderr));
  if (file) fs.writeFileSync(file, r.stdout);
  return r.stdout;
}
