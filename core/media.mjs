/** What a video, sound or picture file holds, read once with ffprobe and remembered on the disk. */
import {spawn, spawnSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {local, remote, unpacked} from './remote.mjs';

const STORE = path.join(process.cwd(), 'node_modules', '.cache', 'remotion-cpu-renderer', 'media'), known = new Map();

/** The file behind a `src`: staticFile(), an imported file, an address in the network, a data: address, or a path. Throws a Waiting (see
 *  remote.mjs) for what has still to come from the network. */
export function fileOf(src, publicDir) {
  const s = String(src || '');
  if (remote(s)) return local(s.replace(/#.*$/, ''));
  if (/^data:/i.test(s)) return unpacked(s);
  if (s.startsWith('file:')) return fileURLToPath(s.replace(/[?#].*$/, ''));
  let name = s.replace(/^public:/, '').replace(/#.*$/, '');
  if (name.startsWith('/') && !fs.existsSync(name)) name = name.replace(/^\/(public\/)?/, '');
  const file = path.resolve(publicDir, name);
  // staticFile() may have been given a name that is already encoded
  if (!fs.existsSync(file) && /%[0-9a-f]{2}/i.test(name)) return path.resolve(publicDir, decodeURIComponent(name));
  return file;
}
const heard = new Map();
/** The bytes of a sound file as numbers from -1 to 1: one list for each of its sides (two at most), `rate` a second. */
export function pcm(bytes, rate) {
  const name = crypto.createHash('sha256').update(`${rate} `).update(bytes).digest('hex').slice(0, 24);
  if (!heard.has(name)) heard.set(name, (async () => {
    fs.mkdirSync(STORE, {recursive: true});
    const file = path.join(STORE, `${name}.${process.pid}.${Math.random().toString(36).slice(2)}`);
    fs.writeFileSync(file, bytes);
    try {
      const n = Math.min(2, Number(probe(['-select_streams', 'a:0', '-show_entries', 'stream=channels', '-of', 'csv=p=0', file])?.trim()) || 0);
      if (!n) throw new DOMException('Unable to decode audio data', 'EncodingError');
      const p = spawn('ffmpeg', ['-v', 'error', '-nostdin', '-i', file, '-map', '0:a:0', '-ac', String(n), '-ar', String(rate), '-f', 'f32le', '-'], {windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']}), parts = [];
      for await (const d of p.stdout) parts.push(d);
      const all = Buffer.concat(parts), one = new Float32Array(all.buffer, all.byteOffset, all.length >> 2);
      if (n === 1) return [one.slice()];
      return Array.from({length: n}, (_, k) => Float32Array.from({length: Math.floor(one.length / n)}, (_, i) => one[i * n + k]));
    } finally {
      fs.rmSync(file, {force: true});
    }
  })());
  return heard.get(name);
}
const probe = (args) => {
  const r = spawnSync('ffprobe', ['-v', 'error', ...args], {encoding: 'utf8', windowsHide: true, maxBuffer: 2 ** 29});
  if (r.error) throw new Error(`FFmpeg is needed on the PATH (${r.error.message})`);
  return r.status ? null : r.stdout;
};
/** {w, h, times, seconds, sound, alpha, filter, decoder}: `sound` is its number of channels; `times` are the moments of the video's frames in seconds, null
 *  for a file without video; `filter` makes its frames upright, square and of ordinary colours. Null: not such a file. */
export function media(file) {
  if (known.has(file)) return known.get(file);
  let out = null;
  if (fs.existsSync(file)) {
    const s = fs.statSync(file), at = path.join(STORE, `${crypto.createHash('sha256').update(`5 ${file} ${s.size} ${s.mtimeMs}`).digest('hex').slice(0, 20)}.json`);
    try {
      out = JSON.parse(fs.readFileSync(at, 'utf8'));
    } catch {
      out = read(file);
      fs.mkdirSync(STORE, {recursive: true});
      const part = `${at}.${process.pid}.${Math.random().toString(36).slice(2)}`;
      fs.writeFileSync(part, JSON.stringify(out));
      try {
        fs.renameSync(part, at);
      } catch {
        fs.rmSync(part, {force: true}); // another thread was first
      }
    }
  }
  known.set(file, out);
  return out;
}
function read(file) {
  const text = probe(['-show_streams', '-show_format', '-of', 'json', file]);
  if (!text) return null;
  const {streams = [], format = {}} = JSON.parse(text), v = streams.find((q) => q.codec_type === 'video' && !(q.disposition || {}).attached_pic), start = Number(format.start_time) || 0;
  const out = {w: 0, h: 0, times: null, seconds: Number(format.duration) || 0, sound: (streams.find((q) => q.codec_type === 'audio') || {channels: 0}).channels, alpha: false, filter: '', decoder: '', plain: false};
  if (!v) return out.sound ? out : null;
  const turn = Math.round(Math.abs(Number(((v.side_data_list || []).find((q) => q.rotation !== undefined) || {}).rotation) || 0)) % 180, [sw, sh] = String(v.sample_aspect_ratio || '1:1').split(':').map(Number), filters = [];
  [out.w, out.h] = turn === 90 ? [v.height, v.width] : [v.width, v.height];
  if (sw > 0 && sh > 0 && sw !== sh) {
    const wide = turn === 90 ? sh / sw : sw / sh;
    out.w = Math.round(out.w * wide);
    filters.push(`scale=${out.w}:${out.h}`, 'setsar=1');
  }
  const tags = Object.fromEntries(Object.entries(v.tags || {}).map(([k, q]) => [k.toLowerCase(), q]));
  out.alpha = tags.alpha_mode === '1' || /^(yuva|rgba|bgra|argb|abgr|gbrap|ya|pal8)/.test(v.pix_fmt || '');
  if (out.alpha && v.codec_name === 'vp9') out.decoder = 'libvpx-vp9';
  if (out.alpha && v.codec_name === 'vp8') out.decoder = 'libvpx';
  if (/^(smpte2084|arib-std-b67)$/.test(v.color_transfer || ''))
    filters.unshift('zscale=t=linear:npl=100', 'format=gbrpf32le', 'zscale=p=bt709', 'tonemap=tonemap=hable:desat=0', 'zscale=t=bt709:m=bt709:r=tv', 'format=yuv420p');
  out.filter = filters.join(',');
  // a file that does not say how its colours were coded: a browser takes BT.709, Remotion's <OffthreadVideo> only for a large picture and
  // BT.601, FFmpeg's own choice, for a small one
  out.plain = !v.color_space && /yuv/.test(v.pix_fmt || '');
  // packets that are marked D are cut off by the file itself and never shown
  const at = probe(['-select_streams', String(v.index), '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', file]);
  out.times = [...new Set((at || '').split(/\r?\n/).map((l) => l.split(',')).filter(([t, f]) => t && t !== 'N/A' && !/D/.test(f || '')).map(([t]) => Math.round((Number(t) - start) * 1e6) / 1e6))].sort((a, b) => a - b);
  if (!out.times.length) out.times = [0];
  const {times} = out, n = times.length;
  out.length = Number(v.duration) || times[n - 1] + (n > 1 ? (times[n - 1] - times[0]) / (n - 1) : 0);
  out.seconds ||= out.length;
  return out;
}
/** Which frame of a video is seen at a time: the last one that has begun. */
export function frameAt(times, t) {
  let a = 0, b = times.length - 1;
  const at = t + 1e-4;
  while (a < b) {
    const m = (a + b + 1) >> 1;
    if (times[m] <= at) a = m;
    else b = m - 1;
  }
  return a;
}
/** Where FFmpeg has to start so that its first picture is frame i. */
export const seekTo = (times, i) => (i > 0 ? Math.max(0, times[i] - (times[i] - times[i - 1]) / 2) : 0);
