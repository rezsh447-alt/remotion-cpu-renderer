/** WebGL for a film's code: who draws it, pictures and videos as textures, and what of it only a browser can do. */
import {spawn, spawnSync} from 'node:child_process';
import path from 'node:path';
import {gl} from '../native/build.mjs';
import {doors, PROCESSOR, verdict, way} from './card.mjs';
import {Context, kinds} from './gl.mjs';
import {GPU, GPUCanvasContext, names} from './gpu.mjs';
import {frameAt, media, seekTo} from './media.mjs';
import {lose} from './remote.mjs';

export {kinds, names};
const SHADERS = path.join(process.cwd(), 'node_modules', '.cache', 'remotion-cpu-renderer', 'shaders');

/* ------------------------------------------------------------------------------------------------------------- who draws */

let who = null;
/** Work that a browser would do somewhere else: it does not count as time that the film has taken to load something. */
const aside = (f) => (...a) => {
  const t = Date.now();
  try {
    return f(...a);
  } finally {
    lose(Date.now() - t);
  }
};
let wanted = 'auto', browser, fault = null, used = null;
/** Who is to draw from now on: 'auto', 'on' or 'off' (see card.mjs). `exe`: the browser that Remotion was told to use. */
export function choose(gpu, exe) {
  if (way(gpu) === wanted && exe === browser) return;
  [wanted, browser, who, fault] = [way(gpu), exe, null, null];
}
/** Why the graphics card has given up in this frame, or null. The processor takes over. */
export function fallen() {
  const why = fault;
  if (why === null) return null;
  if (wanted === 'on') throw Object.assign(new Error(`The graphics card cannot draw this: ${why} (--gpu=auto or --gpu=off draws it without)`), {film: true});
  [fault, who] = [null, processor()];
  return why;
}
/** Whether what went wrong in this film may go well without the graphics card: three draws less with WebGL than with WebGPU, for one. */
export const risky = () => wanted === 'auto' && used !== null && used !== PROCESSOR;
/** Who has drawn the 3D scenes of this film: a name, or null when there were none. */
export const drawnBy = () => used;
/** The graphics card: {name, ...} or {why} when there is none that can be used. */
export function graphics() {
  const g = aside(gl)();
  let name;
  try {
    name = g.card(doors(browser), SHADERS);
  } catch (e) {
    return {why: e.message};
  }
  // whatever goes wrong there is noted: the frame is then drawn by the processor
  const watch = (f) => aside((...a) => {
    try {
      return f(...a);
    } catch (e) {
      fault ??= e.message.trim().split('\n')[0];
      throw e;
    }
  });
  return {name, card: true, open: watch(() => g.open(1)), run: watch(g.run), show: watch(g.show), read: watch(g.read), peek: watch(g.peek), blocks: aside(g.blocks), shut: g.shut};
}
function drawer() {
  if (who) return who;
  const v = wanted === 'auto' ? verdict() : null;
  // the self-test has found none: it is not looked for in each thread again
  if (wanted !== 'off' && !(v && v.card === null)) {
    const card = graphics();
    // the self-test has found the processor to be better
    if (card.name && !(v?.use === 'off' && v.card === card.name)) return (who = card);
    if (wanted === 'on') throw Object.assign(new Error(`No graphics card can be used: ${card.why}`), {film: true});
  }
  return (who = processor());
}
/** The processor. */
export function processor() {
  const g = aside(gl)();
  return {name: PROCESSOR, card: false, open: () => g.open(0), run: aside(g.run), show: aside(g.show), read: aside(g.read), peek: aside(g.peek), blocks: aside(g.blocks), shut: g.shut, lib: (rust) => g.shader(rust, SHADERS)};
}

/* ------------------------------------------------------------------------------------------------------------ the contexts */

const open = new Set(), gone = new FinalizationRegistry((r) => {
  r.native.shut(r.me);
  if (!r.lacks.size) open.delete(r);
});
/** What the contexts of this film have asked for that is not drawn: it is missing in every frame from then on. */
export const lacking = () => [...new Set([...open].flatMap((r) => [...r.lacks]))];
/** The context of a canvas. */
export function webgl(canvas, wish, old) {
  const native = drawer();
  try {
    return stand(native, canvas, wish, old);
  } catch (e) {
    if (!native.card || fallen() === null) throw e;
    return stand(who, canvas, wish, old);
  }
}
const stand = (native, canvas, wish, old) => hold(native, (tools) => new Context(canvas, wish, tools, old));
const pixels = (q) => {
  const p = q === null || q === undefined ? null : q.bitmap ? q.bitmap() : q;
  if (p?.data && !p.data.BYTES_PER_ELEMENT) throw new TypeError('This is no picture');
  return p && {data: p.data, w: p.width, h: p.height, flat: p instanceof ImageBitmap};
};
/** Makes something that draws and keeps it until it is closed, the film ends or nobody has it any more. */
function hold(native, make) {
  const lacks = new Set(), record = {lacks, native, end: () => {
    if (!open.delete(record)) return;
    gone.unregister(record);
    native.shut(record.me);
  }}, c = make({native, pixels, lack: (what) => {
    // what a graphics card is not asked for here, the processor may be able to do
    if (native.card && wanted !== 'on') fault ??= what;
    else lacks.add(what);
  }}), tape = c.tape ?? c;
  record.me = tape.me;
  tape.end = record.end;
  used = native.name;
  open.add(record);
  gone.register(c, record, record);
  return c;
}
/** navigator.gpu: its devices draw on the processor. */
export const gpu = new GPU((make) => hold(who && !who.card ? who : processor(), make), () => drawer().card);
/** The context of a canvas for it. */
export const flat = (canvas) => new GPUCanvasContext(canvas);
/** Another film begins. */
export const clear = () => {
  for (const r of [...open]) r.end();
  used = null;
};

/* ------------------------------------------------------------------------------------------------------- pictures as pixels */

/** A picture as FFmpeg writes it (PAM): four bytes for each pixel, from the top. */
function unpack(out) {
  const end = out.indexOf('ENDHDR\n'), of = (k) => Number(out.toString('latin1', 0, end).match(new RegExp(`${k} (\\d+)`))?.[1]);
  if (end < 0) return null;
  const width = of('WIDTH'), height = of('HEIGHT');
  return {data: new Uint8Array(out.buffer, out.byteOffset + end + 7, 4 * width * height), width, height};
}
const ask = (input, more = []) => ['-nostdin', '-v', 'error', ...input, '-frames:v', '1', ...more, '-pix_fmt', 'rgba', '-c:v', 'pam', '-f', 'image2pipe', '-'];
const known = new Map();
let held = 0;
const keep = (key, make) => {
  let p = known.get(key);
  if (p) known.delete(key);
  else {
    p = make();
    if (!p) return null;
    held += p.data.length;
  }
  known.set(key, p);
  // the ones that were asked for last stay
  for (const [k, q] of known) if (held > 2 ** 28 && known.size > 1) known.delete(k), (held -= q.data.length);
  return p;
};
const run = aside((args) => {
  const r = spawnSync('ffmpeg', args, {windowsHide: true, maxBuffer: 2 ** 31 - 1});
  if (r.error) throw new Error(`FFmpeg is needed on the PATH (${r.error.message})`);
  return r.status || !r.stdout.length ? null : unpack(r.stdout);
});
/** The pixels of a picture file. */
export const picture = (file) => keep(file, () => run(ask(['-i', file])));
/** The pixels of a video at a time; `clear`: with its transparency. */
export function moment(file, at, clear) {
  const film = media(file);
  if (!film?.times) return null;
  const i = frameAt(film.times, at), from = seekTo(film.times, i), filter = [film.plain && (film.w >= 1280 || film.h >= 720) ? 'setparams=colorspace=bt709' : '', film.filter].filter(Boolean).join(',');
  return keep(`${file}*${i}*${!!clear}`, () => run(ask([...(clear && film.alpha && film.decoder ? ['-c:v', film.decoder] : []), ...(from > 0 ? ['-ss', from.toFixed(6)] : []), '-i', file, '-map', '0:v:0'], [...(filter ? ['-vf', filter] : []), ...(filter.includes('zscale') ? [] : ['-sws_flags', 'accurate_rnd+full_chroma_int'])])));
}
/** The pixels of a file that lies in memory. */
const decode = (bytes) => new Promise((yes, no) => {
  const p = spawn('ffmpeg', ask(['-i', '-']).slice(1), {windowsHide: true}), out = [];
  p.stdout.on('data', (d) => out.push(d));
  p.stderr.resume();
  p.stdin.on('error', () => {});
  p.on('error', no);
  p.on('close', () => {
    const q = out.length ? unpack(Buffer.concat(out)) : null;
    if (q) yes(q);
    else no(new DOMException('The source image could not be decoded.', 'InvalidStateError'));
  });
  p.stdin.end(bytes);
});

export class ImageData {
  constructor(data, width, height) {
    if (typeof data === 'number') [data, width, height] = [new Uint8ClampedArray(4 * data * width), data, width];
    Object.assign(this, {data, width, height: height ?? data.length / 4 / width, colorSpace: 'srgb'});
  }
}
export class ImageBitmap {
  constructor(p) { Object.assign(this, p); }
  close() { Object.assign(this, {data: new Uint8Array(0), width: 0, height: 0}); }
}
/** createImageBitmap(): a file, a picture, a canvas or a part of it, ready to be a texture. */
export async function bitmap(source, ...more) {
  const how = typeof more.at(-1) === 'object' ? more.pop() : {}, p = source instanceof Blob ? await decode(Buffer.from(await source.arrayBuffer())) : source.bitmap ? source.bitmap() : source;
  if (!p?.data) throw new DOMException('The source image could not be decoded.', 'InvalidStateError');
  const [x, y, w, h] = more.length >= 4 ? more : [0, 0, p.width, p.height], out = new Uint8Array(4 * w * h), from = new Uint8Array(p.data.buffer, p.data.byteOffset, p.data.length), clean = how.premultiplyAlpha === 'none';
  for (let j = 0; j < h; j++) {
    const row = how.imageOrientation === 'flipY' ? h - 1 - j : j;
    if (y + row >= 0 && y + row < p.height && x >= 0) out.set(from.subarray(4 * ((y + row) * p.width + x), 4 * ((y + row) * p.width + Math.min(p.width, x + w))), 4 * j * w);
  }
  if (!clean) for (let i = 0; i < out.length; i += 4) if (out[i + 3] < 255) for (let c = 0; c < 3; c++) out[i + c] = Math.round((out[i + c] * out[i + 3]) / 255);
  return new ImageBitmap({data: out, width: w, height: h, clean});
}
