/** Evaluates frames on all cores, draws them in order and encodes them. The workers stay up between jobs. */
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {native} from '../native/build.mjs';
import {pictures} from './output.mjs';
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
      for (const end of ['.part', '.log']) fs.rmSync(file + end, {force: true, recursive: true});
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
        this.stopped = null;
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
    this.threads.resize(Math.min(this.most, Math.max(2, Math.floor((s.commit - 5500) / (400 + 150 * scale * scale)))));
  }

  /** What all frames of a job have in common, for the threads. */
  start(program, {scale = 1, background = '#000'} = {}) {
    const {file, url, hash, frames, env, timeout, gpu, browser, ...film} = program;
    try {
      structuredClone(film);
    } catch {
      delete film.props; // functions cannot be sent: every thread makes its own
      delete film.defaultProps;
    }
    return {url, film, scale, background, env, timeout, gpu, browser};
  }
  /** The frames of a list in order. They are evaluated ahead of their use, as many as fit the memory. `pictures`: frame -> file, for frames
   *  that something else has drawn. */
  async *evaluate(program, list, {pictures, ...o}) {
    const begin = this.start(program, o), made = [], room = 2 ** 20 * Math.min(1536, Math.max(256, ((this.state || {}).commit || 6000) / 6));
    let next = 0, size = 0;
    for (let i = 0; i < list.length; i++) {
      while (next < list.length && made.length < this.threads.count + 4 && (!made.length || (made.length + 3) * size < room)) {
        const frame = list[next++], job = this.threads.frame(begin, {frame, picture: pictures?.get(frame)});
        job.catch(() => {});
        made.push(job);
      }
      const m = await made.shift();
      size = Math.max(m.blob.length, size * 0.95);
      yield m;
    }
  }

  /** Single pictures: returns [{frame, width, height, data, depth, warnings, sounds}]; with `each(still)` they are handed over one by one.
   *  `sink` is the form of `data`: rgb24, rgba, bgra, png (its rows before they are packed) or jpeg. `background` null: none. */
  stills(program, frames, {scale = 1, background, dither = 1, sink = 'rgb24', quality, each} = {}) {
    return this.exclusive(async () => {
      await this.begin(scale);
      const out = [];
      let i = 0;
      for await (const m of this.evaluate(program, frames, {scale, background})) {
        await this.fit();
        const r = await this.answer(this.drawer.send({cmd: 'frame', sink, dither, quality, ...m.head}, m.blob), `frame ${frames[i]}`);
        this.threads.done(m.blob);
        const still = {frame: frames[i++], width: m.head.w, height: m.head.h, data: r.data, depth: r.head.depth, warnings: m.warnings, needs: m.needs, by: m.by, sounds: m.sounds, ms: m.ms};
        if (each) await each(still);
        else out.push(still);
      }
      return out;
    });
  }

  /** What there is to hear, to ask for and to miss in each of these frames, without drawing them: [{sounds, needs, warnings, error}].
   *  `blind`: only the first two. */
  scout(program, frames, {blind = false, scale, progress} = {}) {
    return this.exclusive(async () => {
      const begin = this.start(program, {scale}), out = [], open = [];
      let next = 0;
      this.threads.resize(this.most);
      if (progress) progress(0, frames.length);
      while (out.length < frames.length) {
        if (this.stopped) throw this.stopped;
        while (next < frames.length && open.length < 4 * this.threads.count) {
          const job = this.threads.frame(begin, {frame: frames[next++], blind, dry: true});
          open.push(job.catch((error) => {
            if (!error.film) throw error;
            return {sounds: [], needs: [], warnings: [], error};
          }));
          open[open.length - 1].catch(() => {});
        }
        out.push(await open.shift());
        if (progress) progress(out.length, frames.length);
      }
      return out;
    });
  }

  /** Renders frames [from, to), or those of the list `frames`, to a silent video of the kind `format` (see output.mjs). `blur` > 1 averages
   *  that many sub-frames over half a frame. With `cut` the film is made in pieces of so many frames: `file` is then a function of
   *  a piece's first and last place in the list, and pieces that are there already are kept. Beside each piece lies `<piece>.json` with
   *  what is heard in its frames and which of them are `odd`: something is missing in their picture; a piece without it is made again.
   *  The result has both for all frames. `strict`: ends with an error at a frame that only a browser can draw. */
  video(program, file, {from = 0, to = program.frames, frames = Array.from({length: to - from}, (_, i) => from + i), fps = program.fps, scale = 1, blur = 1, format = pictures('h264', {}), dither = 1, background, pictures: given, strict, progress, cut} = {}) {
    return this.exclusive(async () => {
      const start = performance.now(), total = frames.length, warnings = new Map(), sounds = new Array(total).fill(null), odd = new Set(), size = {}, ms = [0, 0], slow = [], by = new Set(), name = (a, b) => path.resolve(typeof file === 'function' ? file(a, b - 1) : file);
      const pieces = [];
      for (let a = 0; a < total; a += cut || total) pieces.push({a, b: Math.min(total, a + (cut || total)), file: name(a, Math.min(total, a + (cut || total)))});
      fs.mkdirSync(path.dirname(pieces[0].file), {recursive: true});
      let first = 0, bytes = 0, drawn = 0, drawing = 0;
      const run = async () => {
        const open = pieces.filter((p) => !(cut && fs.existsSync(p.file) && fs.existsSync(`${p.file}.json`))), list = [], pending = [];
        for (const p of open) await discard(p.file);
        // several pieces at once, a frame of each in turn, where one encoder alone would leave the processor waiting
        for (const lanes = open.slice(0, format.lanes).map((p, to) => ({p, to, i: p.a})), rest = open.slice(format.lanes); lanes.length; ) for (const l of [...lanes]) {
          for (let s = 0; s < blur; s++) list.push({i: l.i, f: frames[l.i], s, p: l.p, to: l.to});
          if (++l.i < l.p.b) continue;
          if (rest.length) l.p = rest.shift(), l.i = l.p.a;
          else lanes.splice(lanes.indexOf(l), 1);
        }
        let next = 0, done = total - open.reduce((n, p) => n + p.b - p.a, 0);
        if (progress) progress(done, total);
        const {drawer} = this; // the same process to the end: a new one would know nothing of the open file
        const take = async () => this.answer(...pending.shift());
        try {
          await this.begin(scale);
          for await (const m of this.evaluate(program, list.map(({f, s}) => (blur > 1 ? Math.max(0, f + (s / blur - 0.5 + 0.5 / blur) * 0.5) : f)), {scale, background, pictures: given})) {
            const {i, f, s, p, to} = list[next++], w = m.head;
            await this.fit();
            if (strict && m.needs.length) throw Object.assign(new Error(`Frame ${f}: ${m.needs[0]}`), {film: true});
            for (const t of [...m.needs.map((q) => `${q} does not run`), ...m.warnings]) if (!warnings.has(t)) warnings.set(t, f);
            if (m.warnings.length) odd.add(i);
            if (m.by) by.add(m.by);
            if (!s) sounds[i] = m.sounds;
            ms[0] += m.ms[0];
            ms[1] += m.ms[1];
            slow.push({frame: f, time: Math.round(m.ms[0] + m.ms[1])});
            if (slow.length > 200) slow.sort((q, r) => r.time - q.time).length = 10;
            bytes += m.blob.length;
            drawn++;
            first ||= performance.now();
            const send = (message, blob) => {
              const r = drawer.send(message, blob);
              r.catch(() => {});
              pending.push([r, `frame ${f}`]);
              return r;
            };
            if (i === p.a && !s) {
              Object.assign(size, {w: w.w, h: w.h});
              send({cmd: 'open', to, file: p.file, ...size, pix: format.pix, matrix: format.matrix, args: format.args(size, fps, `${p.file}.part`)});
            }
            send({cmd: 'frame', sink: 'video', to, dither, sub: s, subs: blur, ...w}, m.blob).then(() => this.threads.done(m.blob), () => {});
            if (drawer.drain) await Promise.race([drawer.drain, drawer.gone]);
            if (i === p.b - 1 && s === blur - 1) {
              if (cut) fs.writeFileSync(`${p.file}.json`, JSON.stringify({sounds: sounds.slice(p.a, p.b), odd: [...odd].filter((q) => q >= p.a && q < p.b), said: [...warnings].filter(([, f]) => frames.indexOf(f, p.a) >= 0 && frames.indexOf(f, p.a) < p.b)}));
              send({cmd: 'close', to});
            }
            while (pending.length > 3) await take();
            if (s === blur - 1 && progress) progress(++done, total);
          }
          while (pending.length) await take();
          drawing += (await this.answer(drawer.send({cmd: 'settle'}), 'end of the file')).head.draw_seconds;
        } catch (e) {
          if (!drawer.dead) await Promise.all(Array.from({length: format.lanes}, (_, to) => this.answer(drawer.send({cmd: 'close', to, lost: true}), 'end'))).then(() => this.answer(drawer.send({cmd: 'settle'}), 'end')).catch(() => {});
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
      if (cut) for (const p of pieces) {
        const kept = JSON.parse(fs.readFileSync(`${p.file}.json`, 'utf8'));
        kept.sounds.forEach((q, i) => (sounds[p.a + i] = q));
        kept.odd.forEach((q) => odd.add(q));
        kept.said.forEach(([t, f]) => warnings.has(t) || warnings.set(t, f));
      }
      const seconds = (performance.now() - start) / 1000, n = Math.max(1, drawn);
      return {files: pieces.map((p) => p.file), frames: total, drawn: drawn / blur, seconds: +seconds.toFixed(3), fps: +(drawn / blur / seconds).toFixed(1), start_seconds: +((first - start) / 1000).toFixed(3), ...size,
        warnings: [...warnings].map(([t, f]) => `${t} (frame ${f})`), sounds, odd: [...odd].sort((a, b) => a - b).map((i) => frames[i]), slowest: slow.sort((q, r) => r.time - q.time).slice(0, 10),
        cpu_ms: {react: +(ms[0] / n).toFixed(1), geometry: +(ms[1] / n).toFixed(1)}, draw_ms: +((1000 * drawing) / n).toFixed(2), mb_per_frame: +(bytes / n / 2 ** 20).toFixed(2), threads: this.threads.count, by: [...by]};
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
