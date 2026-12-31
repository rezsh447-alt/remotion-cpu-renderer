/** What a film's code finds in place of a browser's own names. Whatever would need a real page says so with an error; then Remotion
 *  itself has to draw the film (see core/browser.mjs). Nothing of a browser is quietly missing. */
import {CanvasGradient, CanvasPattern, CanvasRenderingContext2D, ImageBitmapRenderingContext, OffscreenCanvasRenderingContext2D, Path2D} from '../canvas.mjs';
import {computed, DOMParser, element, inPage, leftIn, queried, rootElement, words, world, XMLSerializer} from '../dom.mjs';
import {Font, rule} from '../fonts.mjs';
import {DOMMatrix, DOMMatrixReadOnly, DOMPoint, DOMRect} from '../matrix.mjs';
import {pcm} from '../media.mjs';
import {PLACE, Waiting} from '../remote.mjs';
import {bitmap, gpu, ImageBitmap, ImageData, kinds, names} from '../stage.mjs';
import {browser_, dir_, fetch_, view_} from './remotion.mjs';
import {Worker, XMLHttpRequest} from './worker.mjs';

export {CanvasGradient, CanvasPattern, CanvasRenderingContext2D, DOMMatrix, DOMMatrixReadOnly, DOMParser, DOMPoint, DOMRect, ImageBitmap, ImageBitmapRenderingContext, ImageData, OffscreenCanvasRenderingContext2D, Path2D, Worker, XMLHttpRequest, XMLSerializer};
export const DOMPointReadOnly = DOMPoint, DOMRectReadOnly = DOMRect, WebKitCSSMatrix = DOMMatrix;

const nothing = () => {};
export const requestAnimationFrame = (f) => setTimeout(() => f(performance.now()), 4), cancelAnimationFrame = (n) => clearTimeout(n);
export const requestIdleCallback = (f) => setTimeout(() => f({didTimeout: false, timeRemaining: () => 10}), 1), cancelIdleCallback = (n) => clearTimeout(n);
const listen = {addEventListener: nothing, removeEventListener: nothing, dispatchEvent: () => true}, place = new URL(PLACE);
const own = {...listen, fetch: fetch_, requestAnimationFrame, cancelAnimationFrame, requestIdleCallback, cancelIdleCallback, location: place, origin: place.origin, scrollX: 0, scrollY: 0, name: '', closed: false, isSecureContext: true, crossOriginIsolated: false,
  get innerWidth() { return view_().width; }, get innerHeight() { return view_().height; }, get outerWidth() { return view_().width; }, get outerHeight() { return view_().height; }, get devicePixelRatio() { return view_().scale; }};
/** Names that a browser's window has and Node does not. */
const REAL = /^(matchMedia|getComputedStyle|getSelection|open|print|screen|history|customElements|visualViewport|speechSynthesis|localStorage|sessionStorage|indexedDB|caches|external|frames|chrome|safari|Audio|Option|XMLHttpRequest|DOM\w+|XML\w+|CSS\w*|HTML\w+|SVG\w+|Audio\w+|webkit\w+|Offline\w+|Offscreen\w+|Canvas\w+|WebGL\w+|GPU\w*|Image\w+|createImageBitmap|Path2D|Video\w+|Media\w+|\w+Observer|Element|Node|NodeFilter|NodeList|Range|Selection|Document\w*|ShadowRoot|Touch\w*|Pointer\w*|Mouse\w*|Keyboard\w*|UIEvent|CustomElement\w*|Animation\w*|KeyframeEffect)$/;
const guard = (name, own) => new Proxy(own, {get: (o, k) => (k in o || typeof k === 'symbol' ? Reflect.get(o, k) : browser_(`${name}.${String(k)}`)), has: (o, k) => k in o || (typeof k === 'string' && browser_(`${name}.${k}`))});

/* fonts that a film loads itself */
const faces = new Set();
export class FontFace {
  constructor(family, source, d = {}) {
    Object.assign(this, {family, source, weight: 'normal', style: 'normal', stretch: 'normal', unicodeRange: 'U+0-10FFFF', display: 'auto', featureSettings: 'normal', ascentOverride: 'normal', descentOverride: 'normal', lineGapOverride: 'normal', ...d, status: 'unloaded'});
    this.loaded = new Promise((yes, no) => (this.end = [yes, no]));
    this.loaded.catch(nothing);
  }
  get rule() {
    return (this.made ??= rule({family: this.family, src: this.source, weight: this.weight, style: this.style, stretch: this.stretch, range: this.unicodeRange, up: this.ascentOverride, down: this.descentOverride, between: this.lineGapOverride}, dir_()));
  }
  load() {
    if (this.status === 'unloaded') {
      this.status = 'loading';
      this.read().then(() => ((this.status = 'loaded'), this.end[0](this)), (e) => ((this.status = 'error'), this.end[1](e)));
    }
    return this.loaded;
  }
  async read() {
    for (;;) try {
      const f = new Font(this.rule.sources);
      if (f.font) return;
      throw new Error(`The font ${this.family} cannot be read: ${f.fault || 'no file of a kind that is known here'}`);
    } catch (e) {
      if (!(e instanceof Waiting)) throw e;
      await e.ready;
    }
  }
}
const fonts = {...listen, status: 'loaded', add: (f) => (faces.add(f), fonts), delete: (f) => faces.delete(f), has: (f) => faces.has(f), clear: () => faces.clear(), forEach: (f) => faces.forEach((q) => f(q, q, fonts)), check: () => true,
  keys: () => faces.values(), values: () => faces.values(), entries: () => faces.entries(), [Symbol.iterator]: () => faces.values(), get size() { return faces.size; },
  get ready() { return Promise.allSettled([...faces].filter((f) => f.status !== 'unloaded').map((f) => f.loaded)).then(() => fonts); },
  // the fonts of style sheets are read when their first letter is drawn
  load: async (font) => {
    const mine = [...faces].filter((f) => String(font).toLowerCase().includes(String(f.family).replace(/["']/g, '').toLowerCase()));
    await Promise.all(mine.map((f) => f.load()));
    return mine.length ? mine : [{family: String(font).replace(/^.*?[\d.]+\w+\s+/, ''), status: 'loaded'}];
  }};

const [html, head, body] = ['html', 'head', 'body'].map(rootElement);
const create = (tag) => (/^(video|audio|iframe|object|embed)$/i.test(tag) ? browser_(`document.createElement('${tag}')`) : element(String(tag).toLowerCase()));
export const document = guard('document', {...listen, hidden: false, visibilityState: 'visible', readyState: 'complete', URL: place.href, location: place, title: '', documentElement: html, head, body, fonts, activeElement: body, defaultView: null, nodeType: 9,
  createElement: create, createElementNS: (_, tag) => element(tag), querySelectorAll: (q) => inPage(q, [html, head, body]), querySelector: (q) => inPage(q, [html, head, body])[0] ?? null, getElementById: (id) => inPage(`[id="${String(id).replace(/["\\]/g, '\\$&')}"]`, [body])[0] ?? null,
  getElementsByTagName: (q) => inPage(q, [html, head, body]), getElementsByClassName: (q) => inPage(q.trim().split(/\s+/).map((c) => `.${c}`).join(''), [body]), createTextNode: words, createDocumentFragment: () => browser_('document.createDocumentFragment'), hasFocus: () => true});
export const window = new Proxy(own, {
  get: (o, k) => (k === 'window' || k === 'self' || k === 'globalThis' || k === 'top' || k === 'parent' ? window : k in MORE ? MORE[k] : k in o ? Reflect.get(o, k) : typeof k === 'string' && REAL.test(k) ? browser_(`window.${k}`) : globalThis[k]),
  has: (o, k) => k in o || k in MORE || k in globalThis || (typeof k === 'string' && REAL.test(k)),
});
export const self = window, fetch = fetch_;
const made = (name) => class {
  constructor() {
    browser_(name);
  }
};
/** A picture that is loaded before it is shown. */
export const Image = function (width, height) {
  const e = element('img');
  if (width !== undefined) e.width = width;
  if (height !== undefined) e.height = height;
  return e;
};
/** Tells the size of an element once: nothing resizes it behind the film's back. */
export class ResizeObserver {
  constructor(f) {
    this.f = f;
    this.on = new Set();
  }
  observe(target) {
    this.on.add(target);
    queueMicrotask(() => {
      if (!this.on.has(target)) return;
      const box = target.getBoundingClientRect(), inner = target.inner(), size = (w, h) => [{inlineSize: w, blockSize: h}];
      this.f([{target, contentRect: inner, borderBoxSize: size(target.offsetWidth, target.offsetHeight), contentBoxSize: size(inner.width, inner.height), devicePixelContentBoxSize: size(Math.round(inner.width), Math.round(inner.height))}], this);
    });
  }
  unobserve(target) { this.on.delete(target); }
  disconnect() { this.on.clear(); }
}
/** A question of a style sheet, answered once: the picture does not change its size. */
export const matchMedia = (q) => ({...listen, matches: queried(String(q)), media: String(q), onchange: null, addListener: nothing, removeListener: nothing});
export const getComputedStyle = (e) => computed(e), createImageBitmap = bitmap;
export const screen = {get width() { return view_().width; }, get height() { return view_().height; }, get availWidth() { return view_().width; }, get availHeight() { return view_().height; }, colorDepth: 24, pixelDepth: 24, orientation: {...listen, type: 'landscape-primary', angle: 0}};
/** A canvas that is no part of the page. */
export const OffscreenCanvas = function (width, height) {
  const e = element('canvas');
  e.width = width;
  e.height = height;
  return e;
};
/** The kinds of a page's elements: something can be asked whether it is one, but not be made with them. */
const kind = (name, is) => Object.defineProperty(made(name), Symbol.hasInstance, {value: (e) => e?.nodeType === 1 && typeof e.localName === 'string' && is(e.localName)}), only = (tag) => kind(`HTML${tag[0].toUpperCase()}${tag.slice(1)}Element`, (t) => t === tag);
const drawing = /^(svg|g|path|rect|circle|ellipse|line|polyline|polygon|text|tspan|image|use|defs|clipPath|mask|linearGradient|radialGradient|stop|pattern|filter|symbol|marker|foreignObject|textPath)$/;
export const HTMLElement = kind('HTMLElement', (t) => !drawing.test(t)), SVGElement = kind('SVGElement', (t) => drawing.test(t)), Element = kind('Element', () => true), HTMLCanvasElement = only('canvas'), HTMLVideoElement = only('video'), HTMLDivElement = only('div'), HTMLImageElement = kind('HTMLImageElement', (t) => t === 'img');
OffscreenCanvas.prototype = Object.create(null);
Object.defineProperty(OffscreenCanvas, Symbol.hasInstance, {value: () => false});
HTMLVideoElement.prototype.requestVideoFrameCallback = nothing;
const {WebGL2RenderingContext, WebGLRenderingContext, WebGLProgram, WebGLShader, WebGLBuffer, WebGLTexture, WebGLFramebuffer, WebGLRenderbuffer, WebGLUniformLocation, WebGLVertexArrayObject, WebGLSampler, WebGLSync, WebGLQuery, WebGLTransformFeedback} = kinds;
export {WebGL2RenderingContext, WebGLRenderingContext};
export const {GPU, GPUAdapter, GPUAdapterInfo, GPUBindGroup, GPUBindGroupLayout, GPUBuffer, GPUBufferUsage, GPUCanvasContext, GPUColorWrite, GPUCommandBuffer, GPUCommandEncoder, GPUCompilationInfo, GPUCompilationMessage, GPUComputePassEncoder, GPUComputePipeline, GPUDevice, GPUDeviceLostInfo, GPUError, GPUExternalTexture, GPUInternalError, GPUMapMode, GPUOutOfMemoryError, GPUPipelineError, GPUPipelineLayout, GPUQuerySet, GPUQueue, GPURenderBundle, GPURenderBundleEncoder, GPURenderPassEncoder, GPURenderPipeline, GPUSampler, GPUShaderModule, GPUShaderStage, GPUSupportedFeatures, GPUSupportedLimits, GPUTexture, GPUTextureUsage, GPUTextureView, GPUUncapturedErrorEvent, GPUValidationError} = names;
/** What Node says of itself, and the way to a graphics card. */
export const navigator = new Proxy(globalThis.navigator ?? {}, {get: (o, k) => (k === 'gpu' ? gpu : Reflect.get(o, k, o)), has: (o, k) => k === 'gpu' || k in o});
/** A request may name a file of the project. */
export class Request extends globalThis.Request {
  constructor(input, init) { super(typeof input === 'string' && !/^[a-z][a-z\d+.-]*:/i.test(input) ? new URL(input, place) : input, init); }
}
/** Events that something in a film makes and sends itself. */
const event = (name) => ({[name]: class extends Event { constructor(type, init = {}) { super(type, init); for (const [k, v] of Object.entries(init)) if (!(k in this)) this[k] = v; } }}[name]);
export const ProgressEvent = event('ProgressEvent'), UIEvent = event('UIEvent'), MouseEvent = event('MouseEvent'), PointerEvent = event('PointerEvent'), KeyboardEvent = event('KeyboardEvent');
const MORE = {ProgressEvent, UIEvent, MouseEvent, PointerEvent, KeyboardEvent, matchMedia, getComputedStyle, createImageBitmap, screen, OffscreenCanvas, HTMLElement, SVGElement, Element, HTMLCanvasElement, HTMLVideoElement, HTMLDivElement, HTMLImageElement, ...kinds, ...names, navigator, CanvasGradient, CanvasPattern, CanvasRenderingContext2D, DOMMatrix, DOMMatrixReadOnly, DOMParser, XMLSerializer, DOMPoint, DOMPointReadOnly, DOMRect, DOMRectReadOnly, WebKitCSSMatrix, ImageBitmapRenderingContext, OffscreenCanvasRenderingContext2D, Path2D, ImageBitmap, ImageData, Worker, XMLHttpRequest, Request, document, FontFace, Image, ResizeObserver, AudioBuffer, get AudioContext() { return Sounds; }, get webkitAudioContext() { return Sounds; }, get OfflineAudioContext() { return Sounds; }};
own.document = world.document = document;
export const localStorage = guard('localStorage', {}), sessionStorage = guard('sessionStorage', {});
/** Sound as numbers from -1 to 1. */
export class AudioBuffer {
  constructor({length, numberOfChannels = 1, sampleRate, sides}) {
    this.sides = sides || Array.from({length: numberOfChannels}, () => new Float32Array(length));
    Object.assign(this, {length, numberOfChannels, sampleRate, duration: length / sampleRate});
  }
  getChannelData(n) { return this.sides[n]; }
  copyFromChannel(to, n, at = 0) { to.set(this.sides[n].subarray(at, at + to.length)); }
  copyToChannel(from, n, at = 0) { this.sides[n].set(from.subarray(0, this.length - at), at); }
}
/** The part of an AudioContext that reads sounds, for films that show how loud they are. */
class Sounds {
  constructor(o, _, rate) {
    return new Proxy(this, {get: (q, k) => (k === 'sampleRate' ? rate || o?.sampleRate || 48000 : k === 'state' ? 'running' : k in q || typeof k === 'symbol' || k === 'then' ? Reflect.get(q, k) : browser_(`AudioContext.${k}`))});
  }
  async close() {}
  async resume() {}
  async suspend() {}
  async decodeAudioData(data, yes, no) {
    try {
      const sampleRate = this.sampleRate, sides = await pcm(Buffer.from(data), sampleRate), all = new AudioBuffer({sampleRate, sides, length: sides[0].length, numberOfChannels: sides.length});
      yes?.(all);
      return all;
    } catch (e) {
      no?.(e);
      throw e;
    }
  }
}
export const AudioContext = Sounds, OfflineAudioContext = Sounds,
  Node = made('Node'), IntersectionObserver = made('IntersectionObserver'), MutationObserver = made('MutationObserver'),
  VideoDecoder = made('VideoDecoder'), ImageDecoder = made('ImageDecoder'), AudioDecoder = made('AudioDecoder');
/** What the film has put into its page beside React: its own fonts and style sheets. */
export const page_ = {
  fonts: () => [...faces].filter((f) => f.status === 'loaded').map((f) => f.rule),
  left: () => {
    const {css, more} = leftIn([head, body]);
    if (more.length) try {
      browser_(`<${more[0]}> in document.body`);
    } catch { /* noted */ }
    return css;
  },
};
