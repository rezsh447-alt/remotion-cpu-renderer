/** Threads that a film's code starts with a script of its own (decoders of 3D files, letters for 3D scenes), and the older way to load something. */
import {Worker as Thread} from 'node:worker_threads';
import {PLACE} from '../remote.mjs';
import {browser_, dir_, fetch_, threads_} from './remotion.mjs';

/** Loads with fetch() what is asked for with the older words. Written so that it can also be sent into a thread as text. */
function requests(get) {
  return class XMLHttpRequest {
    constructor() { Object.assign(this, {readyState: 0, status: 0, statusText: '', response: null, responseText: '', responseType: '', head: {}, on: {}, onload: null, onerror: null, onloadend: null, onreadystatechange: null, onprogress: null, upload: {addEventListener() {}}}); }
    open(method, url) { Object.assign(this, {method, url: String(url), readyState: 1}); }
    setRequestHeader(k, v) { this.head[k] = v; }
    overrideMimeType() {}
    abort() { this.over = true; }
    getResponseHeader(k) { return this.answer?.headers.get(k) ?? null; }
    getAllResponseHeaders() { return [...(this.answer?.headers ?? [])].map(([k, v]) => `${k}: ${v}`).join('\r\n'); }
    addEventListener(k, f) { (this.on[k] ||= []).push(f); }
    removeEventListener(k, f) { this.on[k] = (this.on[k] || []).filter((q) => q !== f); }
    tell(k) {
      const e = {type: k, target: this, currentTarget: this, lengthComputable: false, loaded: 0, total: 0};
      this[`on${k}`]?.call(this, e);
      for (const f of this.on[k] || []) f.call(this, e);
    }
    async send(body) {
      try {
        const r = (this.answer = await get(this.url, {method: this.method, headers: this.head, ...(body ? {body} : {})})), bytes = await r.arrayBuffer(), text = () => new TextDecoder().decode(bytes);
        if (this.over) return;
        Object.assign(this, {readyState: 4, status: r.status, statusText: r.statusText});
        if (this.responseType === 'arraybuffer') this.response = bytes;
        else if (this.responseType === 'blob') this.response = new Blob([bytes], {type: r.headers.get('content-type') || ''});
        else if (this.responseType === 'json') this.response = JSON.parse(text());
        else this.response = this.responseText = text();
      } catch {
        this.readyState = 4;
        this.tell('readystatechange');
        this.tell('error');
        return this.tell('loadend');
      }
      this.tell('readystatechange');
      this.tell('load');
      this.tell('loadend');
    }
  };
}
export const XMLHttpRequest = requests(fetch_);

/** What a script finds in its thread, before it begins. */
function room() {
  // this goes into the thread as text, so that it cannot use what is imported here
  const get = process.getBuiltinModule, {parentPort: port, workerData: {dir, place}} = get('node:worker_threads'), fs = get('node:fs'), path = get('node:path'), on = [], texts = new Map(), its = {fetch, Blob, url: URL.createObjectURL};
  const say = (e) => {
    globalThis.onmessage?.(e);
    for (const f of on) f(e);
  };
  Object.assign(globalThis, {self: globalThis, onmessage: null, postMessage: (m, t) => port.postMessage(m, Array.isArray(t) ? t : t?.transfer), close: () => process.exit(0),
    addEventListener: (k, f) => k === 'message' && on.push(f), removeEventListener: (k, f) => on.includes(f) && on.splice(on.indexOf(f), 1),
    fetch: async (q, o) => {
      const given = String(q?.url ?? q), url = given.startsWith(place) ? given.slice(place.length - 1) : given;
      if (/^(https?|data|blob):/i.test(url)) return its.fetch(q, o);
      const file = path.resolve(dir, url.replace(/^public:/, '').replace(/^\//, '').replace(/[?#].*$/, ''));
      const there = fs.existsSync(file) ? file : decodeURIComponent(file);
      return fs.existsSync(there) ? new Response(fs.readFileSync(there)) : new Response('Not found', {status: 404});
    },
    // a script may write another one and call it at once
    Blob: class Blob extends its.Blob {
      constructor(parts, o) {
        super(parts, o);
        this.text_ = (parts || []).every((p) => typeof p === 'string') ? parts.join('') : null;
      }
    },
    importScripts: (...all) => {
      for (const u of all) {
        if (!texts.has(u)) throw new Error(`importScripts(${u}) needs a browser`);
        (0, eval)(texts.get(u));
      }
    }});
  URL.createObjectURL = (b) => {
    const u = its.url(b);
    if (typeof b.text_ === 'string') texts.set(u, b.text_);
    return u;
  };
  port.on('message', (data) => say({data, type: 'message'}));
}
export class Worker {
  constructor(url, {type} = {}) {
    const src = String(url);
    if (!/^(blob|data):/i.test(src) || type === 'module') browser_(`new Worker('${src.slice(0, 60)}')`);
    Object.assign(this, {on: {message: [], error: []}, onmessage: null, onerror: null, wait: [], thread: null, over: false, asked: 0, reply: null, mute: false});
    threads_.add((this.busy = () => (this.asked && !this.mute && !this.over ? this.answer() : null)));
    const tell = (k, e) => {
      this[`on${k}`]?.(e);
      for (const f of this.on[k]) f(e);
    };
    fetch(src).then((r) => r.text()).then((text) => {
      if (this.over) return;
      const t = (this.thread = new Thread(`(${room})();\nglobalThis.XMLHttpRequest = (${requests})(fetch);\n(0, eval)(${JSON.stringify(text)});`, {eval: true, workerData: {dir: dir_(), place: PLACE}}));
      t.on('message', (data) => {
        this.asked = Math.max(0, this.asked - 1);
        tell('message', {data, type: 'message', target: this});
        this.reply?.();
      });
      t.on('error', (e) => tell('error', {message: e.message, error: e, type: 'error', target: this, preventDefault() {}}));
      // a film does not wait for a thread that has nothing to do
      t.unref();
      for (const [m, l] of this.wait.splice(0)) t.postMessage(m, l);
    }, (e) => tell('error', {message: e.message, error: e, type: 'error', target: this, preventDefault() {}}));
  }
  /** Resolves at the next answer. A thread that leaves something without an answer is not waited for again. */
  async answer() {
    let timer;
    await Promise.race([new Promise((r) => (this.reply = r)), new Promise((r) => (timer = setTimeout(() => r((this.mute = true)), 3000)))]);
    clearTimeout(timer);
    this.reply = null;
  }
  postMessage(m, more) {
    const list = Array.isArray(more) ? more : more?.transfer ?? [];
    this.asked++;
    if (this.thread) this.thread.postMessage(m, list);
    else this.wait.push([m, list]);
  }
  addEventListener(k, f) { (this.on[k] ||= []).push(f); }
  removeEventListener(k, f) { this.on[k] = (this.on[k] || []).filter((q) => q !== f); }
  terminate() {
    this.over = true;
    threads_.delete(this.busy);
    this.reply?.();
    this.thread?.terminate();
  }
}
