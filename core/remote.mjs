/** Files from the network and those written into an address (data:...): each is brought once into the cache and then used like any other. */
import {resolveObjectURL} from 'node:buffer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';

const STORE = path.join(process.cwd(), 'node_modules', '.cache', 'remotion-cpu-renderer', 'remote'), known = new Map();
/** The address of the page that the film seems to be. */
export const PLACE = 'http://localhost:3000/';
export const remote = (src) => /^((https?:)?\/\/|blob:)/i.test(src);
const TYPES = {'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/avif': 'avif', 'image/bmp': 'bmp', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg'};
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 24);

let lost = 0;
/** Time that this thread has spent on drawing or on building something, in milliseconds: nothing could load meanwhile. */
export const lose = (ms) => void (lost += ms);
/** The time without that, for everything that may not take too long. */
export const clock = () => Date.now() - lost;

/** Thrown where something is wanted that is still on its way. `ready` settles when it is worth asking again. */
export class Waiting extends Error {
  constructor(what, ready) {
    super(`${what} is still loading`);
    this.ready = ready;
  }
}
/** The file that an address in the network stands for, on this disk. Throws a Waiting until it is there. */
export function local(src) {
  const url = src.startsWith('//') ? `https:${src}` : src, v = known.get(url);
  if (typeof v === 'string') return v;
  if (v) throw v;
  const ready = bring(url).then((f) => known.set(url, f), (e) => known.set(url, Object.assign(new Error(`${url.slice(0, 200)} cannot be loaded: ${e.cause?.message || e.message}`), {film: true})));
  known.set(url, new Waiting(url, ready));
  throw known.get(url);
}
/** The same for those who can wait. */
export async function arrive(src) {
  if (!remote(src)) return;
  for (;;) try {
    return void local(src);
  } catch (e) {
    if (!(e instanceof Waiting)) throw e;
    await e.ready;
  }
}
/** To be called before a new film: what lies in the network may have changed. */
export const forgetRemote = () => known.clear();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const age = (f) => {
  try {
    return Date.now() - fs.statSync(f).mtimeMs;
  } catch {
    return Infinity;
  }
};
async function bring(url) {
  const name = hash(url), note = path.join(STORE, `${name}.json`), part = path.join(STORE, `${name}.part`);
  fs.mkdirSync(STORE, {recursive: true});
  if (url.startsWith('blob:')) {
    // something that the film has made itself
    const blob = resolveObjectURL(url);
    if (!blob) throw new Error('there is nothing at this address any more');
    return kept(Buffer.from(await blob.arrayBuffer()), blob.type);
  }
  const read = () => {
    try {
      const n = JSON.parse(fs.readFileSync(note, 'utf8'));
      return fs.existsSync(path.join(STORE, n.file)) ? n : null;
    } catch {
      return null;
    }
  };
  for (;;) {
    const had = read();
    if (had && Date.now() - had.asked < Math.max(60, had.keep) * 1000) return path.join(STORE, had.file);
    // one thread fetches it, the others wait for that
    let hold;
    try {
      hold = fs.openSync(part, 'wx');
    } catch {
      if (age(part) > 30000) fs.rmSync(part, {force: true});
      else await sleep(40);
      continue;
    }
    fs.closeSync(hold);
    try {
      const headers = {...(had?.etag ? {'if-none-match': had.etag} : had?.modified ? {'if-modified-since': had.modified} : null)}, r = await fetch(url, {headers}), h = (k) => r.headers.get(k) || '';
      const keep = Number(h('cache-control').match(/max-age=(\d+)/)?.[1]) || 0, type = h('content-type').split(';')[0].trim().toLowerCase();
      if (r.status === 304) {
        fs.writeFileSync(note, JSON.stringify({...had, asked: Date.now(), keep}));
        return path.join(STORE, had.file);
      }
      if (!r.ok) throw new Error(`the server answers ${r.status} ${r.statusText}`);
      const end = path.extname(new URL(url).pathname).slice(1).toLowerCase(), file = `${name}-${hash(`${h('etag')}${h('last-modified')}${Date.now()}`).slice(0, 8)}.${TYPES[type] || (/^\w{1,5}$/.test(end) ? end : 'bin')}`;
      const beat = setInterval(() => fs.existsSync(part) && fs.utimesSync(part, new Date(), new Date()), 5000);
      try {
        await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(path.join(STORE, `${file}.new`)));
      } finally {
        clearInterval(beat);
      }
      fs.renameSync(path.join(STORE, `${file}.new`), path.join(STORE, file));
      fs.writeFileSync(note, JSON.stringify({file, url, asked: Date.now(), keep, etag: h('etag'), modified: h('last-modified')}));
      return path.join(STORE, file);
    } finally {
      fs.rmSync(part, {force: true});
    }
  }
}

/** The file with what a data: address holds. */
export function unpacked(src) {
  let f = known.get(src);
  if (f) return f;
  const [, head, body] = src.match(/^data:([^,]*),([\s\S]*)$/i) || [];
  if (body === undefined) throw new Error(`${src.slice(0, 60)} is no data: address`);
  const type = head.split(';')[0].toLowerCase(), bytes = /;\s*base64/i.test(head) ? Buffer.from(decodeURIComponent(body), 'base64') : Buffer.from(/%[0-9a-f]{2}/i.test(body) ? decodeURIComponent(body.replace(/%(?![0-9a-f]{2})/gi, '%25')) : body);
  f = kept(bytes, type);
  known.set(src, f);
  return f;
}
/** A file with these bytes. */
function kept(bytes, type) {
  const f = path.join(STORE, `${hash(bytes)}.${TYPES[type] || type.split('/').pop().replace(/\W.*/, '') || 'txt'}`);
  if (!fs.existsSync(f)) {
    fs.mkdirSync(STORE, {recursive: true});
    const part = `${f}.${process.pid}.${Math.random().toString(36).slice(2)}`;
    fs.writeFileSync(part, bytes);
    try {
      fs.renameSync(part, f);
    } catch {
      fs.rmSync(part, {force: true}); // another thread was first
    }
  }
  return f;
}
