/** The sound of a film: every <Audio> and every video that plays in it, each at its place, speed and volume, in one file. */
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileOf, media} from './media.mjs';
import {arrive} from './remote.mjs';

export const RATE = 48000;
const run = (args) => new Promise((resolve, reject) => {
  const p = spawn('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args], {windowsHide: true, stdio: ['ignore', 'ignore', 'pipe']});
  let log = '';
  p.stderr.on('data', (d) => (log = (log + d).slice(-2000)));
  p.on('error', reject);
  p.on('close', (code) => (code ? reject(new Error(`FFmpeg could not read a sound: ${log.trim()}`)) : resolve()));
});

/** What is heard frame by frame, as pieces that go on: [{src, rate, pitch, from, t, volumes}]. A sound that stands still or
 *  jumps ends there. `frames` is a list of the sounds of every frame. */
export function pieces(frames, fps) {
  const out = [];
  let open = new Map();
  frames.forEach((list, f) => {
    const next = new Map();
    for (const s of list || []) {
      const o = open.get(s.id), n = o ? o.volumes.length : 0;
      if (o && Math.abs(s.t - o.t - (n * s.rate) / fps) < 0.25 / fps) {
        o.volumes.push(s.volume);
        next.set(s.id, o);
      } else {
        const p = {src: s.src, rate: s.rate, pitch: s.pitch, even: s.even, from: f, t: s.t, volumes: [s.volume]};
        out.push(p);
        next.set(s.id, p);
      }
    }
    open = next;
  });
  return out;
}

/** Tempo filters: one of them only goes from half to double speed. */
const tempo = (k) => {
  const n = Math.max(1, Math.ceil(Math.abs(Math.log2(k)) - 1e-9));
  return Math.abs(k - 1) < 1e-6 ? [] : new Array(n).fill(`atempo=${(k ** (1 / n)).toFixed(8)}`);
};

/** Mixes the pieces into `file` (WAV, two channels). Returns the names of the files that were heard, or null for silence, which is only
 *  written with `always`. */
export async function mix(list, {frames, fps, publicDir, dir, file, always}) {
  const sources = new Map(), total = Math.round((frames / fps) * RATE);
  for (const p of list) {
    await arrive(p.src);
    const at = fileOf(p.src, publicDir), m = media(at);
    if (!m) throw new Error(`There is no sound at ${at}`);
    if (!m.sound) continue;
    const key = `${at}|${p.rate}|${p.pitch}|${p.even}`, end = p.t + ((p.volumes.length + 1) * p.rate) / fps;
    const s = sources.get(key) || sources.set(key, {at, rate: p.rate, pitch: p.pitch, even: p.even, a: Infinity, b: 0, list: []}).get(key);
    s.a = Math.min(s.a, p.t);
    s.b = Math.max(s.b, end);
    s.list.push(p);
  }
  if (!sources.size && !always) return null;
  const all = [...sources.values()];
  let next = 0;
  // each file is read once for all its pieces, at the speed and pitch at which it plays
  const read = async () => {
    for (let i = next++; i < all.length; i = next++) {
      const s = all[i];
      s.raw = path.join(dir, `sound${i}.raw`);
      const filters = [`aresample=${RATE}:async=1:first_pts=0`, `atrim=start=${s.a.toFixed(6)}:end=${s.b.toFixed(6)}`, 'asetpts=PTS-STARTPTS'];
      // one channel: Remotion's own <Audio> gives both sides 0.707 of it, @remotion/media all of it
      if (s.even && media(s.at).sound === 1) filters.push('pan=stereo|c0=c0|c1=c0');
      if (Math.abs(s.pitch - 1) > 1e-6) filters.push(`asetrate=${Math.round(RATE * s.pitch)}`, `aresample=${RATE}`);
      filters.push(...tempo(s.rate / s.pitch));
      await run(['-i', s.at, '-map', '0:a:0', '-vn', '-af', filters.join(','), '-ac', '2', '-ar', String(RATE), '-f', 'f32le', s.raw]);
    }
  };
  await Promise.all([1, 2, 3, 4].map(read));
  const parts = all.flatMap((s) => {
    const fd = fs.openSync(s.raw, 'r');
    s.fd = fd;
    return s.list.map((p) => ({fd, volumes: p.volumes, start: Math.round((p.from / fps) * RATE), skip: Math.round(((p.t - s.a) / p.rate) * RATE), n: Math.round((p.volumes.length / fps) * RATE)}));
  }).sort((a, b) => a.start - b.start);
  const out = fs.openSync(`${file}.part`, 'w'), STEP = RATE * 20;
  try {
    const head = Buffer.alloc(44), size = Math.min(0xffffffff - 36, total * 8);
    head.write('RIFF', 0);
    head.writeUInt32LE(size + 36, 4);
    head.write('WAVEfmt ', 8);
    head.writeUInt32LE(16, 16);
    head.writeUInt16LE(3, 20); // numbers with a point
    head.writeUInt16LE(2, 22);
    head.writeUInt32LE(RATE, 24);
    head.writeUInt32LE(RATE * 8, 28);
    head.writeUInt16LE(8, 32);
    head.writeUInt16LE(32, 34);
    head.write('data', 36);
    head.writeUInt32LE(size, 40);
    fs.writeSync(out, head);
    for (let a = 0; a < total; a += STEP) {
      const n = Math.min(STEP, total - a), sum = new Float32Array(n * 2);
      for (const p of parts) {
        const from = Math.max(a, p.start), to = Math.min(a + n, p.start + p.n);
        if (to <= from) continue;
        const buf = new Float32Array((to - from) * 2), got = fs.readSync(p.fd, buf, 0, buf.byteLength, (from - p.start + p.skip) * 8) >> 3, v = p.volumes, same = v.every((q) => q === v[0]);
        for (let i = 0; i < got; i++) {
          let k = v[0];
          if (!same) {
            // the volume of a frame counts at its beginning, and glides to that of the next
            const at = ((from + i - p.start) / RATE) * fps, j = Math.min(v.length - 1, Math.floor(at)), q = v[Math.min(v.length - 1, j + 1)];
            k = v[j] + (q - v[j]) * (at - j);
          }
          const o = (from - a + i) * 2;
          sum[o] += buf[2 * i] * k;
          sum[o + 1] += buf[2 * i + 1] * k;
        }
      }
      for (let i = 0; i < sum.length; i++) if (sum[i] > 1 || sum[i] < -1) sum[i] = Math.sign(sum[i]);
      fs.writeSync(out, sum);
    }
  } finally {
    fs.closeSync(out);
    for (const s of all) fs.closeSync(s.fd);
    for (const s of all) fs.rmSync(s.raw, {force: true});
  }
  fs.renameSync(`${file}.part`, file);
  return [...new Set(all.map((s) => s.at))];
}
