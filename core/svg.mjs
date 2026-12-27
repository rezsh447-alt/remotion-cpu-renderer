/** Draws a tree of SVG elements (and the few HTML boxes films use) as commands for the drawing process. */
import fs from 'node:fs';
import path from 'node:path';
import {Cache} from './cache.mjs';
import {parseColor} from './color.mjs';
import {dashed, ellipsePath, flatten, ID, inv, mul, parsePath, parseTransform, pointsPath, Poly, polyLength, rectPath, scaleOf, strange, stroke} from './geom.mjs';
import {Grow, Pass, TH, tidy, TW} from './raster.mjs';
import {inOrder, layout} from './text.mjs';

const TOL = 0.08, FINE = 0.05;
const INHERIT = ['fill', 'stroke', 'strokeWidth', 'strokeLinecap', 'strokeLinejoin', 'strokeMiterlimit', 'strokeDasharray', 'strokeDashoffset',
  'fillOpacity', 'strokeOpacity', 'fillRule', 'clipRule', 'color', 'fontFamily', 'fontSize', 'fontWeight', 'textAnchor', 'direction', 'visibility',
  'paintOrder', 'letterSpacing', 'textAlign', 'lineHeight', 'WebkitTextStroke', 'textShadow', 'whiteSpace'];
/** The other properties this file reads, and those that change nothing in a finished picture. One that is not here is
 *  reported, so that a picture never lacks something in silence. */
const KNOWN = `children key ref id style d x y width height cx cy r rx ry x1 y1 x2 y2 points pathLength transform transformOrigin transformBox opacity
  filter clipPath mask maskUnits maskContentUnits clipPathUnits mixBlendMode isolation display href xlinkHref src viewBox preserveAspectRatio overflow position left right top bottom inset margin
  background backgroundColor backgroundImage border borderRadius boxShadow objectFit pointerEvents userSelect willChange shapeRendering textRendering
  imageRendering WebkitFontSmoothing xmlns role alt dy dx`;
const KEYS = new Map([...KNOWN.split(/\s+/).map((k) => [k, 2]), ...INHERIT.map((k) => [k, 1])]);
const BLEND = {normal: 0, multiply: 1, screen: 2, overlay: 3, darken: 4, lighten: 5, 'color-dodge': 6, 'color-burn': 7, 'hard-light': 8, 'soft-light': 9,
  difference: 10, exclusion: 11, hue: 12, saturation: 13, color: 14, luminosity: 15, 'plus-lighter': 16};
const SHAPES = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polygon', 'polyline', 'text']);
/** Filter steps that look further than their own pixel. */
const FAR = new Set(['feGaussianBlur', 'feOffset', 'feDropShadow', 'feDisplacementMap', 'feMorphology', 'feDiffuseLighting', 'feSpecularLighting']);
const HIDDEN = new Set(['defs', 'linearGradient', 'radialGradient', 'clipPath', 'mask', 'filter', 'pattern', 'symbol', 'marker', 'title', 'desc', 'style', 'metadata', 'script', 'composition']);
const BOXES = new Set(['div', 'span', 'section', 'main', 'p', 'h1', 'h2', 'h3']);

/** What is read of the elements that are not drawn themselves, and of filter steps. */
const READS = new Map(Object.entries({
  linearGradient: 'x1 y1 x2 y2 gradientUnits gradientTransform spreadMethod', radialGradient: 'cx cy r fx fy gradientUnits gradientTransform spreadMethod',
  pattern: 'x y width height patternUnits patternTransform', mask: 'x y width height maskUnits maskContentUnits maskType', clipPath: 'clipPathUnits transform clipPath clipRule',
  filter: 'x y width height filterUnits', feGaussianBlur: 'stdDeviation', feColorMatrix: 'type values', feComponentTransfer: '', feComposite: 'operator k1 k2 k3 k4', feBlend: 'mode',
  feMerge: '', feOffset: 'dx dy', feDropShadow: 'dx dy stdDeviation floodColor floodOpacity', feFlood: 'floodColor floodOpacity', feDisplacementMap: 'scale xChannelSelector yChannelSelector',
  feMorphology: 'operator radius', feTurbulence: 'baseFrequency numOctaves seed type', feDiffuseLighting: 'surfaceScale diffuseConstant lightingColor',
  feSpecularLighting: 'surfaceScale specularConstant specularExponent lightingColor',
}).map(([k, v]) => [k, new Set(`id children key ref style href xlinkHref in in2 result colorInterpolationFilters color ${v}`.split(' '))]));
/** Values that change nothing, on properties that are not read. */
const USUAL = {patternContentUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', stitchTiles: 'noStitch', edgeMode: 'none'};

/** Lengths in units that are not read here (10vw): reported at the end of the frame. */
const odd = new Set();
const num = (v, rel = 1, or = 0) => {
  if (typeof v === 'number') return v;
  if (v === undefined || v === null || v === '') return or;
  const n = parseFloat(v);
  if (Number.isNaN(n)) return or;
  const s = String(v), c = s.charCodeAt(s.length - 1);
  if (c === 37) return (n / 100) * rel;
  if (c > 64 && !/(px|deg|turn)$/.test(s)) odd.add(s);
  return n;
};
/** A length in a text of `size`: em counts in sizes of its letters. */
const em = (v, size, or = 0) => (typeof v === 'string' && /\dem$/.test(v) ? parseFloat(v) * size : typeof v === 'string' && v.endsWith('rem') ? parseFloat(v) * 16 : num(v, 1, or));
/** How light a letter's colour is, 1..8: browsers draw light letters heavier. Letters taller than about 256 px are plain shapes. */
const lightness = (c) => 1 + (Math.round(255 * (0.2126 * c[0] ** 2.2 + 0.7152 * c[1] ** 2.2 + 0.0722 * c[2] ** 2.2) ** (1 / 2.2)) >> 5);
const inked = (size) => size < 210;
/** An opacity: outside 0..1 it is cut off, as in a browser. */
const part = (v) => Math.min(1, Math.max(0, num(v, 1, 1)));
const get = (p, k) => (p.style && p.style[k] !== undefined ? p.style[k] : p[k]);
const refOf = (v) => {
  const m = typeof v === 'string' && v.match(/^url\(\s*['"]?#([^'")]+)['"]?\s*\)/);
  return m ? m[1] : null;
};
/** Splits at top-level commas or spaces, keeping brackets whole. */
const split = (s, sep) => {
  const out = [];
  let depth = 0, cur = '';
  for (const c of s) {
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (!depth && (sep === ',' ? c === ',' : /\s/.test(c))) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
};

/** HTML that stands in line with the text, and HTML that takes its place below what came before it. */
const inline = (c) => typeof c === 'string' || c.t === 'span';
const flows = (c) => typeof c !== 'string' && !HIDDEN.has(c.t) && !/^(absolute|fixed)$/.test((c.p.style || {}).position) && get(c.p, 'display') !== 'none';
/** True when something inside blends with what lies behind it, and nothing on the way keeps that to itself. */
const blending = new WeakMap(), set = (v) => v && v !== 'none' && v !== 'normal';
function mixes(n) {
  let v = blending.get(n);
  if (v === undefined) blending.set(n, (v = n.c.some((c) => typeof c !== 'string' && !HIDDEN.has(c.t) && (set(get(c.p, 'mixBlendMode')) || (part(get(c.p, 'opacity')) === 1 && !set(get(c.p, 'filter')) && !set(get(c.p, 'mask')) && !set(get(c.p, 'clipPath')) && mixes(c))))));
  return v;
}

const boxes = new WeakMap();
function opsBox(ops) {
  let b = boxes.get(ops);
  if (!b) boxes.set(ops, (b = polyBox(flatten(ops, ID, new Poly(64), 0.02))));
  return b;
}
function polyBox(p) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.n; i++) grow(b, p.x[i], p.y[i]);
  return b;
}
const grow = (b, x, y) => {
  if (x < b[0]) b[0] = x;
  if (y < b[1]) b[1] = y;
  if (x > b[2]) b[2] = x;
  if (y > b[3]) b[3] = y;
};
const mapBox = (m, [x0, y0, x1, y1]) => {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) grow(b, m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
  return b;
};

const lutCache = new Cache(2000);
/** 256 premultiplied colours for a list of [offset, r, g, b, a] stops. CSS gradients blend premultiplied colours. */
function lutFor(stops, css) {
  const key = (css ? 'c' : 's') + stops.join('|');
  let e = lutCache.get(key);
  if (e) return e;
  const data = new Float32Array(1024);
  let i = 0;
  for (let k = 0; k < 256; k++) {
    const t = k / 255;
    while (i < stops.length && stops[i][0] <= t) i++;
    const a = stops[Math.max(0, i - 1)], b = stops[Math.min(stops.length - 1, i)];
    const u = b[0] > a[0] ? Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0]))) : 0;
    const al = a[4] + (b[4] - a[4]) * u;
    for (let c = 1; c < 4; c++) data[4 * k + c - 1] = css ? a[c] * a[4] + (b[c] * b[4] - a[c] * a[4]) * u : (a[c] + (b[c] - a[c]) * u) * al;
    data[4 * k + 3] = al;
  }
  e = {key, data, opaque: stops.every((s) => s[4] >= 1)};
  lutCache.set(key, e);
  return e;
}

const lattices = new Cache(100);
/** Permutation and gradient tables of feTurbulence, from the reference code in the SVG specification. */
function lattice(seed) {
  let out = lattices.get(seed);
  if (out) return out;
  let s = Math.trunc(seed);
  if (s <= 0) s = -(s % 2147483646) + 1;
  if (s > 2147483646) s = 2147483646;
  const rnd = () => {
    s = 16807 * (s % 127773) - 2836 * Math.trunc(s / 127773);
    return s <= 0 ? (s += 2147483647) : s;
  };
  const perm = new Int32Array(514), g = Array.from({length: 4}, () => new Float64Array(1028));
  for (let k = 0; k < 4; k++)
    for (let i = 0; i < 256; i++) {
      perm[i] = i;
      const x = ((rnd() % 512) - 256) / 256, y = ((rnd() % 512) - 256) / 256, n = Math.hypot(x, y);
      g[k][2 * i] = x / n;
      g[k][2 * i + 1] = y / n;
    }
  for (let i = 255; i > 0; i--) {
    const k = perm[i], j = rnd() % 256;
    perm[i] = perm[j];
    perm[j] = k;
  }
  for (let i = 0; i < 258; i++) {
    perm[256 + i] = perm[i];
    for (let k = 0; k < 4; k++) {
      g[k][512 + 2 * i] = g[k][2 * i];
      g[k][512 + 2 * i + 1] = g[k][2 * i + 1];
    }
  }
  out = new Float32Array(514 + 4 * 1028);
  out.set(perm);
  g.forEach((q, k) => out.set(q, 514 + 1028 * k));
  lattices.set(seed, out);
  return out;
}

const RAMP = Array.from({length: 256}, (_, i) => i / 255);
const saturateMatrix = (s) => [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s, 0, 0, 0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s, 0, 0,
  0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s, 0, 0, 0, 0, 0, 1, 0];
const hueMatrix = (deg) => {
  const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180);
  return [0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928, 0, 0,
    0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.14, 0.072 - c * 0.072 - s * 0.283, 0, 0,
    0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072, 0, 0, 0, 0, 0, 1, 0];
};
const mixTo = (m, k) => m.map((v, i) => v * k + (i % 6 ? 0 : 1 - k));
const SEPIA = [0.393, 0.769, 0.189, 0, 0, 0.349, 0.686, 0.168, 0, 0, 0.272, 0.534, 0.131, 0, 0, 0, 0, 0, 1, 0];
const scaleMatrix = (k, b = 0) => [k, 0, 0, 0, b, 0, k, 0, 0, b, 0, 0, k, 0, b, 0, 0, 0, 1, 0];

const sizes = new Map();
/** Width and height of a PNG or JPEG file, or null. */
function imageSize(file) {
  if (sizes.has(file)) return sizes.get(file);
  let out = null;
  if (fs.existsSync(file)) {
    const b = fs.readFileSync(file);
    if (b.readUInt32BE(0) === 0x89504e47) out = [b.readUInt32BE(16), b.readUInt32BE(20)];
    else if (b.readUInt16BE(0) === 0xffd8)
      for (let i = 2; i < b.length - 9; i += 2 + b.readUInt16BE(i + 2))
        if (b[i + 1] >= 0xc0 && b[i + 1] <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(b[i + 1])) {
          out = [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
          break;
        }
  }
  sizes.set(file, out);
  return out;
}

/** What every frame of this thread writes into, one after the other. */
const store = {data: new Grow(Uint8Array, 1 << 20), segs: new Grow(Int16Array, 5 << 14)};
/** Filter steps that read two pictures, and those that read none. */
const TWO = new Set(['feComposite', 'feBlend', 'feDisplacementMap']), NONE = new Set(['feTurbulence', 'feFlood']);

/** Collects the passes, filter steps and data of one frame. */
export class Frame {
  constructor(width, height, scale = 1, publicDir = '') {
    this.publicDir = publicDir;
    this.files = new Map();
    this.scale = scale;
    this.w = Math.round(width * scale);
    this.h = Math.round(height * scale);
    this.width = width;
    this.height = height;
    this.steps = [];
    this.pool = 0;
    this.spare = [];
    this.used = new Map();
    this.log = [];
    this.bytes = store.data.clear();
    this.segs = store.segs.clear();
    this.luts = new Map();
    this.ids = new Map();
    this.scopes = new Map();
    this.warnings = new Set();
    this.a = new Poly();
    this.b = new Poly();
    this.d = new Poly();
    this.e = new Poly();
  }
  /** Room for a picture of w x h in the pool: the smallest free place that holds it, else at the end. `log` lists the
   *  places of the group being drawn. */
  alloc(w, h) {
    const n = w * h, free = this.spare;
    let best = -1, off;
    for (let i = 0; i < free.length; i++) if (free[i].n >= n && (best < 0 || free[i].n < free[best].n)) best = i;
    const last = free[free.length - 1];
    if (best >= 0) {
      const q = free[best];
      off = q.off;
      q.off += n;
      q.n -= n;
      if (!q.n) free.splice(best, 1);
    } else if (last && last.off + last.n === this.pool) {
      off = free.pop().off;
      this.pool = off + n;
    } else {
      off = this.pool;
      this.pool += n;
    }
    this.used.set(off, n);
    this.log.push(off);
    return off;
  }
  /** Gives a picture's place back. */
  give(off) {
    const n = this.used.get(off), free = this.spare, k = this.log.lastIndexOf(off);
    if (k >= 0) this.log.splice(k, 1);
    if (n === undefined) return;
    this.used.delete(off);
    let i = 0;
    while (i < free.length && free[i].off < off) i++;
    free.splice(i, 0, {off, n});
    if (i + 1 < free.length && off + n === free[i + 1].off) free[i].n += free.splice(i + 1, 1)[0].n;
    if (i && free[i - 1].off + free[i - 1].n === off) free[i - 1].n += free.splice(i, 1)[0].n;
  }
  /** Runs one step of a filter: what it makes on the way is given back, all but its result. */
  step(work) {
    const outer = this.log;
    this.log = [];
    const out = work();
    for (const o of this.log.slice()) if (o !== out.off) this.give(o);
    outer.push(...this.log);
    this.log = outer;
    return out;
  }
  data(array) {
    const {bytes} = this, at = (bytes.n + 15) & ~15, n = array.byteLength;
    bytes.room(at - bytes.n + n).set(new Uint8Array(array.buffer, array.byteOffset, n), at);
    bytes.n = at + n;
    return at;
  }
  lut(e) {
    let i = this.luts.get(e.key);
    if (i === undefined) this.luts.set(e.key, (i = {index: this.luts.size, data: e.data}));
    return i.index;
  }
  close(pass, off) {
    this.steps.push(['fine', pass.w, pass.h, off, ...pass.finish((a) => this.data(a))]);
  }
  warn(s) {
    this.warnings.add(s);
  }
  /** Ids belong to the nearest element with `data-scope`, so two drawings may use the same id for different things. */
  collect(nodes, ids = this.ids) {
    for (const n of nodes) {
      if (typeof n === 'string') continue;
      let own = ids;
      if (n.p['data-scope'] !== undefined) {
        own = new Map();
        own.up = ids;
        this.scopes.set(n, own);
      }
      if (n.p.id && !own.has(n.p.id)) own.set(n.p.id, n);
      this.collect(n.c, own);
    }
  }
  find(id) {
    for (let m = this.ids; m; m = m.up) if (m.has(id)) return m.get(id);
    return undefined;
  }

  /** Draws the whole tree and returns the message for the drawing process. `room(n)` gives n bytes to write into. */
  render(tree, background, room = (n) => new Uint8Array(n)) {
    const nodes = Array.isArray(tree) ? tree : [tree];
    this.collect(nodes);
    const main = this.alloc(this.w, this.h), pass = new Pass(this.w, this.h, 0, 0, this.segs);
    const st = {pass, m: [this.scale, 0, 0, this.scale, 0, 0], s: {}, alpha: 1, box: {x: 0, y: 0, w: this.width, h: this.height}};
    if (background) this.rect(st, 0, 0, this.width, this.height, background);
    for (const n of nodes) this.node(n, st);
    this.close(pass, main);
    for (const t of strange) this.warn(`transform ${t}() is not drawn`);
    for (const v of odd) this.warn(`the length ${v} is read as ${parseFloat(v)}`);
    strange.clear();
    odd.clear();
    const {bytes, segs} = this, luts = (bytes.n + 15) & ~15, edges = luts + 4096 * Math.max(1, this.luts.size), blob = room(edges + 2 * segs.n);
    blob.set(bytes.view());
    for (const {index, data} of this.luts.values()) new Float32Array(blob.buffer, blob.byteOffset + luts + 4096 * index, 1024).set(data);
    new Int16Array(blob.buffer, blob.byteOffset + edges, segs.n).set(segs.view());
    tidy();
    return {head: {w: this.w, h: this.h, main, pool: this.pool, luts, segs: edges, steps: this.steps, bytes: blob.byteLength}, blob, warnings: [...this.warnings]};
  }

  style(p, s) {
    let out = s;
    const put = (k, v) => {
      if (v === undefined || v === null || v === 'inherit') return;
      if (out === s) out = {...s};
      out[k] = v;
    };
    const read = (q) => {
      for (const k in q) {
        const c = KEYS.get(k);
        if (c === 1) put(k, q[k]);
        else if (!c && q[k] !== undefined && q[k] !== null && q[k] !== false && !/^(data-|aria-|on[A-Z])/.test(k)) this.warn(`${k} is not drawn`);
      }
    };
    read(p);
    if (p.style) read(p.style);
    return out;
  }

  /** Reports what a definition says and this file does not read. */
  read(e) {
    const known = READS.get(e.t);
    if (known) for (const k in e.p) if (!known.has(k) && e.p[k] !== undefined && e.p[k] !== null && String(e.p[k]) !== USUAL[k] && !/^(data-|aria-)/.test(k)) this.warn(`${k} of <${e.t}> is not read`);
    return e;
  }

  node(n, st) {
    if (typeof n === 'string') return;
    if (HIDDEN.has(n.t)) return void (n.t === 'style' && this.warn('<style>: style sheets are not read'));
    const own = this.scopes.get(n), outer = this.ids;
    if (own) this.ids = own;
    this.draw(n, st);
    this.ids = outer;
  }
  draw(n, st) {
    const p = n.p, show = get(p, 'display');
    if (show === 'none') return;
    if (show && /flex|grid|table|list|contents/.test(show)) this.warn(`display: ${show} is drawn as a plain box`);
    const alpha = part(get(p, 'opacity'));
    if (alpha <= 0) return;
    const html = BOXES.has(n.t) || n.t === 'img' || (n.t === 'svg' && !st.svg), s = this.style(p, st.s);
    let m = st.m, box = st.box, hold = st.hold;
    if (html) {
      box = this.place(n, {...st, s});
      const t = get(p, 'transform'), moves = t && t !== 'none';
      if (moves) m = this.about(m, t, get(p, 'transformOrigin') || '50% 50%', box);
      if (moves || get(p, 'filter') || (p.style && p.style.position && p.style.position !== 'static')) hold = box;
    } else {
      const t = get(p, 'transform');
      if (t) m = get(p, 'transformOrigin') ? this.about(m, t, get(p, 'transformOrigin'), {x: 0, y: 0, w: this.width, h: this.height}, n, st) : mul(m, parseTransform(t));
    }
    if (!(Math.abs(m[0] * m[3] - m[1] * m[2]) > 1e-12)) return;
    const next = {...st, m, box, hold, s, flow: 0}, pass = st.pass;
    const clipBefore = pass.clip, clip = get(p, 'clipPath'), filter = get(p, 'filter'), mask = refOf(get(p, 'mask')), mode = get(p, 'mixBlendMode'), blend = BLEND[mode] || 0;
    if (mode && BLEND[mode] === undefined) this.warn(`mixBlendMode ${mode} is not drawn`);
    if (clip && clip !== 'none') this.clip(clip, n, next);
    const filtered = filter && filter !== 'none';
    // what is clipped as a group keeps the blending inside it to itself, as in a browser
    const alone = ((clip && clip !== 'none') || get(p, 'isolation') === 'isolate' || (html && set(get(p, 'transform')))) && n.c.length && mixes(n);
    const layer = mask || blend || alone || (alpha < 1 && !filtered && !(SHAPES.has(n.t) && this.single(n, next)));
    const inner = {...next, alpha: layer || filtered ? 1 : alpha};
    if (layer) pass.begin();
    const before = pass.clip;
    if (layer) pass.clip = 0;
    if (filtered) this.filtered(n, inner, String(filter), layer ? 1 : alpha);
    else this.content(n, inner);
    if (mask) this.mask(mask, n, next);
    if (layer) {
      pass.clip = before;
      pass.end(alpha, blend);
    }
    pass.clip = clipBefore;
  }

  /** True when a shape paints once, so its opacity can go into the paint. */
  single(n, st) {
    const s = st.s, fill = n.t !== 'line' && (s.fill ?? '#000') !== 'none', line = s.stroke && s.stroke !== 'none' && num(s.strokeWidth, 1, 1) > 0;
    return !(fill && line);
  }

  about(m, t, origin, box, n, st) {
    const [ox, oy = '50%'] = split(String(origin).replace(/left|top/g, '0%').replace(/right|bottom/g, '100%').replace(/center/g, '50%'), ' ');
    if (n && get(n.p, 'transformBox') === 'fill-box') {
      const b = this.bounds(n, ID, st.s) || [0, 0, 0, 0];
      box = {x: b[0], y: b[1], w: b[2] - b[0], h: b[3] - b[1]};
    }
    const x = box.x + num(ox, box.w), y = box.y + num(oy, box.h);
    const css = String(t).replace(/translate(X|Y)?\(([^)]*)\)/g, (_, a, v) => `translate${a || ''}(${split(v, ',').map((q, i) => num(q, a === 'Y' || i ? box.h : box.w)).join(',')})`);
    return mul(mul(mul(m, [1, 0, 0, 1, x, y]), parseTransform(css)), [1, 0, 0, 1, -x, -y]);
  }

  content(n, st) {
    const t = n.t, p = n.p;
    if (SHAPES.has(t)) {
      if (st.s.visibility === 'hidden') return;
      if (t === 'text') return this.text(n, st);
      return this.shape(this.ops(n, st), p.pathLength ? {...st, pathLength: num(p.pathLength)} : st);
    }
    if (t === 'g' || t === 'a' || t === 'switch' || t === 'foreignObject') for (const c of n.c) this.node(c, st);
    else if (t === 'svg') this.svg(n, st);
    else if (t === 'use') {
      const target = this.find(String(p.href || p.xlinkHref || '').slice(1));
      if (!target) return this.warn(`use: no element ${p.href || p.xlinkHref}`);
      const q = {...st, m: mul(st.m, [1, 0, 0, 1, num(p.x), num(p.y)])};
      if (target.t === 'symbol') this.svg({...target, p: {...target.p, width: p.width ?? target.p.width, height: p.height ?? target.p.height}}, q);
      else this.node(target, q);
    } else if (BOXES.has(t)) this.html(n, st);
    else if (t === 'img') {
      const o = String(get(p, 'objectFit') || 'fill');
      this.picture(p.src, st.box, o === 'cover' ? 'xMidYMid slice' : o === 'contain' ? 'xMidYMid meet' : 'none', st);
    } else if (t === 'image') this.picture(p.href || p.xlinkHref, {x: num(p.x), y: num(p.y), w: num(p.width, st.box.w, NaN), h: num(p.height, st.box.h, NaN)}, p.preserveAspectRatio || 'xMidYMid meet', st);
    else this.warn(`<${t}> is not drawn`);
  }

  svg(n, st) {
    const p = n.p, html = !st.svg, box = html ? st.box : {x: num(p.x), y: num(p.y), w: num(p.width, st.box.w, st.box.w), h: num(p.height, st.box.h, st.box.h)};
    const {pass} = st, before = pass.clip;
    let m = mul(st.m, [1, 0, 0, 1, box.x, box.y]), inner = {x: 0, y: 0, w: box.w, h: box.h};
    if (get(p, 'overflow') !== 'visible') this.clipRect(pass, st.m, box);
    if (p.viewBox) {
      const [x, y, w, h] = String(p.viewBox).split(/[\s,]+/).map(Number), mode = p.preserveAspectRatio || 'xMidYMid meet';
      let sx = box.w / w, sy = box.h / h;
      if (!mode.startsWith('none')) sx = sy = mode.includes('slice') ? Math.max(sx, sy) : Math.min(sx, sy);
      const ax = mode.includes('xMin') ? 0 : mode.includes('xMax') ? 1 : 0.5, ay = mode.includes('YMin') ? 0 : mode.includes('YMax') ? 1 : 0.5;
      m = mul(m, [sx, 0, 0, sy, mode.startsWith('none') ? -x * sx : ax * (box.w - w * sx) - x * sx, mode.startsWith('none') ? -y * sy : ay * (box.h - h * sy) - y * sy]);
      inner = {x, y, w, h};
    }
    for (const c of n.c) this.node(c, {...st, m, svg: true, box: inner});
    pass.clip = before;
  }

  ops(n, st) {
    const p = n.p, {w, h} = st.box, d = Math.sqrt((w * w + h * h) / 2);
    switch (n.t) {
      case 'path': return p.d ? p.d.ops || parsePath(String(p.d)) : [];
      case 'circle': { const r = num(p.r, d); return r > 0 ? ellipsePath(num(p.cx, w), num(p.cy, h), r, r) : []; }
      case 'ellipse': { const a = num(p.rx, w), b = num(p.ry, h); return a > 0 && b > 0 ? ellipsePath(num(p.cx, w), num(p.cy, h), a, b) : []; }
      case 'rect': {
        const a = num(p.width, w), b = num(p.height, h);
        return a > 0 && b > 0 ? rectPath(num(p.x, w), num(p.y, h), a, b, num(p.rx ?? p.ry, w), num(p.ry ?? p.rx, h)) : [];
      }
      case 'line': return [0, num(p.x1, w), num(p.y1, h), 1, num(p.x2, w), num(p.y2, h)];
      default: return p.points ? pointsPath(p.points, n.t === 'polygon') : [];
    }
  }

  shape(ops, st, open = false) {
    if (!ops.length) return;
    const s = st.s, first = String(s.paintOrder || '').trim().startsWith('stroke');
    if (first) this.stroke(ops, st);
    const alpha = part(s.fillOpacity) * st.alpha;
    if (alpha > 0 && !open) {
      const paint = this.paint(s.fill ?? '#000', st, alpha, ops, st.whole);
      if (paint) st.pass.fill(st.pass.cover(flatten(ops, st.m, this.a.clear(), TOL, FINE), s.fillRule === 'evenodd'), paint.index, paint.opaque, st.ink && paint.ink);
    }
    if (!first) this.stroke(ops, st);
  }

  outline(ops, st, width) {
    const s = st.s, k = scaleOf(st.m), err = Math.min(TOL / k, width);
    const list = s.strokeDasharray, dashes = list && list !== 'none';
    // Dashes count every bend of the line, however small, or they would drift along a coast. So do pointed corners: their
    // spikes are up to twice as long as the line is wide, however small the step that makes them.
    const pointed = (s.strokeLinejoin || 'miter') === 'miter' && width * k > 0.3;
    let line = flatten(ops, ID, this.a.clear(), err, dashes || pointed ? 0 : Math.min(FINE / k, width));
    if (dashes) {
      let dash = (Array.isArray(list) ? list : String(list).split(/[\s,]+/)).map((v) => num(v)), off = num(s.strokeDashoffset);
      if (st.pathLength) {
        const f = polyLength(line) / st.pathLength;
        dash = dash.map((v) => v * f);
        off *= f;
      }
      line = dashed(line, dash, off, this.b.clear());
    }
    const out = stroke(line, width, s.strokeLinecap || 'butt', s.strokeLinejoin || 'miter', num(s.strokeMiterlimit, 1, 4), err, this.d.clear());
    const [a, b, c, d, e, f] = st.m;
    for (let i = 0; i < out.n; i++) {
      const x = out.x[i], y = out.y[i];
      out.x[i] = a * x + c * y + e;
      out.y[i] = b * x + d * y + f;
    }
    return out;
  }

  stroke(ops, st) {
    const s = st.s, width = num(s.strokeWidth, 1, 1), alpha = part(s.strokeOpacity) * st.alpha;
    if (!s.stroke || s.stroke === 'none' || !(width > 0) || !(alpha > 0)) return;
    const paint = this.paint(s.stroke, st, alpha, ops, st.whole);
    if (paint) st.pass.fill(st.pass.cover(this.outline(ops, st, width)), paint.index, paint.opaque, st.ink && paint.ink);
  }

  paint(v, st, alpha, ops, box) {
    const p = this.paintOf(v, st, alpha, ops, box);
    if (p) p.ink ??= 5;
    return p;
  }
  paintOf(v, st, alpha, ops, box) {
    if (v === 'none' || v === 'transparent') return null;
    const id = refOf(v);
    if (!id) {
      const c = parseColor(v === 'currentColor' ? st.s.color || '#000' : v);
      if (!c) return void this.warn(`Unknown colour ${v}`);
      const a = c[3] * alpha;
      return a > 0 ? {index: st.pass.paint([0, c[0] * a, c[1] * a, c[2] * a, a]), opaque: a >= 1, ink: lightness(c)} : null;
    }
    const g = this.find(id);
    if (!g) return void this.warn(`No paint #${id}`);
    this.read(g);
    if (g.t === 'pattern') return this.pattern(g, st, alpha, ops);
    let src = g;
    for (let i = 0; i < 5 && !src.c.some((c) => c.t === 'stop'); i++) src = this.find(String(src.p.href || src.p.xlinkHref || '').slice(1)) || {c: [{t: 'stop'}], p: {}, none: 1};
    if (src.none) return null;
    let at = 0;
    const stops = src.c.filter((c) => c.t === 'stop').map((c) => {
      const o = c.p.offset, q = parseColor(get(c.p, 'stopColor') ?? '#000') || [0, 0, 0, 0];
      at = Math.max(at, Math.min(1, Math.max(0, num(o))) || 0);
      return [at, q[0], q[1], q[2], q[3] * part(get(c.p, 'stopOpacity'))];
    });
    const user = g.p.gradientUnits === 'userSpaceOnUse', q = user ? st.box : {x: 0, y: 0, w: 1, h: 1};
    let m = st.m;
    if (!user) {
      const b = box || opsBox(ops);
      if (!(b[2] > b[0] && b[3] > b[1])) return null;
      m = mul(m, [b[2] - b[0], 0, 0, b[3] - b[1], b[0], b[1]]);
    }
    if (g.p.gradientTransform) m = mul(m, parseTransform(g.p.gradientTransform));
    const len = (k, rel, or) => num(g.p[k] ?? or, rel);
    if (g.t === 'linearGradient') return this.gradient(st, stops, alpha, m, [len('x1', q.w, 0), len('y1', q.h, 0), len('x2', q.w, '100%'), len('y2', q.h, 0)], {spread: g.p.spreadMethod});
    const cx = len('cx', q.w, '50%'), cy = len('cy', q.h, '50%'), r = len('r', Math.sqrt((q.w * q.w + q.h * q.h) / 2), '50%');
    return this.gradient(st, stops, alpha, mul(m, [r, 0, 0, r, cx, cy]), null, {fx: (len('fx', q.w, cx) - cx) / r, fy: (len('fy', q.h, cy) - cy) / r, spread: g.p.spreadMethod});
  }

  /** A gradient along [x1 y1 x2 y2], or in the unit circle of the matrix: from its focus outwards, or round its centre
   *  from `turn` (0..1, 0 is up). */
  gradient(st, stops, alpha, m, line, {fx = 0, fy = 0, spread, turn, css = false} = {}) {
    const e = lutFor(stops, css), {pass} = st, i = inv(mul([1, 0, 0, 1, -pass.ox, -pass.oy], m)), rec = [1, 0, 0, 0, alpha];
    if (line) {
      const [x1, y1, x2, y2] = line, dx = x2 - x1, dy = y2 - y1, d = dx * dx + dy * dy;
      if (!d) {
        const s = stops[stops.length - 1], a = s[4] * alpha;
        return {index: pass.paint([0, s[1] * a, s[2] * a, s[3] * a, a]), opaque: a >= 1};
      }
      rec.push((i[0] * dx + i[1] * dy) / d, (i[2] * dx + i[3] * dy) / d, ((i[4] - x1) * dx + (i[5] - y1) * dy) / d, 0, 0, 0, 0, 0);
    } else {
      const f = Math.hypot(fx, fy);
      if (f > 0.999) [fx, fy] = [(fx / f) * 0.999, (fy / f) * 0.999];
      rec[0] = turn === undefined ? 2 : 4;
      rec.push(i[0], i[2], i[4], i[1], i[3], i[5], turn ?? fx, fy);
    }
    rec.push(this.lut(e), {repeat: 1, reflect: 2}[spread] || 0);
    return {index: pass.paint(rec), opaque: e.opaque && alpha >= 1};
  }

  image(pass, off, w, h, m, alpha, repeat) {
    const index = pass.paint([3, 0, 0, 0, alpha, m[0], m[2], m[4], m[1], m[3], m[5]]);
    [repeat ? 1 : 0, off, w, h].forEach((v, i) => pass.setInt(index, 11 + i, v));
    return index;
  }

  pattern(g, st, alpha, ops) {
    const p = g.p, user = p.patternUnits === 'userSpaceOnUse', b = opsBox(ops), bw = b[2] - b[0], bh = b[3] - b[1];
    const x = user ? num(p.x) : b[0] + num(p.x) * bw, y = user ? num(p.y) : b[1] + num(p.y) * bh;
    const w = user ? num(p.width) : num(p.width) * bw, h = user ? num(p.height) : num(p.height) * bh;
    if (!(w > 0 && h > 0)) return null;
    const m = p.patternTransform ? mul(st.m, parseTransform(p.patternTransform)) : st.m, k = scaleOf(m);
    const W = Math.min(2048, Math.max(1, Math.round(w * k))), H = Math.min(2048, Math.max(1, Math.round(h * k)));
    const sub = new Pass(W, H, 0, 0, this.segs), off = this.alloc(W, H), fit = [W / w, 0, 0, H / h, (-x * W) / w, (-y * H) / h];
    for (const c of g.c) this.node(c, {...st, pass: sub, m: fit, s: {}, svg: true, alpha: 1});
    this.close(sub, off);
    const back = mul(fit, inv(mul([1, 0, 0, 1, -st.pass.ox, -st.pass.oy], m)));
    return {index: this.image(st.pass, off, W, H, back, alpha, true), opaque: false};
  }

  rect(st, x, y, w, h, color, alpha = 1, radius = 0) {
    this.shape(rectPath(x, y, w, h, radius), {...st, alpha, s: {fill: color}});
  }

  clipRect(pass, m, b) {
    const q = mapBox(m, [b.x, b.y, b.x + b.w, b.y + b.h]), sharp = !(m[1] || m[2]);
    if (sharp && q[0] <= pass.ox && q[1] <= pass.oy && q[2] >= pass.ox + pass.w && q[3] >= pass.oy + pass.h) return;
    pass.clip = pass.addClip(pass.cover(flatten(rectPath(b.x, b.y, b.w, b.h, ...(b.r || [0])), m, this.a.clear(), TOL)));
  }

  clip(value, n, st) {
    const id = refOf(value), {pass} = st;
    if (!id) {
      const f = String(value).match(/^(inset|circle|polygon|path)\((.*)\)$/);
      if (!f) return this.warn(`clip-path ${value} is not supported`);
      const b = st.box, v = split(f[2], f[1] === 'polygon' ? ',' : ' ');
      let ops;
      if (f[1] === 'inset') {
        const q = v.slice(0, v.indexOf('round') < 0 ? 4 : v.indexOf('round')), [t, r = t, o = t, l = r] = q;
        ops = rectPath(b.x + num(l, b.w), b.y + num(t, b.h), b.w - num(l, b.w) - num(r, b.w), b.h - num(t, b.h) - num(o, b.h), num(v[v.indexOf('round') + 1] * (v.includes('round') ? 1 : 0)));
      } else if (f[1] === 'circle') ops = ellipsePath(b.x + num(v[2] ?? '50%', b.w), b.y + num(v[3] ?? '50%', b.h), num(v[0], Math.min(b.w, b.h)), num(v[0], Math.min(b.w, b.h)));
      else if (f[1] === 'polygon') ops = pointsPath(v.map((q) => q.split(/\s+/)).flatMap(([x, y]) => [[b.x + num(x, b.w), b.y + num(y, b.h)]]), true);
      else ops = parsePath(f[2].replace(/['"]/g, ''));
      pass.clip = pass.addClip(pass.cover(flatten(ops, st.m, this.a.clear(), TOL)));
      return;
    }
    const c = this.find(id);
    if (!c) return this.warn(`No clip #${id}`);
    this.read(c);
    let m = st.m;
    if (c.p.clipPathUnits === 'objectBoundingBox') {
      const b = this.bounds(n, ID, st.s, true) || [0, 0, 1, 1];
      m = mul(m, [b[2] - b[0], 0, 0, b[3] - b[1], b[0], b[1]]);
    }
    if (c.p.transform) m = mul(m, parseTransform(c.p.transform));
    if (get(c.p, 'clipPath')) this.clip(get(c.p, 'clipPath'), n, st);
    const p = new Poly(256);
    let evenodd = false;
    const add = (list, m, s) => {
      for (let e of list) {
        if (typeof e === 'string') continue;
        const q = this.style(e.p, s), own = get(e.p, 'transform') ? mul(m, parseTransform(get(e.p, 'transform'))) : m;
        if (e.t === 'use') {
          e = this.find(String(e.p.href || e.p.xlinkHref || '').slice(1));
          if (e) add([e], own, q);
        } else if (e.t === 'g') add(e.c, own, q);
        else if (e.t === 'text') flatten(this.line(e, {...st, s: q}).ops, own, p, TOL);
        else if (SHAPES.has(e.t)) {
          if (q.clipRule === 'evenodd') evenodd = true;
          const from = p.n, k = p.ends.length;
          flatten(this.ops(e, {...st, s: q}), own, p, TOL);
          this.orient(p, from, k, list.length > 1);
        }
        if (e && get(e.p, 'clipPath')) this.warn('a clip on a shape inside a clipPath is ignored');
      }
    };
    add(c.c, m, this.style(c.p, {}));
    pass.clip = pass.addClip(p.n ? pass.cover(p, evenodd) : null);
  }

  /** Several shapes in one clip are a union: give their outer contours one direction. */
  orient(p, from, k, many) {
    if (!many || p.ends.length !== k + 1) return;
    let area = 0;
    for (let i = from, j = p.n - 1; i < p.n; j = i++) area += p.x[j] * p.y[i] - p.x[i] * p.y[j];
    if (area >= 0) return;
    p.x.subarray(from, p.n).reverse();
    p.y.subarray(from, p.n).reverse();
  }

  mask(id, n, st) {
    const k = this.find(id), {pass} = st;
    if (!k) return this.warn(`No mask #${id}`);
    this.read(k);
    pass.begin();
    const before = pass.clip, p = k.p;
    let m = st.m;
    if (p.maskUnits === 'userSpaceOnUse' && p.width !== undefined) this.clipRect(pass, m, {x: num(p.x, st.box.w), y: num(p.y, st.box.h), w: num(p.width, st.box.w), h: num(p.height, st.box.h)});
    if (p.maskContentUnits === 'objectBoundingBox') {
      const b = this.bounds(n, ID, st.s, true) || [0, 0, 1, 1];
      m = mul(m, [b[2] - b[0], 0, 0, b[3] - b[1], b[0], b[1]]);
    }
    for (const c of k.c) this.node(c, {...st, m, s: this.style(p, {}), alpha: 1, svg: true});
    pass.clip = before;
    pass.endMask(get(p, 'maskType') === 'alpha');
  }

  /** Bounding box of an element under m; strokes included unless `bare`. */
  bounds(n, m, s, bare = false) {
    const out = [Infinity, Infinity, -Infinity, -Infinity], p = this.e;
    const add = (e, m, s, top) => {
      if (typeof e === 'string' || HIDDEN.has(e.t) || get(e.p, 'display') === 'none' || num(get(e.p, 'opacity'), 1, 1) <= 0) return;
      const t = !top && get(e.p, 'transform'), q = t ? mul(m, parseTransform(t)) : m, r = top ? s : this.style(e.p, s);
      if (SHAPES.has(e.t)) {
        const ops = e.t === 'text' ? this.line(e, {s: r, box: {w: this.width, h: this.height}}).ops : this.ops(e, {box: {w: this.width, h: this.height}});
        flatten(ops, q, p.clear(), 0.5);
        const b = polyBox(p), w = !bare && r.stroke && r.stroke !== 'none' ? (num(r.strokeWidth, 1, 1) / 2) * scaleOf(q) * (r.strokeLinejoin === 'round' ? 1 : 1.5) : 0;
        if (b[2] >= b[0]) {
          grow(out, b[0] - w, b[1] - w);
          grow(out, b[2] + w, b[3] + w);
        }
      } else if (e.t === 'use') {
        const u = this.find(String(e.p.href || e.p.xlinkHref || '').slice(1));
        if (u) add(u, mul(q, [1, 0, 0, 1, num(e.p.x), num(e.p.y)]), r);
      } else if (BOXES.has(e.t) || e.t === 'svg' || e.t === 'img' || e.t === 'image') {
        grow(out, -1e5, -1e5);
        grow(out, 1e5, 1e5);
      } else for (const c of e.c) add(c, q, r);
    };
    add(n, m, s, true);
    return out[2] >= out[0] ? out : null;
  }

  /** Draws content into an off-screen picture, runs `work` on it and composites the result; `back` turns it into place. */
  offscreen(st, region, q, alpha, draw, work, back) {
    const {pass} = st, x0 = Math.floor(region[0] * q), y0 = Math.floor(region[1] * q);
    const w = Math.ceil(region[2] * q) - x0, h = Math.ceil(region[3] * q) - y0;
    if (!(w > 0 && h > 0)) return;
    const outer = this.log;
    this.log = [];
    const sub = new Pass(w, h, x0, y0, this.segs), off = this.alloc(w, h);
    draw({...st, pass: sub, m: mul([q, 0, 0, q, 0, 0], st.m), alpha: 1});
    this.close(sub, off);
    for (const o of this.log.slice()) if (o !== off) this.give(o);
    const out = work({off, linear: false}, w, h, x0, y0);
    for (const o of this.log.slice()) if (o !== out.off) this.give(o);
    outer.push(...this.log);
    this.log = outer;
    const to = [q, 0, 0, q, -x0, -y0], index = this.image(pass, out.off, w, h, mul(back ? mul(to, inv(back)) : to, [1, 0, 0, 1, pass.ox, pass.oy]), alpha);
    const p = this.a.clear(), e = 1 / q, [a, b, c, d, u, v] = back || ID;
    for (const [x, y] of [[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]]) p.add((a * x + c * y) * e + u, (b * x + d * y) * e + v);
    p.end(true);
    pass.fill(pass.cover(p), index, false);
  }

  space(t, linear, w, h) {
    if (t.linear === linear || t.any) return t;
    const off = this.alloc(w, h);
    this.steps.push(['convert', w, h, t.off, off, linear ? 1 : 0]);
    return {off, linear};
  }

  blur(t, sx, sy, w, h) {
    if (sx < 0.05 && sy < 0.05) return t;
    // each direction on its own: a blur along one of them leaves the other one sharp
    const less = (s) => {
      let k = 1;
      while (s / k > 5 && k < 32) k *= 2;
      return k;
    };
    const kx = less(sx), ky = less(sy), k = Math.max(kx, ky);
    let {off} = t, W = w, H = h;
    if (k > 1) {
      W = Math.ceil(w / kx);
      H = Math.ceil(h / ky);
      off = this.alloc(W, H);
      this.steps.push(['shrink', W, H, t.off, off, w, h, kx, ky]);
    }
    for (const [s, v, k] of [[sx, 0, kx], [sy, 1, ky]]) {
      // shrinking and growing add a little blur of their own
      const e = Math.sqrt(Math.max(0, (s / k) ** 2 - (k > 1 ? 0.25 : 0)));
      if (e < 0.05) continue;
      const to = this.alloc(W, H);
      this.steps.push(['blur', W, H, off, to, e, v]);
      off = to;
    }
    if (k > 1) {
      const to = this.alloc(w, h);
      this.steps.push(['grow', w, h, off, to, W, H, kx, ky]);
      off = to;
    }
    return {off, linear: t.linear};
  }

  matrix(t, m, w, h) {
    const off = this.alloc(w, h);
    this.steps.push(['color_matrix', w, h, t.off, off, this.data(Float32Array.from(m))]);
    return {off, linear: t.linear};
  }
  composite(a, b, op, w, h, k = [0, 0, 0, 0]) {
    const off = this.alloc(w, h);
    this.steps.push(['composite', w, h, a.off, b.off, off, op, ...k]);
    return {off, linear: a.linear};
  }
  shift(t, dx, dy, w, h) {
    const off = this.alloc(w, h);
    this.steps.push(['offset', w, h, t.off, off, dx, dy]);
    return {off, linear: t.linear};
  }
  shadow(t, dx, dy, sx, sy, color, w, h, alpha = 1) {
    const c = parseColor(color) || [0, 0, 0, 1];
    const m = this.matrix(t, [0, 0, 0, 0, c[0], 0, 0, 0, 0, c[1], 0, 0, 0, 0, c[2], 0, 0, 0, c[3] * alpha, 0], w, h);
    const soft = this.shift(this.blur(m, sx, sy, w, h), dx, dy, w, h);
    return this.composite(t, soft, 0, w, h);
  }

  filtered(n, st, value, alpha) {
    const id = refOf(value), draw = (s) => this.content(n, s), [a, b_, c_, d] = st.m, kx = Math.hypot(a, b_), ky = Math.hypot(c_, d);
    let view = this.view(st.pass), back = null;
    /** What depends on a direction works on an upright picture that is turned afterwards, as in a browser. */
    const upright = () => {
      back = mul(st.m, [1 / kx, 0, 0, 1 / ky, 0, 0]);
      st = {...st, m: [kx, 0, 0, ky, 0, 0]};
      view = mapBox(inv(back), view);
    };
    const turned = Math.abs(b_) > 1e-9 || Math.abs(c_) > 1e-9, skewed = turned && (Math.abs(kx - ky) > 1e-4 * kx || Math.abs(a * c_ + b_ * d) > 1e-4 * kx * ky);
    if (!id) {
      const list = [...value.matchAll(/([a-z-]+)\(((?:[^()]|\([^()]*\))*)\)/g)].map((q) => ({f: q[1], v: q[2].trim()}));
      let pad = 0;
      const parts = list.map(({f, v}) => {
        if (f === 'drop-shadow') {
          const a = split(v, ' '), c = a.findIndex((q) => !/^[-+.\d]/.test(q)), col = c < 0 ? '#000' : a[c], l = a.filter((_, i) => i !== c).map((q) => num(q));
          pad += Math.max(Math.abs(l[0]), Math.abs(l[1])) + 3 * (l[2] || 0);
          return {f, l, col};
        }
        const x = f === 'hue-rotate' ? parseFloat(v) : num(v, 1, f === 'blur' ? 0 : 1);
        if (f === 'blur') pad += 3 * x;
        return {f, x};
      });
      if (skewed || (turned && parts.some((q) => q.f === 'drop-shadow'))) upright();
      const b = this.content_box(n, st, view, pad * Math.max(kx, ky));
      if (!b) return;
      const only = parts.every((q) => q.f === 'blur' || q.f === 'opacity'), q = only ? this.reduce(Math.min(...parts.filter((e) => e.f === 'blur').map((e) => e.x * Math.min(kx, ky)), Infinity)) : 1;
      this.offscreen(st, b, q, alpha, draw, (t, w, h) => {
        for (const {f, x, l, col} of parts) {
          const from = t;
          t = this.step(() => {
          if (f === 'blur') t = this.blur(t, x * kx * q, x * ky * q, w, h);
          else if (f === 'drop-shadow') t = this.shadow(t, l[0] * st.m[0], l[1] * st.m[3], (l[2] || 0) * kx, (l[2] || 0) * ky, col, w, h);
          else if ((f === 'sepia' || f === 'grayscale' || f === 'hue-rotate' || f === 'invert') ? x === 0 : x === 1) return t;
          else if (f === 'brightness') t = this.matrix(t, scaleMatrix(x), w, h);
          else if (f === 'contrast') t = this.matrix(t, scaleMatrix(x, 0.5 - x / 2), w, h);
          else if (f === 'saturate') t = this.matrix(t, saturateMatrix(x), w, h);
          else if (f === 'grayscale') t = this.matrix(t, saturateMatrix(1 - Math.min(1, x)), w, h);
          else if (f === 'sepia') t = this.matrix(t, mixTo(SEPIA, Math.min(1, x)), w, h);
          else if (f === 'hue-rotate') t = this.matrix(t, hueMatrix(x), w, h);
          else if (f === 'invert') t = this.matrix(t, scaleMatrix(1 - 2 * x, x), w, h);
          else if (f === 'opacity') t = this.matrix(t, [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, x, 0], w, h);
          else this.warn(`filter ${f}() is not supported`);
            return t;
          });
          if (t.off !== from.off) this.give(from.off);
        }
        return t;
      }, back);
      return;
    }
    const f = this.find(id);
    if (!f) {
      this.warn(`No filter #${id}`);
      return draw(st);
    }
    const p = f.p, user = p.filterUnits === 'userSpaceOnUse';
    const b = this.bounds(n, ID, st.s, true);
    if (!b) return;
    const bw = b[2] - b[0], bh = b[3] - b[1], X = (v, d) => (user ? num(v ?? d, st.box.w) : b[0] + num(v ?? d) * bw), Y = (v, d) => (user ? num(v ?? d, st.box.h) : b[1] + num(v ?? d) * bh);
    const x = X(p.x, '-10%'), y = Y(p.y, '-10%'), w = user ? num(p.width ?? '120%', st.box.w) : num(p.width ?? '120%') * bw, h = user ? num(p.height ?? '120%', st.box.h) : num(p.height ?? '120%') * bh;
    const steps = this.read(f).c.filter((e) => typeof e !== 'string').map((e) => this.read(e)), k = Math.max(kx, ky);
    const oneWay = (e) => e.t === 'feDisplacementMap' || e.t === 'feMorphology' || e.t === 'feDropShadow' || /Lighting$/.test(e.t) || (e.t === 'feGaussianBlur' && new Set(String(e.p.stdDeviation ?? 0).trim().split(/[\s,]+/).map(Number)).size > 1);
    if (skewed || (turned && steps.some(oneWay))) upright();
    const device = mapBox(st.m, [x, y, x + w, y + h]);
    let pad = 0, own = false;
    const sig = [];
    for (const e of steps) {
      if (e.t === 'feGaussianBlur') {
        const s = String(e.p.stdDeviation ?? 0).split(/[\s,]+/).map(Number);
        sig.push(Math.min(s[0] * kx, (s[1] ?? s[0]) * ky));
        pad += 3 * Math.max(s[0], s[1] ?? 0) * k;
      } else if (e.t === 'feOffset') pad += Math.max(Math.abs(num(e.p.dx)), Math.abs(num(e.p.dy))) * k;
      else if (e.t === 'feDropShadow') pad += (Math.max(Math.abs(num(e.p.dx, 1, 2)), Math.abs(num(e.p.dy, 1, 2))) + 3 * num(e.p.stdDeviation, 1, 2)) * k;
      else if (e.t === 'feDisplacementMap') pad += Math.abs(num(e.p.scale)) * k * 0.5;
      else if (e.t === 'feMorphology') pad += Math.max(...String(e.p.radius ?? 0).split(/[\s,]+/).map(Number)) * k + 1;
      else if (e.t === 'feTurbulence' || e.t === 'feFlood') own = true;
    }
    let r = [Math.max(device[0], view[0] - pad), Math.max(device[1], view[1] - pad), Math.min(device[2], view[2] + pad), Math.min(device[3], view[3] + pad)];
    const c = this.bounds(n, st.m, st.s);
    if (!own) {
      if (!c) return;
      r = [Math.max(r[0], c[0] - pad - 1), Math.max(r[1], c[1] - pad - 1), Math.min(r[2], c[2] + pad + 1), Math.min(r[3], c[3] + pad + 1)];
    }
    if (!(r[2] > r[0] && r[3] > r[1]) || r[0] > view[2] || r[1] > view[3] || r[2] < view[0] || r[3] < view[1]) return;
    const {pass} = st, before = pass.clip, turn = st.m[1] || st.m[2];
    // The region ends what each step makes, on whole pixels, not what a step may read: a drawing that goes on outside it
    // still blurs into it.
    const edge = [Math.floor(device[0]), Math.floor(device[1]), Math.ceil(device[2]), Math.ceil(device[3])];
    let cut = null;
    if (c && pad) {
      const s = [Math.max(c[0], edge[0] - pad, view[0] - pad), Math.max(c[1], edge[1] - pad, view[1] - pad), Math.min(c[2], edge[2] + pad, view[2] + pad), Math.min(c[3], edge[3] + pad, view[3] + pad)];
      if (s[0] < edge[0] || s[1] < edge[1] || s[2] > edge[2] || s[3] > edge[3]) {
        cut = edge;
        r = [Math.min(r[0], s[0]), Math.min(r[1], s[1]), Math.max(r[2], s[2]), Math.max(r[3], s[3])];
      }
    }
    // a turned region ends along its own edges, not at the upright box around it
    if (turn) pass.clip = pass.addClip(pass.cover(flatten(rectPath(x, y, w, h), st.m, this.a.clear(), TOL)));
    else if (cut) pass.clip = pass.addClip(pass.cover(flatten(rectPath(edge[0], edge[1], edge[2] - edge[0], edge[3] - edge[1]), back || ID, this.a.clear(), TOL)));
    const soft = steps.filter((e) => e.t === 'feGaussianBlur').length;
    const pure = steps.length && steps[0].t === 'feGaussianBlur' && steps.every((e) => e.t === 'feGaussianBlur' || e.t === 'feColorMatrix') && !(cut && soft > 1), q = pure ? this.reduce(sig[0]) : 1;
    this.offscreen(st, r, q, alpha, draw, (t, W, H, ox, oy) => this.graph(steps, t, W, H, kx * q, ky * q, st, q, ox, oy, p, cut), back);
    pass.clip = before;
  }

  /** Blurred pictures are drawn at the lowest resolution that still carries them. */
  reduce(sigma) {
    let q = 1;
    while (sigma * q > 6 && q > 1 / 32) q /= 2;
    return sigma === Infinity ? 1 : q;
  }
  view(pass) {
    return [pass.ox, pass.oy, pass.ox + pass.w, pass.oy + pass.h];
  }
  content_box(n, st, view, pad) {
    const b = this.bounds(n, st.m, st.s);
    if (!b) return null;
    const r = [Math.max(view[0] - pad, b[0] - pad - 1), Math.max(view[1] - pad, b[1] - pad - 1), Math.min(view[2] + pad, b[2] + pad + 1), Math.min(view[3] + pad, b[3] + pad + 1)];
    return r[2] > r[0] && r[3] > r[1] ? r : null;
  }

  graph(steps, source, w, h, kx, ky, st, q, ox, oy, fp, cut) {
    // the last step that looks at each picture: 0 the source, i + 1 what step i makes
    const need = [], from = new Map([['SourceGraphic', 0], ['SourceAlpha', 0]]);
    let now = 0;
    steps.forEach((e, i) => {
      const seen = NONE.has(e.t) ? [] : TWO.has(e.t) ? [e.p.in, e.p.in2] : e.t === 'feMerge' ? [undefined, ...e.c.map((c) => c.p && c.p.in)] : [e.p.in, undefined];
      for (const v of seen) need[v ? from.get(v) ?? now : now] = i;
      now = i + 1;
      if (e.p.result) from.set(e.p.result, now);
    });
    need[now] = steps.length;
    const until = new Map([[source.off, need[0] ?? -1]]), named = new Map();
    let last = source;
    const input = (v) => {
      if (!v) return last;
      if (v === 'SourceGraphic') return source;
      if (v === 'SourceAlpha') return this.matrix(source, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0], w, h);
      if (!named.has(v)) this.warn(`filter input ${v} is not known`);
      return named.get(v) || last;
    };
    steps.forEach((e, i) => {
      const outer = this.log;
      this.log = [];
      const p = e.p, linear = (get(p, 'colorInterpolationFilters') ?? get(fp, 'colorInterpolationFilters') ?? 'linearRGB') !== 'sRGB';
      const one = (v = p.in) => this.space(input(v), linear, w, h);
      const make = (...step) => {
        const off = this.alloc(w, h);
        this.steps.push([step[0], w, h, ...step.slice(1).map((v) => (v === 'OUT' ? off : v))]);
        return {off, linear};
      };
      let out;
      switch (e.t) {
        case 'feGaussianBlur': {
          const s = String(p.stdDeviation ?? 0).split(/[\s,]+/).map(Number);
          out = this.blur(one(), s[0] * kx, (s[1] ?? s[0]) * ky, w, h);
          break;
        }
        case 'feColorMatrix': {
          const v = p.values === undefined ? null : String(p.values).trim().split(/[\s,]+/).map(Number);
          const m = !p.type || p.type === 'matrix' ? v : p.type === 'saturate' ? saturateMatrix(v ? v[0] : 1) : p.type === 'hueRotate' ? hueMatrix(v ? v[0] : 0) : [...new Array(15).fill(0), 0.2125, 0.7154, 0.0721, 0, 0];
          out = m && m.length >= 20 ? this.matrix(one(), m, w, h) : one();
          break;
        }
        case 'feComponentTransfer': {
          const table = new Float32Array(1024), fn = (c) => e.c.filter((q) => q.t === `feFunc${c}`).pop();
          ['R', 'G', 'B', 'A'].forEach((c, i) => {
            const u = fn(c), type = u && u.p.type, v = u && u.p.tableValues !== undefined ? String(u.p.tableValues).trim().split(/[\s,]+/).map(Math.fround) : [];
            // a browser keeps these tables in whole steps of 1/255, always cut downwards: in a dark picture that shows
            RAMP.forEach((x, j) => {
              let y = j;
              if (type === 'linear') y = Math.fround(num(u.p.slope, 1, 1)) * j + 255 * Math.fround(num(u.p.intercept));
              else if (type === 'gamma') y = 255 * (Math.fround(num(u.p.amplitude, 1, 1)) * x ** Math.fround(num(u.p.exponent, 1, 1)) + Math.fround(num(u.p.offset)));
              else if (type === 'table' && v.length) {
                const g = Math.floor(x * (v.length - 1));
                y = 255 * (v[g] + (x * (v.length - 1) - g) * (v[Math.min(g + 1, v.length - 1)] - v[g]));
              } else if (type === 'discrete' && v.length) y = 255 * v[Math.min(v.length - 1, Math.floor((j * v.length) / 255))];
              table[4 * j + i] = Math.trunc(Math.min(255, Math.max(0, y))) / 255;
            });
          });
          out = make('transfer', one().off, 'OUT', this.data(table));
          break;
        }
        case 'feComposite': {
          const op = {over: 0, in: 1, out: 2, atop: 3, xor: 4, arithmetic: 5}[p.operator || 'over'] ?? 0;
          out = this.composite(one(), this.space(input(p.in2), linear, w, h), op, w, h, [num(p.k1), num(p.k2), num(p.k3), num(p.k4)]);
          break;
        }
        case 'feBlend': out = this.composite(one(), this.space(input(p.in2), linear, w, h), 16 + (BLEND[p.mode] || 0), w, h); break;
        case 'feMerge': {
          out = null;
          for (const c of e.c) if (c.t === 'feMergeNode') out = out ? this.composite(one(c.p.in), out, 0, w, h) : one(c.p.in);
          out = out || last;
          break;
        }
        case 'feOffset': {
          const [a, b, c, d] = st.m;
          out = this.shift(one(), (a * num(p.dx) + c * num(p.dy)) * q, (b * num(p.dx) + d * num(p.dy)) * q, w, h);
          break;
        }
        case 'feDropShadow': out = this.shadow(one(), num(p.dx, 1, 2) * st.m[0] * q, num(p.dy, 1, 2) * st.m[3] * q, num(p.stdDeviation, 1, 2) * kx, num(p.stdDeviation, 1, 2) * ky, get(p, 'floodColor') || '#000', w, h, part(get(p, 'floodOpacity'))); break;
        case 'feFlood': {
          const c = parseColor(get(p, 'floodColor') || '#000') || [0, 0, 0, 1], a = c[3] * part(get(p, 'floodOpacity'));
          out = make('flood', 'OUT', c[0] * a, c[1] * a, c[2] * a, a);
          out.linear = false;
          break;
        }
        case 'feDisplacementMap': {
          const src = one(), ch = {R: 0, G: 1, B: 2, A: 3};
          out = make('displace', src.off, this.space(input(p.in2), linear, w, h).off, 'OUT', num(p.scale) * st.m[0] * q, num(p.scale) * st.m[3] * q, ch[p.xChannelSelector] ?? 3, ch[p.yChannelSelector] ?? 3);
          break;
        }
        case 'feMorphology': {
          const s = String(p.radius ?? 0).split(/[\s,]+/).map(Number), rx = Math.round(s[0] * kx), ry = Math.round((s[1] ?? s[0]) * ky), swell = p.operator === 'dilate' ? 1 : 0;
          out = one();
          if (rx > 0) out = make('morph', out.off, 'OUT', rx, 0, swell);
          if (ry > 0) out = make('morph', out.off, 'OUT', ry, 1, swell);
          break;
        }
        case 'feTurbulence': {
          const v = String(p.baseFrequency ?? 0).trim().split(/[\s,]+/).map(Number), i = inv(mul([1, 0, 0, 1, -ox, -oy], mul([q, 0, 0, q, 0, 0], st.m)));
          out = make('turbulence', 'OUT', this.data(lattice(num(p.seed))), this.data(Float32Array.from(i)), v[0], v[1] ?? v[0], num(p.numOctaves, 1, 1), p.type === 'fractalNoise' ? 1 : 0,
            steps.slice(i + 1).some((e) => /Lighting$/.test(e.t)) ? 1 : 0);
          break;
        }
        case 'feDiffuseLighting':
        case 'feSpecularLighting': {
          const l = e.c.find((c) => c.t === 'feDistantLight'), c = parseColor(get(p, 'lightingColor') || '#fff') || [1, 1, 1, 1], g = (v) => (linear ? (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) : v);
          if (!l) this.warn(`${e.t}: only a distant light is supported`);
          // the light turns over with a mirrored drawing
          const a = (num(l && l.p.azimuth) * Math.PI) / 180, u = (num(l && l.p.elevation) * Math.PI) / 180, sp = e.t === 'feSpecularLighting';
          out = make('lighting', one().off, 'OUT', num(p.surfaceScale, 1, 1) * q * scaleOf(st.m), num(sp ? p.specularConstant : p.diffuseConstant, 1, 1), num(p.specularExponent, 1, 1),
            Math.sign(st.m[0]) * Math.cos(a) * Math.cos(u), Math.sign(st.m[3]) * Math.sin(a) * Math.cos(u), Math.sin(u), g(c[0]), g(c[1]), g(c[2]), sp ? 1 : 0,
            steps.slice(0, i).some((e) => e.t === 'feTurbulence') ? 1 : 0);
          break;
        }
        default:
          this.warn(`${e.t} is not supported`);
          out = last;
      }
      // the end of the region matters to a later step that looks further than its own pixel
      if (cut && steps.slice(i + 1).some((e) => FAR.has(e.t))) {
        const to = this.alloc(w, h);
        this.steps.push(['crop', w, h, out.off, to, cut[0] - ox, cut[1] - oy, cut[2] - ox, cut[3] - oy]);
        out = {off: to, linear: out.linear};
      }
      if (p.result) named.set(p.result, out);
      last = out;
      until.set(out.off, Math.max(until.get(out.off) ?? -1, need[i + 1] ?? -1));
      for (const o of this.log.slice()) if (!until.has(o)) this.give(o);
      outer.push(...this.log);
      this.log = outer;
      for (const [o, end] of until) if (end <= i) {
        until.delete(o);
        this.give(o);
      }
    });
    return this.space(last, false, w, h);
  }

  /** The letters of a <text> in pieces of one look. A piece with an x or y of its own starts a new chunk: `text-anchor`
   *  moves a chunk as a whole, and its pieces stand in the order of the bidirectional algorithm. */
  line(n, st) {
    const box = st.box || {w: this.width, h: this.height}, rtl = st.s.direction === 'rtl', list = [], ops = [], parts = [];
    const size = (s) => num(s.fontSize, 16, 16);
    let go = {x: num(n.p.x, box.w), y: num(n.p.y, box.h), dx: em(n.p.dx, size(st.s)), dy: em(n.p.dy, size(st.s))};
    const read = (e, s) => {
      for (const c of e.c) {
        const last = list[list.length - 1];
        if (typeof c !== 'string') {
          if (c.t !== 'tspan') {
            this.warn(`<${c.t}> in a text is not drawn`);
            continue;
          }
          const q = this.style(c.p, s);
          if (c.p.x !== undefined) go.x = num(c.p.x, box.w);
          if (c.p.y !== undefined) go.y = num(c.p.y, box.h);
          go.dx += em(c.p.dx, size(q));
          go.dy += em(c.p.dy, size(q));
          read(c, q);
          continue;
        }
        const t = c.replace(/\s+/g, ' ').slice(/^\s/.test(c) && (!last || last.w.endsWith(' ')) ? 1 : 0);
        if (!t) continue;
        if (last && last.s === s && go.x === undefined && go.y === undefined && !go.dx && !go.dy) last.w += t;
        else list.push({w: t, p: {}, s, ...go});
        go = {dx: 0, dy: 0};
      }
    };
    read(n, st.s);
    if (list.length) list[list.length - 1].w = list[list.length - 1].w.trimEnd();
    let at = 0, base = 0;
    for (let i = 0, j; i < list.length; i = j) {
      for (j = i + 1; j < list.length && list[j].x === undefined && list[j].y === undefined; ) j++;
      const chunk = list.slice(i, j), seen = inOrder([...chunk], rtl), anchor = chunk[0].s.textAnchor || 'start';
      let left = 0, on = 0;
      for (const q of seen) {
        q.L = layout(q.w, {family: q.s.fontFamily, weight: q.s.fontWeight, size: size(q.s), rtl: rtl || q.level % 2 === 1, spacing: em(q.s.letterSpacing, size(q.s)), scale: st.m ? scaleOf(st.m) : 1});
        this.missing(q.L);
        q.left = left;
        left += q.L.width;
      }
      for (const q of chunk) q.left += on += q.dx;
      const a = Math.min(...chunk.map((q) => q.left)), b = Math.max(...chunk.map((q) => q.left + q.L.width));
      const move = (chunk[0].x ?? at) + chunk[0].dx - (anchor === 'middle' ? (a + b) / 2 : (anchor === 'end') !== rtl ? b : a);
      for (const q of chunk) {
        base = (q.y ?? base) + q.dy;
        const own = [], from = q.L.ops;
        for (let k = 0; k < from.length; ) {
          const op = from[k++];
          own.push(op);
          for (let c = op === 2 ? 3 : op === 3 ? 0 : 1; c > 0; c--) own.push(q.left + move + from[k++], base + from[k++]);
        }
        parts.push({ops: own, s: q.s, base, marks: q.L.marks});
        for (const v of own) ops.push(v);
      }
      at = (rtl ? a : b) + move;
    }
    return {ops, parts};
  }

  text(n, st) {
    const {ops, parts} = this.line(n, st), whole = parts.length > 1 ? opsBox(ops) : undefined, seated = this.upright(st.m);
    for (const p of parts) {
      const ink = inked(num(p.s.fontSize, 16, 16) * scaleOf(st.m)), {m, ops} = seated && ink ? this.seat(st.m, p.base, p.ops, p.marks, seated) : {m: st.m, ops: p.ops};
      this.shape(ops, {...st, m, s: p.s, whole, ink});
    }
  }
  /** Letters at their own size stand on whole pixels, as in a browser, and their lower edge is sharp; so does every dot
   *  that is a letter of its own (`marks`). Those in a picture that a camera makes larger or smaller slide along with it
   *  (a browser lets them jump from pixel to pixel); within half a percent of their own size they come to rest (0..1). */
  upright(m) {
    return m[1] || m[2] ? 0 : Math.max(0, 1 - 200 * Math.max(Math.abs(m[0] / this.scale - 1), Math.abs(m[3] / this.scale - 1)));
  }
  seat(m, base, ops, marks, rest) {
    const y = m[3] * base + m[5], on = Math.round(y), out = marks.length ? ops.slice() : ops;
    for (const [from, end, dy] of marks) {
      const move = ((Math.round(y + m[3] * dy) - on) / m[3] - dy) * rest;
      for (let k = from; k < end; ) for (let op = out[k++], c = op === 2 ? 3 : op === 3 ? 0 : 1; c > 0; c--, k += 2) out[k + 1] += move;
    }
    return {m: [m[0], m[1], m[2], m[3], m[4], m[5] + (on - y) * rest], ops: out};
  }

  /** A PNG or JPEG file inside a box. */
  picture(src, b, mode, st) {
    // the project's own files first, then the pictures that came with the imported drawings
    const name = String(src || '').replace(/^public:/, '').replace(/^file:\/\/\//, ''), file = path.resolve(this.publicDir, name), size = imageSize(file);
    if (!size) return this.warn(`No PNG or JPEG at ${src}`);
    const [w, h] = size;
    if (Number.isNaN(b.w)) b.w = Number.isNaN(b.h) ? w : (b.h * w) / h;
    if (Number.isNaN(b.h)) b.h = (b.w * h) / w;
    let sx = b.w / w, sy = b.h / h;
    if (mode !== 'none') sx = sy = mode.includes('slice') ? Math.max(sx, sy) : Math.min(sx, sy);
    const m = mul(st.m, [sx, 0, 0, sy, b.x + (b.w - w * sx) / 2, b.y + (b.h - h * sy) / 2]);
    // reduced by whole steps first, so that a small copy of a large picture stays clean
    const k = Math.max(1, Math.floor(1 / Math.max(1e-6, scaleOf(m)))), key = `${file}*${k}`;
    let t = this.files.get(key);
    if (!t) {
      // kept to the end of the frame: it may be asked for again
      const log = this.log;
      this.log = [];
      let off = this.alloc(w, h), W = w, H = h;
      this.steps.push(['load', w, h, off, file]);
      if (k > 1) {
        [W, H] = [Math.ceil(w / k), Math.ceil(h / k)];
        const to = this.alloc(W, H);
        this.steps.push(['shrink', W, H, off, to, w, h, k, k]);
        off = to;
      }
      this.log = log;
      this.files.set(key, (t = {off, W, H}));
    }
    const {pass} = st, back = mul([1 / k, 0, 0, 1 / k, 0, 0], inv(mul([1, 0, 0, 1, -pass.ox, -pass.oy], m)));
    const x0 = Math.max(0, (b.x - (b.x + (b.w - w * sx) / 2)) / sx), y0 = Math.max(0, (b.y - (b.y + (b.h - h * sy) / 2)) / sy);
    const edge = rectPath(x0, y0, Math.min(w, b.w / sx), Math.min(h, b.h / sy));
    pass.fill(pass.cover(flatten(edge, m, this.a.clear(), TOL)), this.image(pass, t.off, t.W, t.H, back, st.alpha ?? 1), false);
  }

  /** The box of an HTML element. Absolute ones go by their insets; the others stand one below another, as wide as their
   *  parent. A size that is not given is that of what is inside. */
  place(n, st) {
    const p = n.t === 'svg' ? {width: n.p.width, height: n.p.height, ...n.p.style} : n.p.style || {}, free = !flows(n), b = (free && st.hold) || st.box, at = st.box;
    const has = (v) => v !== undefined && v !== null && !/auto|content/.test(v), [l, r, t, o] = ['left', 'right', 'top', 'bottom'].map((k) => (has(p[k]) ? p[k] : has(p.inset) ? p.inset : undefined));
    let w = has(p.width) ? num(p.width, b.w) : b.w - (free ? num(l, b.w) + num(r, b.w) : 0), h = has(p.height) ? num(p.height, b.h) : b.h - (free ? num(t, b.h) + num(o, b.h) : 0);
    const wide = has(p.width) || !free || (has(l) && has(r)), high = has(p.height) || (free && has(t) && has(o));
    if (BOXES.has(n.t) && !(wide && high)) {
      const q = this.extent(n, st, w);
      if (!wide) w = Math.min(w, q.w);
      if (!high) h = q.h;
    }
    if (!free) return {x: at.x + num(l, b.w), y: at.y + (st.flow || 0) + num(t, b.h), w, h};
    return {x: has(l) ? b.x + num(l, b.w) : has(r) ? b.x + b.w - num(r, b.w) - w : at.x, y: has(t) ? b.y + num(t, b.h) : has(o) ? b.y + b.h - num(o, b.h) - h : at.y + (st.flow || 0), w, h};
  }
  /** Width and height of what a box holds, within `w`: its lines of text, or its boxes one below another. */
  extent(n, st, w) {
    const box = {x: 0, y: 0, w, h: 0}, q = {w: 0, h: 0};
    if (n.c.some(inline)) return this.words(n, {...st, box}, box, true);
    for (const c of n.c.filter(flows)) {
      const inner = {...st, box, hold: box, flow: 0, s: this.style(c.p, st.s)}, b = this.place(c, inner);
      q.w = Math.max(q.w, BOXES.has(c.t) && !(c.p.style && c.p.style.width) ? this.extent(c, inner, w).w : b.w);
      q.h += b.h;
    }
    return q;
  }

  html(n, st) {
    const p = n.p.style || {}, b = st.box, {pass} = st, before = pass.clip, r = this.corners(p.borderRadius, b);
    const bg = p.background ?? p.backgroundColor, shade = p.boxShadow && p.boxShadow !== 'none' ? split(String(p.boxShadow), ',').reverse() : [];
    for (const v of shade) if (!/\binset\b/.test(v)) this.shade(v, st, b, r);
    if (bg) for (const g of split(String(bg), ',').reverse()) this.background(g, st, b, r);
    if (p.background && p.backgroundImage) this.background(p.backgroundImage, st, b, r);
    for (const v of shade) if (/\binset\b/.test(v)) this.shade(v, st, b, r);
    if (p.border && p.border !== 'none') {
      const [w, kind, c] = split(p.border, ' ');
      if (kind !== 'solid') this.warn(`border ${kind} is drawn solid`);
      this.shape(rectPath(b.x + num(w) / 2, b.y + num(w) / 2, b.w - num(w), b.h - num(w), ...r), {...st, s: {fill: 'none', stroke: c, strokeWidth: num(w)}});
    }
    if (p.overflow === 'hidden') this.clipRect(pass, st.m, {...b, r});
    if (n.c.some(inline)) this.words(n, st, b);
    else {
      let flow = 0;
      for (const c of n.c) {
        const q = {...st, svg: false, flow};
        this.node(c, q);
        if (flows(c)) flow += this.place(c, {...q, s: this.style(c.p, st.s)}).h;
      }
    }
    pass.clip = before;
  }

  /** Radii of a box's corners across and down; too large ones shrink together, as CSS says. */
  corners(v, b) {
    if (typeof v === 'string' && /[\s/]/.test(v.trim())) this.warn(`borderRadius ${v}: every corner gets the first radius`);
    const x = num(v, b.w), y = num(v, b.h), k = Math.min(1, x > 0 ? b.w / (2 * x) : 1, y > 0 ? b.h / (2 * y) : 1);
    return [x * k, y * k];
  }
  /** One shadow of a box, "x y blur spread colour": around it, never under it, or inside it when it says inset. */
  shade(v, st, b, r) {
    const a = split(v, ' ').filter((q) => q !== 'inset'), inside = /\binset\b/.test(v), ci = a.findIndex((q) => !/^[-+.\d]/.test(q));
    const [dx, dy, blur = 0, more = 0] = a.filter((_, i) => i !== ci).map((q) => num(q)), e = inside ? -more : more, {pass} = st, before = pass.clip;
    const own = rectPath(b.x, b.y, b.w, b.h, ...r), far = Math.abs(dx) + Math.abs(dy) + Math.abs(more) + 2 * blur + 10, all = rectPath(b.x - far, b.y - far, b.w + 2 * far, b.h + 2 * far, 0);
    const it = rectPath(b.x + dx - e, b.y + dy - e, Math.max(0, b.w + 2 * e), Math.max(0, b.h + 2 * e), ...r.map((q) => (q > 0 ? Math.max(0, q + e) : 0))), ops = inside ? [...all, ...it] : it;
    pass.clip = pass.addClip(pass.cover(flatten(inside ? own : [...all, ...own], st.m, this.a.clear(), TOL), !inside));
    this.soft(ops, {...st, alpha: st.alpha ?? 1, s: {fill: ci < 0 ? st.s.color || '#000' : a[ci], fillRule: 'evenodd'}}, [b.x - far, b.y - far, b.x + b.w + far, b.y + b.h + far], (blur / 2) * scaleOf(st.m));
    pass.clip = before;
  }
  /** A shape blurred by `sg` pixels of the picture; `box` holds it in its own units. */
  soft(ops, st, box, sg) {
    const pad = 3 * sg + 2, e = mapBox(st.m, box), v = this.view(st.pass);
    const r = [Math.max(v[0] - pad, e[0] - pad), Math.max(v[1] - pad, e[1] - pad), Math.min(v[2] + pad, e[2] + pad), Math.min(v[3] + pad, e[3] + pad)];
    if (!(r[2] > r[0] && r[3] > r[1])) return;
    if (!(sg > 0)) return this.shape(ops, st);
    const f = this.reduce(sg);
    this.offscreen(st, r, f, st.alpha, (o) => this.shape(ops, {...o, ink: false}), (t, W, H) => this.blur(t, sg * f, sg * f, W, H));
  }

  background(v, st, b, r) {
    const f = v.match(/^(repeating-)?(linear|radial|conic)-gradient\((.*)\)$/s), ops = rectPath(b.x, b.y, b.w, b.h, ...r);
    if (!f) return void (parseColor(v) ? this.shape(ops, {...st, s: {fill: v}}) : v === 'none' || this.warn(`background ${v.slice(0, 40)} is not drawn`));
    const parts = split(f[3], ',');
    let line = null, m = st.m, long = 1, turn;
    if (f[2] === 'linear') {
      let a = 180;
      if (/^to /.test(parts[0])) a = {top: 0, right: 90, bottom: 180, left: 270}[parts.shift().slice(3)] ?? 135;
      else if (/deg$|turn$/.test(parts[0])) a = parts[0].endsWith('turn') ? parseFloat(parts.shift()) * 360 : parseFloat(parts.shift());
      const s = Math.sin((a * Math.PI) / 180), c = -Math.cos((a * Math.PI) / 180), len = (Math.abs(b.w * s) + Math.abs(b.h * c)) / 2, cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      line = [cx - s * len, cy - c * len, cx + s * len, cy + c * len];
      long = 2 * len;
    } else if (f[2] === 'conic') {
      const a = /^(from|at)\b/.test(parts[0]) ? parts.shift() : '', at = split((a.split(/\bat\b/)[1] || '50% 50%').replace(/center/g, '50%'), ' ');
      turn = (parseFloat((a.match(/from\s+([-+.\d]+)deg/) || [0, 0])[1]) || 0) / 360;
      m = mul(m, [1, 0, 0, 1, b.x + num(at[0], b.w), b.y + num(at[1] ?? '50%', b.h)]);
      long = 360;
    } else {
      let shape = 'ellipse', x = '50%', y = '50%', size = null;
      if (!parseColor(split(parts[0], ' ')[0]) && !parts[0].startsWith('transparent')) {
        const [a, at] = parts.shift().split(/\bat\b/), q = split((at || '50% 50%').replace(/center/g, '50%').replace(/left|top/g, '0%').replace(/right|bottom/g, '100%'), ' ');
        [x, y = '50%'] = q;
        if (/circle/.test(a)) shape = 'circle';
        size = split(a, ' ').filter((e) => /^[\d.]/.test(e));
      }
      const cx = num(x, b.w), cy = num(y, b.h), fx = Math.max(cx, b.w - cx), fy = Math.max(cy, b.h - cy);
      let rx = fx * Math.SQRT2, ry = fy * Math.SQRT2;
      if (shape === 'circle') rx = ry = Math.hypot(fx, fy);
      if (size && size.length) [rx, ry] = [num(size[0], b.w), num(size[1] ?? size[0], b.h)];
      m = mul(m, [rx, 0, 0, ry, b.x + cx, b.y + cy]);
      long = rx;
    }
    const place = (v) => (String(v).endsWith('%') ? num(v, 1) : num(v) / long);
    const stops = parts.flatMap((q) => {
      const a = split(q, ' '), c = a[0] === 'transparent' ? [0, 0, 0, 0] : parseColor(a[0]) || [0, 0, 0, 0];
      return (a.length > 1 ? a.slice(1).map(place) : [null]).map((at) => [at, ...c]);
    });
    if (stops[0][0] === null) stops[0][0] = 0;
    if (stops[stops.length - 1][0] === null) stops[stops.length - 1][0] = 1;
    for (let i = 1; i < stops.length; i++) if (stops[i][0] === null) {
      let j = i;
      while (stops[j][0] === null) j++;
      const a = stops[i - 1][0], d = (stops[j][0] - a) / (j - i + 1);
      for (let e = i; e < j; e++) stops[e][0] = a + d * (e - i + 1);
    }
    for (let i = 1; i < stops.length; i++) stops[i][0] = Math.max(stops[i][0], stops[i - 1][0]);
    // a repeating one starts again after its last colour
    const [s0, s1] = [stops[0][0], stops[stops.length - 1][0]], again = f[1] && s1 > s0;
    if (again && line) {
      const [x1, y1, x2, y2] = line;
      line = [x1 + (x2 - x1) * s0, y1 + (y2 - y1) * s0, x1 + (x2 - x1) * s1, y1 + (y2 - y1) * s1];
      for (const s of stops) s[0] = (s[0] - s0) / (s1 - s0);
    } else if (f[1]) this.warn(`${f[1]}${f[2]}-gradient is drawn once`);
    const paint = this.gradient(st, stops, st.alpha ?? 1, m, line, {css: true, turn, spread: again && line ? 'repeat' : undefined});
    st.pass.fill(st.pass.cover(flatten(ops, st.m, this.a.clear(), TOL)), paint.index, paint.opaque);
  }

  /** Inline text in a box: words with their own styles, wrapped and aligned, in the order of the bidirectional algorithm. */
  words(n, st, b, measure = false) {
    const items = [], rtl = st.s.direction === 'rtl';
    const read = (e, s, p) => {
      for (const c of e.c) {
        if (typeof c !== 'string') {
          const q = c.p.style || {}, own = this.style(c.p, s);
          // a box in the line keeps its words together
          if (q.display === 'inline-block' && c.c.every((v) => typeof v === 'string')) {
            const w = c.c.join('').replace(/\s+/g, ' ').trim();
            if (w) items.push({w, s: own, p: q});
          } else read(c, own, q);
        } else c.split(/(\s+)/).forEach((w) => w && items.push(/^\s+$/.test(w) ? {space: true, s, p: {}} : {w, s, p}));
      }
    };
    read(n, st.s, {});
    const size = (s) => num(s.fontSize, 16, 16), font = (s) => ({family: s.fontFamily, weight: s.fontWeight, size: size(s), rtl, spacing: em(s.letterSpacing, size(s)), scale: this.scale}), rows = [[]];
    // a browser lays out in steps of 1/64 of a pixel: a width is rounded up to one, a margin or a place cut down
    const one = this.scale, wide = (v) => Math.ceil(v * one * 64 - 1e-4) / one / 64, cut = (v) => Math.trunc(v * one * 64) / one / 64;
    // room above and below the baseline: whole pixels of letters and a whole number of leading, as Chrome lays a line out
    const room = (s, L) => {
      const a = Math.round(L.ascent * one) / one, d = Math.round(L.descent * one) / one, v = s.lineHeight;
      const h = v === undefined || v === 'normal' ? a + d : typeof v === 'number' || /^[\d.]+$/.test(v) ? v * size(s) : num(v, size(s)), lead = Math.floor(((h - a - d) / 2) * one) / one;
      return {up: a + lead, down: h - a - lead};
    };
    let width = 0;
    const once = st.s.whiteSpace === 'nowrap';
    for (const i of items) {
      const f = font(i.s);
      i.L = layout(i.space ? ' ' : i.w, f);
      this.missing(i.L);
      Object.assign(i, room(i.s, i.L));
      const mg = i.p && i.p.margin ? split(String(i.p.margin), ' ') : [], g = mg.length > 1 ? em(mg[1], f.size) : 0;
      i.gap = cut(g);
      i.width = wide(i.L.width) + 2 * i.gap;
      if (!once && !i.space && width + i.width > b.w + 0.5 && rows[rows.length - 1].length) {
        rows.push([]);
        width = 0;
      }
      if (i.space && !rows[rows.length - 1].length) continue;
      rows[rows.length - 1].push(i);
      width += i.width;
    }
    const own = room(st.s, layout(' ', font(st.s))), lines = [];
    let y = b.y, widest = 0;
    for (let row of rows) {
      while (row.length && row[row.length - 1].space) row.pop();
      if (!row.length) continue;
      const plain = row.every((i) => i.s === row[0].s && !i.gap && !i.p.transform && i.p.display !== 'inline-block');
      if (plain && row.length > 1) {
        const t = row.map((i) => (i.space ? ' ' : i.w)).join(''), L = layout(t, font(row[0].s));
        row = [{...row[0], w: t, L, width: wide(L.width)}];
      }
      const w = row.reduce((a, i) => a + i.width, 0), up = Math.max(own.up, ...row.map((i) => i.up)), down = Math.max(own.down, ...row.map((i) => i.down));
      lines.push({row, w, y, up});
      widest = Math.max(widest, w);
      y += up + down;
    }
    if (measure) return {w: widest, h: y - b.y};
    for (const {row, w, y, up} of lines) {
      const al = st.s.textAlign || (rtl ? 'right' : 'left');
      let x = al === 'center' ? b.x + cut((b.w - w) / 2) : al === 'right' || (al === 'end') !== rtl ? b.x + b.w - w : b.x;
      for (const i of inOrder(row, rtl)) {
        if (!i.space) this.word(i, st, x + i.gap, y + up, {y: -i.up, h: i.up + i.down});
        x += i.width;
      }
    }
    return null;
  }
  missing(L) {
    if (L.missing) this.warn(`No letter ${L.missing} in the film's fonts: import one that has it from @fontsource`);
    if (L.colour) this.warn(`${L.colour} has colours in a browser: it is drawn as a plain sign`);
    if (L.unread) this.warn(`The font ${L.unread} of Windows is not used here: import it from @fontsource`);
  }

  /** One word with its baseline at (x, y); `line` is the height of its box. The shadow is that of the letters without
   *  their outline, and it lies on the outline when that is drawn first: so does Chrome. */
  word(i, st, x, y, line) {
    const box = {x: 0, y: line.y, w: i.L.width, h: line.h}, t = i.p.transform && parseTransform(i.p.transform);
    // a word that is scaled or turned starts on a whole pixel
    const px = (v) => Math.round(v * this.scale) / this.scale;
    if (t && (t[0] !== 1 || t[1] || t[2] || t[3] !== 1)) [x, y] = [px(x), px(y + line.y) - line.y];
    let m = mul(st.m, [1, 0, 0, 1, x, y]);
    if (t) m = this.about(m, i.p.transform, i.p.transformOrigin || '50% 50%', box);
    let {ops} = i.L;
    const rest = this.upright(st.m);
    if (rest && !m[1] && !m[2]) ({m, ops} = this.seat(m, 0, ops, i.L.marks, rest));
    const [w, ...c] = i.s.WebkitTextStroke ? split(String(i.s.WebkitTextStroke), ' ') : [0];
    const s = {fill: i.s.color || '#000', stroke: num(w) ? c.join(' ') : 'none', strokeWidth: num(w), strokeLinejoin: 'miter', paintOrder: i.s.paintOrder};
    const k = scaleOf(m), q = {...st, m, s, alpha: st.alpha ?? 1, ink: inked(num(i.s.fontSize, 16, 16) * k)}, letters = {...s, stroke: 'none'}, first = String(s.paintOrder || '').trim().startsWith('stroke');
    if (first) this.stroke(ops, q);
    if (i.s.textShadow && i.s.textShadow !== 'none')
      for (const d of split(String(i.s.textShadow), ',').reverse()) {
        const a = split(d, ' '), ci = a.findIndex((v) => !/^[-+.\d]/.test(v)), l = a.filter((_, j) => j !== ci).map((v) => num(v));
        this.soft(ops, {...q, m: mul([1, 0, 0, 1, l[0] * k, l[1] * k], m), s: {...letters, fill: ci < 0 ? i.s.color || '#000' : a[ci]}}, [box.x, box.y, box.x + box.w, box.y + box.h], ((l[2] || 0) / 2) * k);
      }
    this.shape(ops, {...q, s: letters});
    if (!first) this.stroke(ops, q);
  }
}
