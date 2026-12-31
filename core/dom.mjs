/** Elements for a film's code: what a ref holds, and what document.createElement() gives. They can be measured, changed and put together.
 *  Whatever else a real page could do says that it needs a browser. */
import {CanvasRenderingContext2D, filed, ImageBitmapRenderingContext, raster, vector} from './canvas.mjs';
import {find, media as answers} from './css.mjs';
import {flatten, ID, Poly, polyLength} from './geom.mjs';
import {covered} from './space.mjs';
import {parseHtml, styleOf, written} from './markup.mjs';
import {fileOf, media} from './media.mjs';
import {arrive, PLACE} from './remote.mjs';
import {flat, ImageBitmap, ImageData, moment, picture, webgl} from './stage.mjs';
import {Frame} from './svg.mjs';
import {layout} from './text.mjs';

/** What the last frame asked for and only a browser can do. */
export const asked = new Set();
export const lacks = (what) => {
  asked.add(what);
  throw new Error(`${what} needs a browser`);
};

/** The page that is measured, the tree that React has made for it, and how often something was changed by hand. */
let page = {width: 1920, height: 1080, dir: 'public', css: '', faces: () => []}, tree = [], changes = 0, byHand = false;
export const setPage = (p) => {
  page = {...page, ...p};
  changes++;
};
/** React's new tree. */
export const setTree = (nodes) => {
  tree = nodes;
  changes++;
};
/** The elements of the whole page that a selector means. */
export const inPage = (text, roots) => [...find(finished(tree), text), ...roots.flatMap((r) => find([r[OWN].node()], text))].map(standIn);
const change = (e) => {
  changes++;
  if (e.el || e.up) byHand = true;
};
/** The tree with what was changed by hand. */
const mend = (n) => {
  if (typeof n === 'string') return n;
  const q = {...n, c: n.c.map(mend)};
  return n.node ? n.node[OWN].mended(q) : q;
};
export const finished = (nodes) => (byHand ? nodes.map(mend) : nodes);

const OWN = Symbol('own');
/** React's elements that a film's code has come upon without a ref, by their place in the tree. */
export const named = new Map();
const keyOf = (n) => `${n.at}<${n.t}`;
/** What a film's code gets for an element of a tree. */
const standIn = (n) => {
  if (n.node) return n.node;
  const e = named.get(keyOf(n)) ?? element(n.t);
  if (n.at !== undefined) named.set(keyOf(n), e), e.own(n);
  return e;
};
/** The document of the film that is running, for `ownerDocument`. */
export const world = {document: null};
const camel = (k) => (k.startsWith('--') ? k : k.replace(/^-ms-/, 'ms-').replace(/[-:]([a-z])/g, (_, c) => c.toUpperCase()));
const NAMES = {class: 'className', for: 'htmlFor'};
class Words {
  constructor(data) {
    this.nodeType = 3;
    this.data = String(data);
    this.up = null;
  }
  get textContent() { return this.data; }
  set textContent(v) { this.data = String(v), changes++; }
  get nodeValue() { return this.data; }
  set nodeValue(v) { this.textContent = v; }
  get parentNode() { return this.up; }
  remove() { this.up?.removeChild(this); }
}
export const words = (data) => new Words(data);
/** The elements of a tree that was read from text. */
const built = (n, xml = false) => {
  if (typeof n === 'string') return words(n);
  const e = element(n.t), {style, ...attrs} = n.p;
  Object.assign(e[OWN], {attrs, look: {...style}, xml});
  e[OWN].put(n.c.map((c) => built(c, xml)));
  return e;
};
/** DOMParser: a text as a document of its own. */
export class DOMParser {
  parseFromString(text, type) {
    const xml = !/html/.test(type || 'text/html'), all = parseHtml(String(text), xml), top = xml ? all.find((n) => n.t) : all.find((n) => n.t === 'html') ?? {t: 'html', p: {}, c: all};
    if (!top) return new DOMParser().parseFromString('<parsererror>there is no element</parsererror>', 'text/xml');
    if (!xml && !top.c.some((n) => n.t === 'body')) top.c = [...(top.c.some((n) => n.t === 'head') ? top.c.filter((n) => n.t === 'head') : [{t: 'head', p: {}, c: []}]), {t: 'body', p: {}, c: top.c.filter((n) => n.t !== 'head')}];
    const e = built(top, xml), all_ = (q) => find([e[OWN].node()], q).map(standIn);
    return {nodeType: 9, nodeName: '#document', documentElement: e, childNodes: [e], children: [e], firstChild: e, contentType: type, querySelectorAll: all_, querySelector: (q) => all_(q)[0] ?? null, getElementsByTagName: all_, getElementsByClassName: (c) => all_(c.trim().split(/\s+/).map((q) => `.${q}`).join('')), getElementById: (id) => all_(`[id="${String(id).replace(/["\\]/g, '\\$&')}"]`)[0] ?? null,
      get head() { return all_('head')[0] ?? null; }, get body() { return all_('body')[0] ?? null; }, createElement: element, createElementNS: (_, t) => element(t), createTextNode: words, importNode: (q, deep) => q.cloneNode(deep), adoptNode: (q) => q};
  }
}
export class XMLSerializer {
  serializeToString(n) { return n.nodeType === 9 ? written(n.documentElement[OWN].node(), true) : n.nodeType === 3 ? written(n.data) : written(n[OWN].node(), true); }
}
const node = (e) => (e instanceof Words ? e.data : e[OWN].node());
const rect = ([x, y, r, b]) => {
  const q = {x, y, width: r - x, height: b - y, left: x, top: y, right: r, bottom: b};
  return Object.defineProperty(q, 'toJSON', {value: () => ({...q})});
};

/** What an address means that stands for a picture of a video (see frameSource_() in compat/remotion.mjs). */
const frameOf = (s) => {
  const m = String(s).match(/^frame:([\d.]+):([01]):([\s\S]*)$/);
  return m && {at: Number(m[1]), clear: m[2] === '1', src: m[3]};
};
/** Width and height of what an address leads to, or null. */
const extent = (s) => new Frame(1, 1, 1, page.dir).pixels(frameOf(s)?.src ?? s);
class Element {
  constructor(tag) {
    this.localName = tag;
    /** Whether it comes from a file in which every name is as it stands. */
    this.xml = false;
    this.nodeType = 1;
    /** React's own element, when the ref of one holds this; then what follows is only what was changed by hand: `more` stands behind React's
     *  children, `kids` in their place. */
    this.el = null;
    this.key = '';
    this.root = false;
    this.ready = this.size = null;
    this.more = [];
    this.up = null;
    this.attrs = {};
    this.look = {};
    this.kids = null;
    this.on = {};
    this.scrollTop = this.scrollLeft = 0;
    /** A canvas: the context that it has, WebGL's or a flat one. A video: who waits for its next picture. */
    this.gl = this.flat = null;
    this.calls = [];
  }
  get [OWN]() { return this; }
  get tagName() { return !this.xml && /^[a-z][a-z0-9]*$/.test(this.localName) && !DRAWN.has(this.localName) ? this.localName.toUpperCase() : this.localName; }
  get nodeName() { return this.tagName; }
  get ownerDocument() { return world.document; }
  /** React's element of the tree that is being made. */
  own(el) {
    const at = this.el?.p['data-at'];
    this.el = el;
    this.key = keyOf(el);
    // whoever waits for the next picture of a video
    if (this.calls.length && at !== el.p['data-at']) for (const f of this.calls.splice(0)) f(performance.now(), {width: this.videoWidth, height: this.videoHeight, mediaTime: this.currentTime});
    el.node = this.me;
  }
  node() {
    return this.el ? mend(this.el) : {t: this.localName, p: {...this.attrs, style: this.look}, c: (this.kids || []).map(node), node: this.me};
  }
  mended(n) {
    const {style, ...attrs} = this.attrs;
    return {...n, p: {...n.p, ...attrs, style: {...n.p.style, ...this.look}}, c: [...(this.kids ? this.kids.map(node) : n.c), ...this.more.map(node)]};
  }

  /* what it looks like */
  get style() {
    const e = this, at = () => ({...e.el?.p.style, ...e.look}), put = (k, v) => {
      const name = camel(String(k));
      if (v === '' || v === null || v === undefined) e.el ? (e.look[name] = undefined) : delete e.look[name];
      else e.look[name] = String(v);
      change(e);
    };
    const own = {setProperty: (k, v) => put(k, v), removeProperty: (k) => put(k, ''), getPropertyValue: (k) => String(at()[camel(k)] ?? '')};
    return new Proxy(own, {
      get: (o, k) => (k in o ? o[k] : k === 'cssText' ? Object.entries(at()).map(([q, v]) => `${q.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}: ${v};`).join(' ') : typeof k === 'string' ? at()[camel(k)] ?? '' : undefined),
      set: (o, k, v) => {
        if (k === 'cssText') {
          e.look = {};
          for (const [q, x] of Object.entries(styleOf(String(v)))) put(q, x);
          change(e);
        } else put(k, v);
        return true;
      },
    });
  }
  set style(v) { this.style.cssText = v; }
  get className() { return String(this.attrs.className ?? this.el?.p.className ?? ''); }
  set className(v) { this.setAttribute('class', v); }
  get classList() {
    const all = () => this.className.split(/\s+/).filter(Boolean), put = (l) => (this.className = [...new Set(l)].join(' '));
    return {add: (...c) => void put([...all(), ...c]), remove: (...c) => void put(all().filter((q) => !c.includes(q))), contains: (c) => all().includes(c),
      toggle: (c, on = !all().includes(c)) => (put(on ? [...all(), c] : all().filter((q) => q !== c)), on)};
  }
  get id() { return String(this.getAttribute('id') ?? ''); }
  set id(v) { this.setAttribute('id', v); }
  get dataset() {
    const name = (k) => `data-${String(k).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
    return new Proxy({}, {get: (_, k) => this.getAttribute(name(k)) ?? undefined, set: (_, k, v) => (this.setAttribute(name(k), v), true)});
  }
  getAttribute(k) {
    if (k === 'style') return this.style.cssText;
    const q = NAMES[k] || (/^(data|aria)-/.test(k) ? k : camel(k)), v = q in this.attrs ? this.attrs[q] : this.el?.p[q];
    return v === undefined || v === null ? null : String(v);
  }
  hasAttribute(k) { return this.getAttribute(k) !== null; }
  setAttribute(k, v) {
    if (k === 'style') this.style.cssText = v;
    else this.attrs[NAMES[k] || (/^(data|aria)-/.test(k) ? k : camel(k))] = String(v);
    // a canvas is empty when it was given a size, even the one that it had
    if (this.flat && (k === 'width' || k === 'height')) this.flat.reset?.();
    change(this);
  }
  getAttributeNS(ns, k) { return this.getAttribute(/xlink/.test(ns) && !/:/.test(k) ? `xlink:${k}` : k); }
  hasAttributeNS(ns, k) { return this.getAttributeNS(ns, k) !== null; }
  get attributes() { return Object.keys(this.node().p).filter((k) => !/^(children|data-(at|scope|clear))$/.test(k)).map((name) => ({name, localName: name, value: this.getAttribute(name)})); }
  setAttributeNS(_, k, v) { this.setAttribute(k.replace(/^xlink:href$/, 'href'), v); }
  removeAttribute(k) {
    if (k === 'style') this.look = {};
    else this.attrs[NAMES[k] || camel(k)] = undefined;
    change(this);
  }
  addEventListener(k, f) { (this.on[k] ||= []).push(f); }
  removeEventListener(k, f) { this.on[k] = (this.on[k] || []).filter((q) => q !== f); }
  dispatchEvent() { return true; }

  /* what is in it */
  get childNodes() { return [...this.inside()]; }
  get children() { return this.inside().filter((q) => q.nodeType === 1); }
  get firstChild() { return this.inside()[0] ?? null; }
  get lastChild() { return this.inside().at(-1) ?? null; }
  get firstElementChild() { return this.children[0] ?? null; }
  get childElementCount() { return this.children.length; }
  get parentNode() {
    if (!this.el || this.up) return this.up;
    let out = null;
    const look = (n) => {
      if (out || typeof n === 'string') return;
      if (n.c.includes(this.el)) out = n;
      else n.c.forEach(look);
    };
    tree.forEach(look);
    return out ? standIn(out) : (frame_ ??= rootElement('div'));
  }
  get parentElement() { return this.parentNode; }
  get nextElementSibling() { return beside(this, 1, 'children'); }
  get previousElementSibling() { return beside(this, -1, 'children'); }
  get nextSibling() { return beside(this, 1, 'childNodes'); }
  get previousSibling() { return beside(this, -1, 'childNodes'); }
  get isConnected() {
    let q = this;
    while (q.up) q = q.up[OWN];
    return !!q.el || q.root === true;
  }
  inside() {
    if (!this.el) return this.kids || [];
    return [...(this.kids ?? this.el.c.map((c) => (typeof c === 'string' ? words(c) : standIn(c)))), ...this.more];
  }
  put(list, at) {
    const mine = !this.el;
    if (mine || at === undefined) {
      const to = mine ? (this.kids ||= []) : this.more;
      at ??= to.length;
      for (const q of list) {
        const k = q !== null && typeof q === 'object' ? q : words(q);
        if (k.nodeType !== 3 && k[OWN].el) lacks('moving an element that React has made');
        k.remove?.();
        at = Math.min(at, to.length);
        to.splice(at++, 0, k);
        k.up = this.me;
      }
      change(this);
    } else lacks('putting an element among those that React has made');
  }
  /* what a selector means in it */
  querySelectorAll(text) { return find(this.node().c, text).map(standIn); }
  querySelector(text) { return this.querySelectorAll(text)[0] ?? null; }
  getElementsByTagName(tag) { return this.querySelectorAll(tag); }
  getElementsByClassName(all) { return this.querySelectorAll(all.trim().split(/\s+/).map((c) => `.${c}`).join('')); }
  matches(text) {
    let top = this;
    while (top.up) top = top.up[OWN];
    return find(top.el ? finished(tree) : [top.node()], text).some((n) => is(n, this));
  }
  closest(text) {
    for (let q = this; q && !q.root; q = q.parentNode?.[OWN]) if (q.matches(text)) return q.me;
    return null;
  }
  appendChild(k) {
    this.put([k]);
    return k;
  }
  append(...k) { this.put(k); }
  prepend(...k) { this.put(k, 0); }
  insertBefore(k, next) {
    this.put([k], next ? this.inside().indexOf(next) : undefined);
    return k;
  }
  removeChild(k) {
    const from = this.kids?.includes(k) ? this.kids : this.more;
    if (!from.includes(k)) throw new Error('The node to be removed is not a child of this node');
    from.splice(from.indexOf(k), 1);
    k.up = null;
    change(this);
    return k;
  }
  remove() {
    if (this.up) this.up.removeChild(this.me);
    else if (this.el) lacks('removing an element that React has made');
  }
  replaceChildren(...k) {
    for (const q of [...(this.kids || []), ...this.more]) q.up = null;
    this.kids = [];
    this.more = [];
    if (this.el) k.length ? this.put(k) : change(this);
    else this.put(k);
  }
  contains(q) {
    for (let p = q; p; p = p.parentNode) if (p === this.me) return true;
    return false;
  }
  get textContent() {
    const text = (n) => (typeof n === 'string' ? n : n.c.map(text).join(''));
    return this.node().c.map(text).join('');
  }
  set textContent(v) { v === '' || v === null ? this.replaceChildren() : this.replaceChildren(words(v)); }
  get innerText() { return this.textContent; }
  set innerText(v) { this.textContent = v; }
  get innerHTML() { return this.node().c.map((c) => written(c, this.xml)).join(''); }
  set innerHTML(html) { this.replaceChildren(...parseHtml(String(html), this.xml).map((n) => built(n, this.xml))); }
  get outerHTML() { return written(this.node(), this.xml); }
  cloneNode(deep = false) {
    const n = this.node();
    return built(deep ? n : {...n, c: []}, this.xml);
  }
  /** An element of a drawing: the drawing. */
  get viewportElement() {
    for (let q = this.parentNode; q?.nodeType === 1; q = q.parentNode) if (q.localName === 'svg') return q;
    return null;
  }
  getElementById(id) { return this.querySelector(`[id="${String(id).replace(/["\\]/g, '\\$&')}"]`); }
  /** The rules of a <style>. */
  get sheet() {
    if (this.localName !== 'style') lacks(`<${this.localName}>.sheet`);
    const cssRules = [...this.textContent.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}@;]+)\{([^{}]*)\}/g)].map(([, on, of]) => {
      const all = of.split(/;(?![^(]*\))/).map((q) => q.split(/:([\s\S]*)/).map((v) => v?.trim())).filter(([k, v]) => k && v), get = (k) => all.findLast(([q]) => q === k)?.[1] ?? '';
      return {type: 1, selectorText: on.trim(), cssText: `${on.trim()} { ${of.trim()} }`, style: Object.assign(all.map(([k]) => k), {getPropertyValue: get, cssText: of.trim()})};
    });
    return {cssRules, rules: cssRules};
  }

  /* how large it is */
  getBoundingClientRect() {
    if (this.root) return rect([0, 0, page.width, page.height]);
    const w = where(this);
    return rect(w ? w.seen : [0, 0, 0, 0]);
  }
  getClientRects() { return where(this) ? [this.getBoundingClientRect()] : []; }
  /** The box inside its padding, as a ResizeObserver tells it. */
  inner() {
    const b = where(this)?.box, [t, r, o, l] = b ? b.pd : [0, 0, 0, 0];
    return rect(b ? [l, t, l + Math.max(0, b.w - b.bd[1] - b.bd[3] - l - r), t + Math.max(0, b.h - b.bd[0] - b.bd[2] - t - o)] : [0, 0, 0, 0]);
  }
  get offsetWidth() { return this.root ? page.width : Math.round(where(this)?.w ?? 0); }
  get offsetHeight() { return this.root ? page.height : Math.round(where(this)?.h ?? 0); }
  get offsetLeft() { return Math.round(where(this)?.left ?? 0); }
  get offsetTop() { return Math.round(where(this)?.top ?? 0); }
  get clientWidth() { return this.root ? page.width : Math.round(where(this)?.inner?.w ?? 0); }
  get clientHeight() { return this.root ? page.height : Math.round(where(this)?.inner?.h ?? 0); }
  get clientLeft() { return Math.round(where(this)?.box?.bd[3] ?? 0); }
  get clientTop() { return Math.round(where(this)?.box?.bd[0] ?? 0); }
  get scrollWidth() { return Math.round(where(this)?.full?.()[0] ?? 0); }
  get scrollHeight() { return Math.round(where(this)?.full?.()[1] ?? 0); }

  /* shapes of a drawing */
  getTotalLength() { return polyLength(outline(this)); }
  getPointAtLength(at) {
    const p = outline(this);
    let left = Math.max(0, at), last = {x: p.x[0] ?? 0, y: p.y[0] ?? 0}, from = 0;
    for (const end of p.ends) {
      for (let i = from + 1; i < end; i++) {
        const l = Math.hypot(p.x[i] - p.x[i - 1], p.y[i] - p.y[i - 1]);
        if (left <= l && l) return {x: p.x[i - 1] + ((p.x[i] - p.x[i - 1]) * left) / l, y: p.y[i - 1] + ((p.y[i] - p.y[i - 1]) * left) / l};
        left -= l;
        last = {x: p.x[i], y: p.y[i]};
      }
      from = end;
    }
    return last;
  }
  getBBox() {
    const [f, n, s] = drawn(this), b = f.bounds(n, ID, s, true, f.scale) || [0, 0, 0, 0];
    return rect(b);
  }
  getComputedTextLength() {
    const [f, n, s] = drawn(this);
    return f.line(n, {s, m: ID, box: {w: page.width, h: page.height}}).width;
  }

  /* pictures */
  get href() {
    const to = this.attrs.href ?? this.el?.p.href;
    return this.localName !== 'a' || to === undefined ? String(to ?? '') : URL.canParse(to, PLACE) ? new URL(to, PLACE).href : String(to);
  }
  set href(v) { this.setAttribute('href', v); }
  get src() { return String(this.attrs.src ?? this.el?.p.src ?? ''); }
  set src(v) {
    this.attrs.src = String(v);
    change(this);
    if (this.localName !== 'img') return;
    this.size = null;
    const at = this.attrs.src, call = (k, e) => {
      this.on[`on${k}`]?.call(this.me, e);
      for (const f of this.on[k] || []) f.call(this.me, e);
    };
    this.ready = arrive(frameOf(at)?.src ?? at).then(() => {
      if (this.attrs.src !== at) return;
      this.size = extent(at);
      if (!this.size) throw new Error(`There is no picture at ${at.slice(0, 100)}`);
    });
    this.ready.then(() => call('load', {type: 'load', target: this.me}), (e) => call('error', e));
  }
  get complete() { return !this.src || !!this.size; }
  get naturalWidth() { return this.size?.[0] ?? this.natural(0); }
  get naturalHeight() { return this.size?.[1] ?? this.natural(1); }
  natural(k) { return this.src ? extent(this.src)?.[k] ?? 0 : 0; }
  get width() { return this.pixels('width', 0); }
  set width(v) { this.setAttribute('width', v); }
  get height() { return this.pixels('height', 1); }
  set height(v) { this.setAttribute('height', v); }
  pixels(k, i) {
    const own = this.getAttribute(k);
    return own !== null ? parseFloat(own) || 0 : this.localName === 'canvas' ? [300, 150][i] : where(this) ? [this.offsetWidth, this.offsetHeight][i] : this[['naturalWidth', 'naturalHeight'][i]];
  }
  decode() { return this.ready ?? Promise.resolve(); }
  /** Resolves when the picture or video is there; rejects when it cannot be read. */
  async there() {
    const src = String((this.localName === 'image' ? this.getAttribute('href') ?? this.getAttribute('xlink:href') ?? this.el?.p.xlinkHref : this.src) || '');
    await arrive(src);
    if (this.localName === 'video' ? media(fileOf(src, page.dir))?.w : new Frame(1, 1, 1, page.dir).pixels(src)) return;
    throw new Error(`There is no picture at ${src.slice(0, 100)}`);
  }
  /* videos: they stand where the film wants them */
  /** Its pixels, as a texture takes them: {data, width, height}, colours not multiplied. */
  bitmap() {
    const e = this[OWN], src = String((e.localName === 'image' ? e.getAttribute('href') : e.src) || '');
    if (e.localName === 'canvas') {
      if (e.flat?.pixels) return {data: e.flat.pixels(), width: e.width, height: e.height};
      const q = e.seen();
      if (!q) return e.gl ? null : {data: new Uint8Array(4 * e.width * e.height), width: e.width, height: e.height};
      const data = new Uint8Array(q.data);
      if (q.clear) for (let i = 0; i < data.length; i += 4) if (data[i + 3] % 255) for (let c = 0; c < 3; c++) data[i + c] = Math.min(255, Math.round((data[i + c] * 255) / data[i + 3]));
      return {data, width: q.w, height: q.h};
    }
    const film = e.localName === 'video' ? {src, at: Number(e.el?.p['data-at'] ?? 0), clear: true} : frameOf(src), file = fileOf(film?.src ?? src, page.dir);
    if (vector(file)) {
      const q = plain(raster({file, w: e.width || 300, h: e.height || 150}, page.dir));
      return {data: q.data, width: q.w, height: q.h};
    }
    const p = film ? moment(file, film.at, film.clear) : picture(file);
    if (!p) throw new Error(`There is no picture at ${src.slice(0, 100)}`);
    return p;
  }
  /** What has been drawn on this canvas: {data, w, h}, from the top, `clear`: its colours are multiplied; nothing when it is empty. */
  seen() {
    const {gl, flat} = this[OWN];
    if (flat) {
      const q = flat.show();
      return q && {...q, clear: true};
    }
    const q = gl?.show();
    return q && {...q, clear: gl.at.alpha && gl.at.premultipliedAlpha, solid: !gl.at.alpha};
  }
  /** Its pixels in a file: {bytes, type}. */
  filed(type, quality) {
    const p = this[OWN].bitmap() ?? {data: new Uint8Array(4 * this.width * this.height), width: this.width, height: this.height};
    return filed(p, type, quality);
  }
  toDataURL(type, quality) {
    if (this.localName !== 'canvas') lacks(`<${this.localName}>.toDataURL`);
    if (!this.width || !this.height) return 'data:,';
    const q = this.filed(type, quality);
    return `data:${q.type};base64,${q.bytes.toString('base64')}`;
  }
  toBlob(f, type, quality) {
    if (this.localName !== 'canvas') lacks(`<${this.localName}>.toBlob`);
    const q = this.width && this.height ? this.filed(type, quality) : null, blob = q && new Blob([q.bytes], {type: q.type});
    setTimeout(() => f(blob));
  }
  /** What a canvas that is no part of the page can do. */
  async convertToBlob({type, quality} = {}) {
    const q = this[OWN].filed(type, quality);
    return new Blob([q.bytes], {type: q.type});
  }
  transferToImageBitmap() {
    const e = this[OWN], q = e.seen(), out = new ImageBitmap(q ? {data: q.clear || q.solid ? q.data : new Uint8Array(raised(q)), width: q.w, height: q.h} : {data: new Uint8Array(4 * e.width * e.height), width: e.width, height: e.height});
    e.flat?.wipe();
    return out;
  }
  transferControlToOffscreen() { return this.me; }
  get duration() { return this.localName === 'video' ? media(fileOf(this.src, page.dir))?.seconds ?? NaN : lacks(`<${this.localName}>.duration`); }
  get videoWidth() { return this.localName === 'video' ? media(fileOf(this.src, page.dir))?.w ?? 0 : lacks(`<${this.localName}>.videoWidth`); }
  get videoHeight() { return this.localName === 'video' ? media(fileOf(this.src, page.dir))?.h ?? 0 : lacks(`<${this.localName}>.videoHeight`); }
  get currentTime() { return this.localName === 'video' ? Number(this.el?.p['data-at'] ?? 0) : lacks(`<${this.localName}>.currentTime`); }
  get readyState() { return this.localName === 'video' ? 4 : lacks(`<${this.localName}>.readyState`); }
  requestVideoFrameCallback(f) { return this[OWN].calls.push(f); }
  cancelVideoFrameCallback() { this[OWN].calls = []; }
  getContext(kind, wish) {
    const e = this[OWN];
    if (e.localName !== 'canvas' || !/^(2d|bitmaprenderer|webgl2?|experimental-webgl|webgpu)$/.test(kind)) lacks(`<${e.localName}>.getContext(${kind ? `'${kind}'` : ''})`);
    if (kind === '2d' || kind === 'bitmaprenderer') {
      const Kind = kind === '2d' ? CanvasRenderingContext2D : ImageBitmapRenderingContext;
      return e.gl || (e.flat && !(e.flat instanceof Kind)) ? null : (e.flat ??= new Kind(e.me, wish, STUDIO));
    }
    const next = kind === 'webgpu';
    return e.flat || (e.gl && !!e.gl.configure !== next) ? null : (e.gl ??= next ? flat(e.me) : webgl(e.me, wish, kind !== 'webgl2'));
  }
}
/** Colours multiplied by their transparency, and the way back. */
const raised = (q) => {
  const d = new Uint8ClampedArray(q.data);
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] < 255) for (let c = 0; c < 3; c++) d[i + c] = Math.round((d[i + c] * d[i + 3]) / 255);
  return d;
};
const plain = (q) => {
  const d = new Uint8ClampedArray(q.data);
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] % 255) for (let c = 0; c < 3; c++) d[i + c] = Math.round((d[i + c] * 255) / d[i + 3]);
  return {...q, data: d, clear: false};
};
/** What a canvas has to know of the page that it is in (see CanvasRenderingContext2D). */
let known = '';
const STUDIO = {
  ImageData, dir: () => page.dir, changes: () => changes, tree: () => finished(tree),
  ready() {
    // the page's own fonts are there once it was laid out
    const faces = page.faces(), key = `${page.css.length}*${faces.length}*${page.dir}`;
    if (key !== known) new Frame(1, 1, 1, page.dir).place([], page.css, faces);
    known = key;
  },
  rtl(canvas) {
    if (/direction\s*:\s*rtl/.test(page.css) && pageOf(canvas)) return where(canvas)?.box?.s.direction === 'rtl';
    for (let q = canvas; q?.nodeType === 1; q = q.parentNode) {
      const d = q.style.direction || q.getAttribute('dir');
      if (d) return d === 'rtl';
    }
    return false;
  },
  picture(q) {
    const e = q?.[OWN];
    if (!e) {
      if (!(q instanceof ImageBitmap)) throw new TypeError("The provided value is not of type '(CSSImageValue or HTMLCanvasElement or HTMLImageElement or HTMLVideoElement or ImageBitmap or OffscreenCanvas or SVGImageElement or VideoFrame)'.");
      if (!q.width || !q.height) throw new DOMException('The image source is detached.', 'InvalidStateError');
      return {data: q.data, w: q.width, h: q.height, clear: !q.clean};
    }
    if (e.localName === 'canvas') {
      if (!e.width || !e.height) throw new DOMException(`The image argument is a canvas element with a width or height of 0.`, 'InvalidStateError');
      return e.seen();
    }
    const src = String((e.localName === 'image' ? e.getAttribute('href') : e.src) || '');
    // a picture that is not here yet is not drawn
    if (!src || (e.localName === 'img' && e.ready && !e.size)) return null;
    if (e.localName === 'img' || e.localName === 'image') {
      const film = frameOf(src), file = fileOf(film?.src ?? src, page.dir);
      if (vector(file)) {
        const [w, h] = e.size ?? extent(src);
        return {file, w, h};
      }
    }
    const p = e.bitmap();
    return {data: p.data, w: p.width, h: p.height};
  },
};
const DRAWN = new Set('svg g path rect circle ellipse line polyline polygon text tspan image use defs clipPath mask linearGradient radialGradient stop pattern filter symbol marker foreignObject textPath'.split(' '));
let frame_ = null;
const beside = (e, by, list) => {
  const all = e.parentNode?.[list] || [], i = all.indexOf(e.me);
  return i < 0 ? null : all[i + by] ?? null;
};
/** Whether an element of a tree is the one that `e` stands for. */
const is = (n, e) => (n.node ? n.node[OWN] === e[OWN] : n.at !== undefined && keyOf(n) === e.key);
/** What an element of a page has besides, and what cannot be done here. Anything else a film may keep in it. */
const GUARD = {
  get: (e, k) => (k in e ? Reflect.get(e, k, e) : typeof k === 'symbol' || /^[_$]|^is(?!EqualNode|SameNode|ContentEditable|DefaultNamespace)[A-Z]|^(then|toJSON|depth|canvas|image|displayWidth|displayHeight)$/.test(k) ? undefined : /^on[a-z]+$/.test(k) ? e.on[k] ?? null : lacks(`<${e.localName}>.${k}`)),
  set(e, k, v) {
    if (k in e) {
      if (Reflect.set(e, k, v, e)) return true;
      return lacks(`setting <${e.localName}>.${String(k)}`);
    }
    if (typeof k === 'string' && /^on[a-z]+$/.test(k)) e.on[k] = v;
    else if (/^(title|lang|dir|tabIndex|hidden|alt|crossOrigin|href|rel|type|media|draggable|loading|decoding|fetchPriority|referrerPolicy)$/.test(String(k))) e.setAttribute(k, v);
    else if (typeof k === 'symbol' || /^[_$]/.test(k)) e[k] = v;
    else lacks(`setting <${e.localName}>.${k}`);
    return true;
  },
};
/** A new element of a page. */
export function element(tag) {
  const e = new Element(String(tag)), me = new Proxy(e, GUARD);
  e.me = me;
  return me;
}
/** <html>, <head> or <body>. */
export function rootElement(tag) {
  const e = element(tag);
  e[OWN].root = true;
  e[OWN].kids = [];
  return e;
}
/** What `e` is when it was made by hand: its name; '' for anything else. */
export const handmade = (e) => (e?.[OWN] && !e[OWN].el ? e[OWN].localName : '');
/** The style sheets that were put into the page by hand, and whether something else was left there to be seen. */
export const leftIn = (roots) => {
  const css = [], more = [];
  const look = (e) => {
    if (e instanceof Words) return;
    const o = e[OWN];
    if (o.localName === 'style') css.push(o.textContent);
    else if (o.localName === 'link' && /stylesheet/.test(o.attrs.rel || '')) css.push(`@import url("${o.attrs.href}");`);
    else if (!/^(meta|script|link|title|base)$/.test(o.localName)) more.push(o.localName);
  };
  for (const r of roots) for (const k of r[OWN].kids) look(k);
  return {css: css.join('\n'), more};
};

/* ------------------------------------------------------------------------------------------------------------- measuring */

let last = null;
/** The page with everything in its place. */
function laid(nodes, key) {
  if (last?.key === key && last.changes === changes) return last;
  const f = new Frame(page.width, page.height, 1, page.dir), placed = f.place(nodes(), page.css, page.faces()), of = new Map();
  const key_ = (n) => (n.node ? n.node[OWN] : n.at === undefined ? null : keyOf(n));
  for (const b of f.layout.boxes.values()) if (key_(b.n)) of.set(key_(b.n), {box: b});
  const lines = (b) => {
    for (const k of b.kids || []) if (k.kind === 'text') for (const r of k.rows || []) for (const [e, q] of f.spans(r)) {
      const own = key_(e.n);
      if (!own) continue;
      const g = f.layout.room(e.s, layout(' ', f.layout.font(e.s))), y = k.Y + r.base - g.asc - e.pad[0] - q.raise + q.dy, had = of.get(own);
      const now = [q.x0 + q.dx, y, q.x1 + q.dx, y + g.asc + g.desc + e.pad[0] + e.pad[1]];
      if (!had) of.set(own, {line: now, up: b});
      else if (had.line) had.line = [Math.min(had.line[0], now[0]), Math.min(had.line[1], now[1]), Math.max(had.line[2], now[2]), Math.max(had.line[3], now[3])];
    }
  };
  lines(placed.top);
  for (const b of f.layout.boxes.values()) lines(b);
  return (last = {key, changes, f, of, nodes: placed.nodes, base: placed.base});
}
function pageOf(e) {
  let top = e[OWN];
  while (top.up) top = top.up[OWN];
  return top.el ? laid(() => finished(tree), 'react') : top.root ? laid(() => top.kids.map(node), top.me) : null;
}
/** Where an element stands: {seen: the rectangle on the screen, w, h, left, top, inner, full()}. */
function where(e) {
  const p = pageOf(e), q = p?.of.get(e[OWN]) ?? p?.of.get(e.key);
  if (!q) return null;
  const {f} = p, on = (b, q) => covered(f.stand(b), q) || [0, 0, 0, 0];
  if (q.line) {
    const [x, y, r, b] = q.line, hold = q.up.out ? q.up : q.up.hold || q.up;
    return {seen: on(q.up, q.line), w: r - x, h: b - y, left: x - hold.X, top: y - hold.Y};
  }
  const {box: b} = q, hold = b.hold || b, bd = hold.bd || [0, 0, 0, 0], inner = {w: b.w - b.bd[1] - b.bd[3], h: b.h - b.bd[0] - b.bd[2]};
  return {box: b, seen: on(b, [b.X, b.Y, b.X + b.w, b.Y + b.h]), w: b.w, h: b.h, left: b.X - hold.X - bd[3], top: b.Y - hold.Y - bd[0], inner, full: () => {
    // how far what is in it reaches, with its own padding at the end
    const x0 = b.X + b.bd[3], y0 = b.Y + b.bd[0], rtl = b.s.direction === 'rtl';
    let [w, h] = [inner.w, inner.h];
    const rolls = /hidden|auto|scroll/.test(`${b.css.overflowX || ''}${b.css.overflowY || ''}`); // only then its own padding follows the end
    const reach = (k) => {
      if (k.mark) return;
      if (k.kind === 'text') {
        for (const r of k.rows || []) add(k.X + r.x, k.Y + r.y, k.X + r.x + r.w, k.Y + r.y + r.h, true);
        return;
      }
      add(k.X - k.mg[3], k.Y - k.mg[0], k.X + k.w + k.mg[1], k.Y + k.h + k.mg[2], true);
      if (!/hidden|clip|auto|scroll/.test(`${k.css.overflowX || ''}${k.css.overflowY || ''}`)) for (const c of [...k.kids, ...(k.out || [])]) reach(c);
    }, add = (x, y, r, o, pad) => {
      const more = pad && rolls;
      w = Math.max(w, rtl ? b.X + b.w - b.bd[1] - x + (more ? b.pd[3] : 0) : r - x0 + (more ? b.pd[1] : 0));
      h = Math.max(h, o - y0 + (more ? b.pd[2] : 0));
    };
    for (const k of [...b.kids, ...(b.out || [])]) reach(k);
    return [w, h];
  }};
}
/** matchMedia(): whether a question of a style sheet is answered with yes. */
export const queried = (q) => answers(q.replace(/\(\s*(?:-webkit-)?(min-|max-)?(?:resolution|device-pixel-ratio)\s*:\s*([\d.]+)\s*(\w*)\s*\)/g, (_, how, v, unit) => {
  const want = Number(v) / (unit === 'dpi' ? 96 : 1), is = page.scale ?? 1;
  return (how === 'min-' ? is >= want : how === 'max-' ? is <= want : Math.abs(is - want) < 1e-6) ? '(min-width: 0px)' : '(max-width: 0px)';
}), page.width, page.height);
/** getComputedStyle(): what an element looks like in the end, as far as it is known here. */
const FIRST = {overflow: 'visible', overflowX: 'visible', overflowY: 'visible', position: 'static', opacity: '1', visibility: 'visible', transform: 'none', float: 'none', zIndex: 'auto', pointerEvents: 'auto', direction: 'ltr', writingMode: 'horizontal-tb', objectFit: 'fill', cursor: 'auto', boxSizing: 'content-box'};
export function computed(e) {
  const read = (k) => {
    const name = camel(String(k)), q = e[OWN].root ? null : where(e), {css = {}, s = {}, bd, pd} = q?.box ?? {}, v = css[name] ?? s[name];
    if ((name === 'width' || name === 'height') && bd) return `${name === 'width' ? q.w - (css.boxSizing === 'border-box' ? 0 : bd[1] + bd[3] + pd[1] + pd[3]) : q.h - (css.boxSizing === 'border-box' ? 0 : bd[0] + bd[2] + pd[0] + pd[2])}px`;
    if (name === 'display') return v ?? (e[OWN].root || q?.box ? 'block' : 'inline');
    if (typeof v === 'number') return /^(opacity|zIndex|fontWeight|flexGrow|flexShrink|order|lineHeight)$/.test(name) ? String(v) : `${v}px`;
    return v !== undefined && !/calc|%|em\b/.test(v) ? String(v) : FIRST[name] ?? lacks(`getComputedStyle().${name}`);
  };
  return new Proxy({}, {get: (_, k) => (typeof k === 'symbol' ? undefined : k === 'getPropertyValue' ? read : read(k))});
}
/** An element of a drawing as it is styled: [frame, element, its style]. */
function drawn(e) {
  const p = pageOf(e);
  let out = null;
  const look = (n, s) => {
    if (out || typeof n === 'string') return;
    const own = p.f.layout.boxes.get(n)?.s ?? p.f.style(n.p, s);
    if (is(n, e)) out = [p.f, n, own];
    else for (const c of n.c) look(c, own);
  };
  for (const n of p?.nodes || []) look(n, p.base);
  if (!out && !p) {
    const f = new Frame(page.width, page.height, 1, page.dir), n = e.node();
    out = [f, n, f.style(n.p, {})];
  }
  return out || lacks(`measuring <${e.localName}>`);
}
function outline(e) {
  const [f, n] = drawn(e);
  return flatten(f.ops(n, {box: {w: page.width, h: page.height}}), ID, new Poly(), 0.01, 0);
}
