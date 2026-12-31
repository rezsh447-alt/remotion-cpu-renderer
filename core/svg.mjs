/** Draws a tree of SVG elements and HTML boxes as commands for the drawing process: here is what SVG needs, and what both
 *  have in common; html.mjs draws the boxes. */
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {Cache} from './cache.mjs';
import {parseColor} from './color.mjs';
import {sheetOf} from './css.mjs';
import {ruled} from './decor.mjs';
import {parseSvg} from './markup.mjs';
import {fileOf, frameAt, media, seekTo} from './media.mjs';
import {dashed, ellipsePath, flatten, ID, inv, mul, mul4, parsePath, parseTransform, pointsPath, Poly, polyLength, rectPath, roundPath, scaleOf, stroke} from './geom.mjs';
import {Boxes, grow, inked, mapBox, position, veiled} from './html.mjs';
import {Layout} from './layout.mjs';
import {Grow, Pass, TH, tidy, TW} from './raster.mjs';
import {back3, growth, moved4} from './space.mjs';
import {Waiting} from './remote.mjs';
import {shapeOf} from './shapes.mjs';
import {gathered, grounded} from './sheets.mjs';
import {inOrder, layout, tune, useFonts} from './text.mjs';
import {len, longhands, num, part, setView, split} from './values.mjs';

const TOL = 0.08, FINE = 0.05;
const INHERIT = ['fill', 'stroke', 'strokeWidth', 'strokeLinecap', 'strokeLinejoin', 'strokeMiterlimit', 'strokeDasharray', 'strokeDashoffset',
  'fillOpacity', 'strokeOpacity', 'fillRule', 'clipRule', 'color', 'fontFamily', 'fontSize', 'fontWeight', 'textAnchor', 'direction', 'visibility', 'wordSpacing', 'textIndent', 'textAlignLast', 'overflowWrap', 'wordBreak', 'textWrapStyle', 'textWrapMode', 'tabSize', 'MozTabSize',
  'paintOrder', 'letterSpacing', 'textAlign', 'lineHeight', 'WebkitTextStroke', 'textShadow', 'whiteSpace',
  'fontStyle', 'textTransform', 'decor', 'textDecorationSkipInk', 'textUnderlinePosition', 'textUnderlineOffset',
  'WebkitTextFillColor', 'WebkitTextStrokeWidth', 'WebkitTextStrokeColor', 'listStyleType',
  'fontVariant', 'fontVariantNumeric', 'fontVariantCaps', 'fontVariantLigatures', 'fontKerning', 'fontFeatureSettings', 'fontVariationSettings', 'fontStretch', 'fontSynthesis', 'imageRendering'];
/** The other properties this file reads, and those that change nothing in a finished picture. One that is not here is
 *  reported, so that a picture never lacks something in silence. */
const KNOWN = `children key ref id style d x y width height cx cy r rx ry x1 y1 x2 y2 points pathLength transform transformOrigin transformBox opacity
  filter clipPath mask maskUnits maskContentUnits clipPathUnits mixBlendMode isolation display href xlinkHref src viewBox preserveAspectRatio overflow position left right top bottom inset margin
  background backgroundColor backgroundImage border borderRadius boxShadow objectFit objectPosition pointerEvents userSelect willChange shapeRendering textRendering
  WebkitFontSmoothing xmlns role alt dy dx dangerouslySetInnerHTML
  className hidden lang dir title tabIndex htmlFor target rel type draggable loading decoding crossOrigin srcSet sizes controls muted loop autoPlay playsInline preload
  boxSizing minWidth maxWidth minHeight maxHeight aspectRatio zIndex flexGrow flexShrink flexBasis flexDirection flexWrap justifyContent justifyItems justifySelf
  alignContent alignItems alignSelf order rowGap columnGap gridTemplateColumns gridTemplateRows gridTemplateAreas gridAutoColumns gridAutoRows gridAutoFlow
  gridRowStart gridRowEnd gridColumnStart gridColumnEnd overflowX overflowY backgroundSize backgroundPosition backgroundRepeat backgroundClip backgroundAttachment
  outline outlineWidth outlineStyle outlineColor outlineOffset translate rotate scale verticalAlign textOverflow WebkitLineClamp WebkitBoxOrient content contain
  maskImage WebkitMaskImage WebkitMask maskSize maskPosition maskRepeat WebkitMaskSize WebkitMaskPosition WebkitMaskRepeat maskComposite WebkitMaskComposite maskMode maskClip maskOrigin
  float columnCount columns writingMode cursor transition transitionProperty transitionDuration transitionTimingFunction transitionDelay transformStyle backfaceVisibility
  perspective perspectiveOrigin contentVisibility appearance WebkitAppearance resize touchAction WebkitTapHighlightColor WebkitTextSizeAdjust textSizeAdjust MozOsxFontSmoothing WebkitUserSelect
  fontOpticalSizing fontDisplay textWrap wordWrap listStylePosition listStyleImage borderCollapse colorScheme accentColor scrollBehavior clear WebkitHyphens hyphens
  textDecoration textDecorationLine textDecorationColor textDecorationStyle textDecorationThickness WebkitTextDecoration`.split(/\s+/);
for (const s of ['Top', 'Right', 'Bottom', 'Left']) KNOWN.push(`padding${s}`, `margin${s}`, `border${s}Width`, `border${s}Style`, `border${s}Color`);
for (const s of ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft']) KNOWN.push(`border${s}Radius`);
const KEYS = new Map([...KNOWN.map((k) => [k, 2]), ...INHERIT.map((k) => [k, 1])]);
export const BLEND = {normal: 0, multiply: 1, screen: 2, overlay: 3, darken: 4, lighten: 5, 'color-dodge': 6, 'color-burn': 7, 'hard-light': 8, 'soft-light': 9,
  difference: 10, exclusion: 11, hue: 12, saturation: 13, color: 14, luminosity: 15, 'plus-lighter': 16};
const SHAPES = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polygon', 'polyline', 'text']);
/** Filter steps that look further than their own pixel. */
const FAR = new Set(['feGaussianBlur', 'feOffset', 'feDropShadow', 'feDisplacementMap', 'feMorphology', 'feDiffuseLighting', 'feSpecularLighting']);
const HIDDEN = new Set(['defs', 'linearGradient', 'radialGradient', 'clipPath', 'mask', 'filter', 'pattern', 'symbol', 'marker', 'title', 'desc', 'style', 'metadata', 'script', 'composition']);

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

/** How light a letter's colour is, 1..8: browsers draw light letters heavier. Letters taller than about 256 px are plain shapes. */
const lightness = (c) => 1 + (Math.round(255 * (0.2126 * c[0] ** 2.2 + 0.7152 * c[1] ** 2.2 + 0.0722 * c[2] ** 2.2) ** (1 / 2.2)) >> 5);
const get = (p, k) => (p.style && p.style[k] !== undefined ? p.style[k] : p[k]);
const refOf = (v) => {
  const m = typeof v === 'string' && v.match(/^url\(\s*['"]?#([^'")]+)['"]?\s*\)/);
  return m ? m[1] : null;
};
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
/** The box that a browser gives letters in a drawing, from the start of their baseline: as wide as they are set and as high as their
 *  font, and what sticks out of that in whole dots. `k`: dots per pixel. */
const cells = new WeakMap(), EDGE = process.platform === 'win32' ? 1 / 3 : 0;
function cellsOf(L, k) {
  let all = cells.get(L);
  if (!all) cells.set(L, (all = new Map()));
  let b = all.get(k);
  if (b) return b;
  all.set(k, (b = [0, -Math.round(L.ascent * k) / k, L.width, Math.round(L.descent * k) / k]));
  L.starts.forEach((from, i) => {
    const q = polyBox(flatten(L.ops.slice(from, L.starts[i + 1]), ID, new Poly(64), 0.02)), x = L.at[i];
    if (!(q[2] >= q[0])) return;
    grow(b, x + Math.floor((q[0] - x) * k - EDGE) / k, Math.floor(q[1] * k) / k);
    grow(b, x + Math.ceil((q[2] - x) * k + EDGE) / k, Math.ceil(q[3] * k) / k);
  });
  return b;
}
/** The box of all the pieces of a <text>. */
const textBox = (parts, k) => parts.reduce((b, p) => {
  const [x0, y0, x1, y1] = cellsOf(p.L, k);
  grow(b, p.x + x0, p.base + y0);
  grow(b, p.x + x1, p.base + y1);
  return b;
}, [Infinity, Infinity, -Infinity, -Infinity]);
const lutCache = new Cache(2000);
/** 256 premultiplied colours for a list of [offset, r, g, b, a] stops. CSS gradients blend premultiplied colours. */
export function lutFor(stops, css) {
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

const drawings = new Map();
/** An SVG file: {n: its tree with its own styles, size: the size it has by itself}. */
function drawing(file) {
  let v = drawings.get(file);
  if (!v) {
    const css = [], source = fs.readFileSync(file, 'utf8').replace(/<style[^>]*>([\s\S]*?)<\/style>/gi, (_, q) => (css.push(q.replace(/<!\[CDATA\[|\]\]>/g, '')), '')), n = parseSvg(source);
    const {viewBox, width, height} = n.p, [, , bw, bh] = String(viewBox || '').split(/[\s,]+/).map(Number), r = bw > 0 && bh > 0 ? bw / bh : 0, own = (q) => (/%$/.test(q || '') ? undefined : len(q));
    let [w, h] = [own(width), own(height)];
    if (w === undefined && h === undefined) [w, h] = !r ? [300, 150] : r > 2 ? [300, 300 / r] : [150 * r, 150];
    v = {n: css.length ? sheetOf(css.join('\n'), w || 300, h || 150).sheet.apply([n]).nodes[0] : n, size: [w ?? (r ? h * r : 300), h ?? (r ? w / r : 150)], moves: /<(animate|animateTransform|animateMotion|set)\b|@keyframes/.test(source)};
    drawings.set(file, v);
  }
  return v;
}
export const vector = (file) => /\.svg$/i.test(file);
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
export class Frame extends Boxes {
  /** `into`: the lists to write to, when it is not a frame of the film. */
  constructor(width, height, scale = 1, publicDir = '', into = store) {
    super();
    this.layout = new Layout(this);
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
    this.bytes = into.data.clear();
    this.segs = into.segs.clear();
    this.luts = new Map();
    this.ids = new Map();
    this.scopes = new Map();
    this.warnings = new Set();
    /** What is still on its way from the network: the frame has to be drawn again when it is there. */
    this.waits = [];
    /** How far what is drawn now lies from the whole pixels that a browser counts from: in a box that is turned or grown they begin at its corner. */
    this.off = [0, 0];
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

  /** Lays the whole tree out: {top: the outermost box, nodes: the tree with its styles, base: what <body> hands down}. `css`: the film's
   *  style sheet, `fonts`: the fonts that it has loaded itself. */
  place(tree, css = '', fonts = []) {
    let nodes = Array.isArray(tree) ? tree : [tree], base = {}, own = [];
    setView(this.width, this.height);
    const more = [], look = (list) => {
      for (const n of list) if (typeof n !== 'string') {
        if (n.t === 'style') more.push(this.sheet(n.p.dangerouslySetInnerHTML?.__html ?? n.c.join('')));
        else if (n.t === 'link') /stylesheet/.test(n.p.rel || '') && more.push(this.sheet(`@import url("${n.p.href}");`));
        else look(n.c);
      }
    };
    look(nodes);
    if (css || more.length) {
      const {sheet, said} = sheetOf([/@import\b/.test(css) ? this.sheet(css) : css, ...more].join('\n'), this.width, this.height), page = sheet.apply(nodes);
      said.forEach((t) => this.warn(t));
      nodes = page.nodes;
      own = sheet.fonts(this.publicDir);
      page.page.forEach((q, i) => (base = this.inherit({t: i ? 'body' : 'html', p: {}, c: []}, longhands(q), base, true)));
    }
    useFonts(fonts.length ? [...own, ...fonts] : own);
    this.collect(nodes);
    // a composition stands in a column, as in Remotion's own page
    return {nodes, base, top: this.layout.root(nodes, base, {x: 0, y: 0, w: this.width, h: this.height}, {display: 'flex', flexDirection: 'column'})};
  }
  /** A style sheet that a film has written into its page. */
  sheet(text) {
    return /@import\b/.test(text) ? gathered(text.replace(/public:/g, () => `${pathToFileURL(this.publicDir).href}/`), this.publicDir) : grounded(text, this.publicDir);
  }
  /** Draws the whole tree and returns the message for the drawing process. `room(n)` gives n bytes to write into. */
  render(tree, background, room = (n) => new Uint8Array(n), css = '', fonts = []) {
    const {top, base} = this.place(tree, css, fonts);
    const main = this.alloc(this.w, this.h), pass = new Pass(this.w, this.h, 0, 0, this.segs);
    const st = {pass, m: [this.scale, 0, 0, this.scale, 0, 0], s: base, alpha: 1, box: {x: 0, y: 0, w: this.width, h: this.height}};
    if (background) this.rect(st, 0, 0, this.width, this.height, background);
    this.inside(top, st);
    this.close(pass, main);
    const {head, blob} = this.message(main, room);
    return {head, blob, warnings: [...this.warnings], waits: this.waits};
  }
  /** What the drawing process is told, once every picture is closed; `main` is the one that is wanted. */
  message(main, room = (n) => new Uint8Array(n)) {
    const {bytes, segs} = this, luts = (bytes.n + 15) & ~15, edges = luts + 4096 * Math.max(1, this.luts.size), blob = room(edges + 2 * segs.n);
    blob.set(bytes.view());
    for (const {index, data} of this.luts.values()) new Float32Array(blob.buffer, blob.byteOffset + luts + 4096 * index, 1024).set(data);
    new Int16Array(blob.buffer, blob.byteOffset + edges, segs.n).set(segs.view());
    tidy();
    return {head: {w: this.w, h: this.h, main, pool: this.pool, luts, segs: edges, steps: this.steps, bytes: blob.byteLength}, blob};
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
        else if (!c && q[k] !== undefined && q[k] !== null && q[k] !== false && !/^(data-|aria-|on[A-Z]|--|Moz|ms[A-Z])/.test(k) && !/^(none|normal|auto|initial|unset|0|0s|0px)$/.test(q[k])) this.warn(`${k} is not drawn`);
      }
    };
    read(p);
    const q = p.style;
    if (q) read(q);
    if (p.textDecoration !== undefined || (q && (q.textDecorationLine !== undefined || q.textDecoration !== undefined || q.WebkitTextDecoration !== undefined))) {
      const {textDecoration, textDecorationLine} = p, own = longhands({textDecoration, textDecorationLine}, q);
      if (own.textDecorationLine !== 'none') put('decor', ruled(own, out, s.decor));
    }
    return out;
  }

  /** The inherited style of an HTML element whose own style in long names is `css`. Lengths that count in the size of the
   *  letters are worked out here: what is inside inherits the result. */
  inherit(n, css, s, quiet = false) {
    const before = quiet && this.warnings;
    if (quiet) this.warnings = new Set();
    const {fill, stroke, width, height, x, y, transform, ...p} = n.p, out = {...this.style(n.t === 'svg' ? {...n.p, style: css} : {...p, style: css}, s)}, up = len(s.fontSize, 16, 16) ?? 16;
    if (quiet) this.warnings = before;
    for (const k in css) if (/^(initial|unset|revert|revert-layer)$/.test(css[k]) && KEYS.get(k) === 1) out[k] = css[k] === 'initial' ? undefined : s[k];
    if (css.fontSize !== undefined && typeof out.fontSize === 'string') out.fontSize = {'xx-small': 9, 'x-small': 10, small: 13, medium: 16, large: 18, 'x-large': 24, 'xx-large': 32, smaller: up / 1.2, larger: up * 1.2}[out.fontSize] ?? len(out.fontSize, up, up) ?? up;
    const size = len(out.fontSize, up, up) ?? 16;
    if (typeof out.letterSpacing === 'string') out.letterSpacing = len(out.letterSpacing, size, size) || 0;
    if (typeof out.lineHeight === 'string' && !/^[\d.]+$/.test(out.lineHeight) && out.lineHeight !== 'normal') out.lineHeight = `${len(out.lineHeight, size, size) ?? size * 1.2}px`;
    if (/^currentcolor$/i.test(out.color)) out.color = s.color;
    // what stands apart from the text round it does not take its lines
    if (s.decor && (/^(-webkit-)?inline-/.test(css.display ?? (n.t === 'button' ? 'inline-block' : '')) || /absolute|fixed/.test(css.position) || (css.float && css.float !== 'none') || n.t === 'svg')) out.decor = out.decor === s.decor ? undefined : out.decor.slice(-1);
    if (n.p.dir && css.direction === undefined) out.direction = n.p.dir;
    if (/^(bold|light)er$/.test(out.fontWeight)) {
      const w = {bold: 700, normal: 400}[s.fontWeight] ?? (Number(s.fontWeight) || 400);
      out.fontWeight = out.fontWeight === 'bolder' ? (w < 350 ? 400 : w < 550 ? 700 : Math.max(w, 900)) : w < 550 ? Math.min(w, 100) : w < 750 ? 400 : 700;
    }
    return out;
  }
  /** Width, height and their ratio of an element that is a picture. */
  natural(n) {
    if (n.t === 'svg') {
      const v = String(n.p.viewBox || '').split(/[\s,]+/).map(Number), w = len(n.p.width), h = len(n.p.height), r = v[2] > 0 && v[3] > 0 ? v[2] / v[3] : w > 0 && h > 0 ? w / h : undefined;
      return [w ?? (r ? undefined : 300), h ?? 150, r];
    }
    if (n.t === 'canvas') {
      const [w, h] = [len(n.p.width) ?? 300, len(n.p.height) ?? 150];
      return [w, h, w / h || undefined];
    }
    const q = this.pixels(n.p.src);
    return q ? [q[0], q[1], q[0] / q[1]] : [n.t === 'video' ? 300 : 0, n.t === 'video' ? 150 : 0, undefined];
  }
  inverse(m) {
    return inv(m);
  }

  /** Reports what a definition says and this file does not read. */
  read(e) {
    const known = READS.get(e.t);
    if (known) for (const k in e.p) if (!known.has(k) && e.p[k] !== undefined && e.p[k] !== null && String(e.p[k]) !== USUAL[k] && !/^(data-|aria-)/.test(k)) this.warn(`${k} of <${e.t}> is not read`);
    return e;
  }

  node(n, st) {
    if (typeof n === 'string') return;
    if (HIDDEN.has(n.t)) return;
    const own = this.scopes.get(n), outer = this.ids;
    if (own) this.ids = own;
    this.draw(n, st);
    this.ids = outer;
  }
  /** `st.lay`: the placed box of an HTML element. */
  draw(n, st) {
    const b = st.lay, p = b ? {...n.p, style: b.css} : n.p;
    if (get(p, 'display') === 'none') return;
    const alpha = part(get(p, 'opacity'));
    if (alpha <= 0) return;
    const s = b ? b.s : this.style(p, st.s);
    let m = st.m, box = st.box;
    const held = b && st.held === b;
    if (b) {
      if (!held && this.spatial(b, st)) return;
      box = {x: b.X, y: b.Y, w: b.w, h: b.h};
      if (!held) m = this.moved(b, m);
    } else {
      const t = get(p, 'transform');
      if (t) m = get(p, 'transformOrigin') ? this.about(m, t, get(p, 'transformOrigin'), {x: 0, y: 0, w: this.width, h: this.height}, n, st) : mul(m, parseTransform(t));
    }
    if (!(Math.abs(m[0] * m[3] - m[1] * m[2]) > 1e-12)) return;
    const whole = this.off;
    this.off = m.off || whole;
    // a word that grows in its line keeps standing on whole pixels, as the line does
    const rest = m === st.m ? st.rest : b && /^inline/.test(b.css.display || '') ? st.rest ?? this.upright(st.m) : undefined;
    const next = {...st, m, box, s, rest}, pass = st.pass, veil = b && veiled(b.css);
    const clipBefore = pass.clip, clip = get(p, 'clipPath'), filter = get(p, 'filter'), mask = refOf(get(p, 'mask')), mode = held && st.whole ? undefined : get(p, 'mixBlendMode'), blend = BLEND[mode] || 0;
    if (mode && BLEND[mode] === undefined) this.warn(`mixBlendMode ${mode} is not drawn`);
    if (clip && clip !== 'none') this.clip(clip, n, next);
    const filtered = filter && filter !== 'none';
    // what is clipped as a group keeps the blending inside it to itself, as in a browser
    const alone = ((clip && clip !== 'none') || get(p, 'isolation') === 'isolate' || (b && m !== st.m)) && n.c.length && mixes(n);
    const layer = mask || veil || blend || alone || (alpha < 1 && !filtered && !(SHAPES.has(n.t) && this.single(n, next)));
    const inner = {...next, alpha: layer || filtered ? 1 : alpha};
    if (layer) pass.begin();
    const before = pass.clip;
    if (layer) pass.clip = 0;
    if (filtered) this.filtered(n, inner, String(filter), layer ? 1 : alpha);
    else this.content(n, inner);
    if (mask) this.mask(mask, n, next);
    if (veil) this.veil(b, next);
    if (layer) {
      pass.clip = before;
      pass.end(alpha, blend);
    }
    pass.clip = clipBefore;
    this.off = whole;
  }

  /** True when a shape paints once, so its opacity can go into the paint. */
  single(n, st) {
    const s = st.s, fill = n.t !== 'line' && (s.fill ?? '#000') !== 'none', line = s.stroke && s.stroke !== 'none' && num(s.strokeWidth, 1, 1) > 0;
    return !(fill && line);
  }

  about(m, t, origin, box, n, st) {
    const [ox, oy = '50%', oz = 0] = split(String(origin).replace(/left|top/g, '0%').replace(/right|bottom/g, '100%').replace(/center/g, '50%'), ' ');
    if (n && get(n.p, 'transformBox') === 'fill-box') {
      const b = this.bounds(n, ID, st.s) || [0, 0, 0, 0];
      box = {x: b[0], y: b[1], w: b[2] - b[0], h: b[3] - b[1]};
    }
    const x = box.x + num(ox, box.w), y = box.y + num(oy, box.h);
    const css = String(t).replace(/translate(X|Y|Z|3d)?\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/g, (_, a, v) => `translate${a || ''}(${split(v, ',').map((q, i) => num(q, i > 1 || a === 'Z' ? 0 : a === 'Y' || i ? box.h : box.w)).join(',')})`), q = parseTransform(css);
    const now = mul(mul(mul(m, [1, 0, 0, 1, x, y]), q), [1, 0, 0, 1, -x, -y]), z = num(oz);
    if (q.deep) now.deep = mul4(mul4(moved4(x, y, z), q.deep), moved4(-x, -y, -z));
    return now;
  }

  content(n, st) {
    const t = n.t, p = n.p;
    if (st.lay) return this.paintBox(st.lay, st);
    if (SHAPES.has(t)) {
      if (st.s.visibility === 'hidden') return;
      if (t === 'text') return this.text(n, st);
      return this.shape(this.ops(n, st), p.pathLength ? {...st, pathLength: num(p.pathLength)} : st);
    }
    if (t === 'g' || t === 'a' || t === 'switch') for (const c of n.c) this.node(c, st);
    else if (t === 'foreignObject') {
      const {pass} = st, before = pass.clip, at = {x: num(p.x), y: num(p.y), w: num(p.width, st.box.w), h: num(p.height, st.box.h)}, {off} = this;
      this.off = [0, 0];
      if (get(p, 'overflow') !== 'visible') this.clipRect(pass, st.m, at);
      this.inside(this.layout.root(n.c, st.s, at), {...st, svg: false, box: at});
      pass.clip = before;
      this.off = off;
    } else if (t === 'svg') this.svg(n, st);
    else if (t === 'use') {
      const target = this.find(String(p.href || p.xlinkHref || '').slice(1));
      if (!target) return this.warn(`use: no element ${p.href || p.xlinkHref}`);
      const q = {...st, m: mul(st.m, [1, 0, 0, 1, num(p.x), num(p.y)])};
      if (target.t === 'symbol') this.svg({...target, p: {...target.p, width: p.width ?? target.p.width, height: p.height ?? target.p.height}}, q);
      else this.node(target, q);
    } else if (t === 'image') this.picture(p.href || p.xlinkHref, {x: num(p.x), y: num(p.y), w: num(p.width, st.box.w, NaN), h: num(p.height, st.box.h, NaN)}, p.preserveAspectRatio || 'xMidYMid meet', st);
    else this.warn(`<${t}> is not drawn`);
  }

  /** What an element shows that is a picture: an SVG drawing, a picture file, a frame of a video. */
  replaced(b, st) {
    const {n, css} = b, q = {...st, lay: undefined};
    if (n.t === 'svg') return this.svg({...n, p: {...n.p, style: css}}, q);
    // a canvas on which nothing has been drawn is clear
    const drawn = n.t === 'canvas' ? n.node?.seen() : null, src = drawn || n.p.src;
    if (n.t === 'canvas' ? !drawn : n.t !== 'img' && n.t !== 'video') return n.t === 'canvas' ? undefined : this.warn(`<${n.t}> is not drawn`);
    const o = css.objectFit || 'fill', own = o === 'none' || o === 'scale-down' ? (drawn ? [drawn.w, drawn.h] : this.pixels(src)) : null, small = own && (o === 'none' || (own[0] <= st.box.w && own[1] <= st.box.h));
    this.picture(src, st.box, small ? 'own' : o === 'cover' ? 'xMidYMid slice' : o === 'fill' ? 'none' : 'xMidYMid meet', q, css.objectPosition ?? '50% 50%', n.t === 'video' ? Number(n.p['data-at'] || 0) : undefined, Number(n.p['data-clear'] || 0));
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
    for (const c of n.c) this.node(c, {...st, m, svg: true, lay: undefined, box: inner});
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
      const c = parseColor(/^currentcolor$/i.test(v) ? st.s.color || '#000' : v);
      if (!c) return void this.warn(`Unknown colour ${v}`);
      const a = c[3] * alpha;
      return a > 0 ? {index: st.pass.paint([0, c[0] * a, c[1] * a, c[2] * a, a]), opaque: a >= 1, ink: lightness(c)} : null;
    }
    const g = this.find(id);
    if (!g) return void this.warn(`No paint #${id}`);
    this.read(g);
    if (g.t === 'pattern') return this.pattern(g, st, alpha, box || opsBox(ops));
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

  /** A picture as a paint. `beyond` its edges there is nothing (0), it again (1), or its edge goes on (2); 3: its edge goes on, and its pixels stay squares. */
  image(pass, off, w, h, m, alpha, beyond = 0) {
    const index = pass.paint([3, 0, 0, 0, alpha, m[0], m[2], m[4], m[1], m[3], m[5]]);
    [beyond, off, w, h].forEach((v, i) => pass.setInt(index, 11 + i, v));
    return index;
  }

  pattern(g, st, alpha, b) {
    const p = g.p, user = p.patternUnits === 'userSpaceOnUse', bw = b[2] - b[0], bh = b[3] - b[1];
    const x = user ? num(p.x) : b[0] + num(p.x) * bw, y = user ? num(p.y) : b[1] + num(p.y) * bh;
    const w = user ? num(p.width) : num(p.width) * bw, h = user ? num(p.height) : num(p.height) * bh;
    if (!(w > 0 && h > 0)) return null;
    const m = p.patternTransform ? mul(st.m, parseTransform(p.patternTransform)) : st.m, k = scaleOf(m);
    const W = Math.min(2048, Math.max(1, Math.round(w * k))), H = Math.min(2048, Math.max(1, Math.round(h * k)));
    const sub = new Pass(W, H, 0, 0, this.segs), off = this.alloc(W, H), fit = [W / w, 0, 0, H / h, (-x * W) / w, (-y * H) / h];
    for (const c of g.c) this.node(c, {...st, pass: sub, m: fit, s: {}, svg: true, alpha: 1});
    this.close(sub, off);
    const back = mul(fit, inv(mul([1, 0, 0, 1, -st.pass.ox, -st.pass.oy], m)));
    return {index: this.image(st.pass, off, W, H, back, alpha, 1), opaque: false};
  }

  rect(st, x, y, w, h, color, alpha = 1, radius = 0) {
    this.shape(rectPath(x, y, w, h, radius), {...st, alpha, s: {fill: color}});
  }

  clipRect(pass, m, b) {
    const q = mapBox(m, [b.x, b.y, b.x + b.w, b.y + b.h]), sharp = !(m[1] || m[2]);
    if (sharp && q[0] <= pass.ox && q[1] <= pass.oy && q[2] >= pass.ox + pass.w && q[3] >= pass.oy + pass.h) return;
    pass.clip = pass.addClip(pass.cover(flatten(rectPath(b.x, b.y, b.w, b.h, ...(b.r || [0])), m, this.a.clear(), TOL)));
  }

  /** What `clip-path` and `mask` count from: the box of an element of a page, or what an element of a drawing covers. */
  ground(n, st, which) {
    if (st.lay) return this.around(st.lay, which);
    if (which === 'view-box') return {x: 0, y: 0, w: st.box.w, h: st.box.h, r: null};
    const [x0, y0, x1, y1] = this.bounds(n, ID, st.s, /^(fill|content|padding)-box$/.test(which) || 'line', scaleOf(st.m)) || [0, 0, 0, 0];
    return {x: x0, y: y0, w: x1 - x0, h: y1 - y0, r: null};
  }
  clip(value, n, st) {
    const id = refOf(value), {pass} = st;
    if (!id) {
      const parts = split(value), own = parts.find((q) => /\(/.test(q)), which = parts.find((q) => /-box$/.test(q)), b = this.ground(n, st, which);
      const f = own ? shapeOf(own, b, num(st.s.fontSize, 16, 16)) : which && {ops: b.r ? roundPath(b.x, b.y, b.w, b.h, b.r) : rectPath(b.x, b.y, b.w, b.h)};
      if (!f) return this.warn(`clip-path ${value} is not supported`);
      pass.clip = pass.addClip(pass.cover(flatten(f.ops, f.m ? mul(st.m, f.m) : st.m, this.a.clear(), TOL), f.evenodd));
      return;
    }
    const c = this.find(id);
    if (!c) return this.warn(`No clip #${id}`);
    this.read(c);
    let m = this.within(n, st, c.p.clipPathUnits);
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

  /** The matrix for what stands in a <clipPath> or a <mask>: in units of the box that is clipped, or from the corner of an element of a page. */
  within(n, st, units) {
    const b = units === 'objectBoundingBox' ? this.ground(n, st, st.lay ? 'border-box' : 'fill-box') : null;
    return b ? mul(st.m, b.w || b.h ? [b.w, 0, 0, b.h, b.x, b.y] : ID) : st.lay ? mul(st.m, [1, 0, 0, 1, st.lay.X, st.lay.Y]) : st.m;
  }
  mask(id, n, st) {
    const k = this.find(id), {pass} = st;
    if (!k) return this.warn(`No mask #${id}`);
    this.read(k);
    pass.begin();
    const before = pass.clip, p = k.p;
    const m = this.within(n, st, p.maskContentUnits);
    // what the mask does not reach is not seen: a tenth more than the box on every side, unless it says otherwise
    const user = p.maskUnits === 'userSpaceOnUse', W = user ? st.box.w : 1, H = user ? st.box.h : 1;
    this.clipRect(pass, this.within(n, st, user ? undefined : 'objectBoundingBox'), {x: num(p.x ?? '-10%', W), y: num(p.y ?? '-10%', H), w: num(p.width ?? '120%', W), h: num(p.height ?? '120%', H)});
    for (const c of k.c) this.node(c, {...st, lay: undefined, m, s: this.style(p, {}), alpha: 1, svg: true});
    pass.clip = before;
    pass.endMask(get(p, 'maskType') === 'alpha');
  }

  /** Bounding box of an element under m. `bare` = true: without its strokes, 'line': with them, as they are drawn; otherwise a box that
   *  surely holds all of it. `k`: dots per pixel, for letters. */
  bounds(n, m, s, bare = false, k = scaleOf(m)) {
    const out = [Infinity, Infinity, -Infinity, -Infinity], p = this.e;
    const add = (e, m, s, top) => {
      if (typeof e === 'string' || HIDDEN.has(e.t) || get(e.p, 'display') === 'none' || num(get(e.p, 'opacity'), 1, 1) <= 0) return;
      const t = !top && get(e.p, 'transform'), q = t ? mul(m, parseTransform(t)) : m, r = top ? s : this.style(e.p, s);
      if (SHAPES.has(e.t)) {
        const text = e.t === 'text' && this.line(e, {s: r, box: {w: this.width, h: this.height}}), ops = text ? text.ops : this.ops(e, {box: {w: this.width, h: this.height}});
        flatten(ops, q, p.clear(), bare ? 0.02 : 0.5);
        const width = bare !== true && r.stroke && r.stroke !== 'none' ? num(r.strokeWidth, 1, 1) : 0;
        let b = polyBox(p), w = (width / 2) * scaleOf(q) * (r.strokeLinejoin === 'round' || bare ? 1 : 1.5);
        if (text && text.parts.length) {
          const c = mapBox(q, textBox(text.parts, k * scaleOf(q)));
          if (bare) b = c;
          else grow(b, c[0], c[1]), grow(b, c[2], c[3]);
        } else if (bare === 'line' && width > 0 && ops.length) {
          const line = polyBox(this.outline(ops, {s: r, m: q, pathLength: e.p.pathLength && num(e.p.pathLength)}, width));
          grow(b, line[0], line[1]);
          grow(b, line[2], line[3]);
          w = 0;
        }
        if (b[2] >= b[0]) {
          grow(out, b[0] - w, b[1] - w);
          grow(out, b[2] + w, b[3] + w);
        }
      } else if (e.t === 'use') {
        const u = this.find(String(e.p.href || e.p.xlinkHref || '').slice(1));
        if (u) add(u, mul(q, [1, 0, 0, 1, num(e.p.x), num(e.p.y)]), r);
      } else if (this.layout.boxes.has(e)) {
        const b = mapBox(q, this.reach(this.layout.boxes.get(e)));
        grow(out, b[0], b[1]);
        grow(out, b[2], b[3]);
      } else if (e.t === 'svg' || e.t === 'image' || e.t === 'foreignObject') {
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

  /** Draws a plane that is seen in perspective: first on its own, then each pixel of the screen looks up what lies there. */
  tilted(p, st, view, draw) {
    const {pass} = st, {points, M} = p, B = back3(M), u = points.map((q) => q.u), v = points.map((q) => q.v), x = points.map((q) => q.x), y = points.map((q) => q.y);
    if (!B) return;
    const [u0, v0, u1, v1] = [Math.min(...u), Math.min(...v), Math.max(...u), Math.max(...v)], [gx, gy] = growth(M, points), top = 4 * this.scale;
    // as large as it is seen where it is nearest, within reason
    let kx = Math.min(Math.max(gx, gy / 4), top, 8192 / (u1 - u0)), ky = Math.min(Math.max(gy, gx / 4), top, 8192 / (v1 - v0));
    const less = Math.min(1, Math.sqrt((3 * this.w * this.h) / ((u1 - u0) * (v1 - v0) * kx * ky)));
    kx *= less;
    ky *= less;
    const X0 = Math.floor(u0 * kx) - 1, Y0 = Math.floor(v0 * ky) - 1, W = Math.ceil(u1 * kx) + 1 - X0, H = Math.ceil(v1 * ky) + 1 - Y0;
    const x0 = Math.max(view[0], Math.floor(Math.min(...x)) - 1), y0 = Math.max(view[1], Math.floor(Math.min(...y)) - 1), w = Math.min(view[2], Math.ceil(Math.max(...x)) + 1) - x0, h = Math.min(view[3], Math.ceil(Math.max(...y)) + 1) - y0;
    if (!(W > 0 && H > 0 && w > 0 && h > 0)) return;
    if (!p.seen) {
      const outer = this.log;
      this.log = [];
      const sub = new Pass(W, H, X0, Y0, this.segs), src = this.alloc(W, H);
      draw({pass: sub, m: [kx, 0, 0, ky, 0, 0], alpha: 1}, true);
      this.close(sub, src);
      for (const o of this.log.slice()) if (o !== src) this.give(o);
      const off = this.alloc(w, h);
      // from the pixels of the screen to those of the picture
      const [a, b, c, d, e, f, g, i, j] = B, k = [kx * a - X0 * g, kx * b - X0 * i, kx * c - X0 * j, ky * d - Y0 * g, ky * e - Y0 * i, ky * f - Y0 * j, g, i, j];
      for (const o of [2, 5, 8]) k[o] += k[o - 2] * x0 + k[o - 1] * y0;
      this.steps.push(['tilt', w, h, src, off, W, H, ...k]);
      this.give(src);
      outer.push(...this.log);
      this.log = outer;
      p.seen = this.image(pass, off, w, h, [1, 0, 0, 1, pass.ox - x0, pass.oy - y0], st.alpha);
    }
    const blend = p.parts ? 0 : BLEND[p.b.css.mixBlendMode] || 0, r = this.a.clear();
    if (blend) pass.begin();
    for (const [s, t] of [[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]]) r.add(s, t);
    r.end(true);
    pass.fill(pass.cover(r), p.seen, false);
    if (blend) pass.end(1, blend);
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
    const b = this.bounds(n, ID, st.s, true, scaleOf(st.m));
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
    const em = (v, size) => len(v, size, size) || 0;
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
    let at = 0, base = 0, sum = 0;
    for (let i = 0, j; i < list.length; i = j) {
      for (j = i + 1; j < list.length && list[j].x === undefined && list[j].y === undefined; ) j++;
      const chunk = list.slice(i, j), seen = inOrder([...chunk], rtl), anchor = chunk[0].s.textAnchor || 'start';
      let left = 0, on = 0;
      for (const q of seen) {
        q.font = {family: q.s.fontFamily, weight: q.s.fontWeight, italic: /italic|oblique/.test(q.s.fontStyle), size: size(q.s), rtl: rtl || q.level % 2 === 1, spacing: em(q.s.letterSpacing, size(q.s)), words: em(q.s.wordSpacing, size(q.s)), scale: st.m ? scaleOf(st.m) : 1, ...tune(q.s, em(q.s.letterSpacing, size(q.s)))};
        q.L = layout(q.w, q.font);
        this.missing(q.L);
        q.left = left;
        left += q.L.width;
      }
      for (const q of chunk) q.left += on += q.dx;
      const a = Math.min(...chunk.map((q) => q.left)), b = Math.max(...chunk.map((q) => q.left + q.L.width));
      sum += b - a;
      const move = (chunk[0].x ?? at) + chunk[0].dx - (anchor === 'middle' ? (a + b) / 2 : (anchor === 'end') !== rtl ? b : a);
      for (const q of chunk) {
        base = (q.y ?? base) + q.dy;
        const own = [], from = q.L.ops;
        for (let k = 0; k < from.length; ) {
          const op = from[k++];
          own.push(op);
          for (let c = op === 2 ? 3 : op === 3 ? 0 : 1; c > 0; c--) own.push(q.left + move + from[k++], base + from[k++]);
        }
        parts.push({ops: own, s: q.s, base, marks: q.L.marks, x: q.left + move, L: q.L, font: q.font});
        for (const v of own) ops.push(v);
      }
      at = (rtl ? a : b) + move;
    }
    return {ops, parts, width: sum};
  }

  text(n, st) {
    const {parts} = this.line(n, st), whole = parts.length && [st.s, ...parts.map((p) => p.s)].some((s) => refOf(s.fill) || refOf(s.stroke)) ? textBox(parts, scaleOf(st.m)) : undefined, seated = this.upright(st.m);
    const lines = (p, after) => p.s.decor && this.decorate({s: p.s, x0: p.x, x1: p.x + p.L.width, y: p.base, letters: p.font, words: [[p.L, p.x, p.base]], k: scaleOf(st.m)}, {...st, s: p.s, whole}, after);
    for (const p of parts) {
      lines(p);
      const ink = inked(num(p.s.fontSize, 16, 16) * scaleOf(st.m)), {m, ops} = seated && ink ? this.seat(st.m, p.base, p.ops, p.marks, seated) : {m: st.m, ops: p.ops};
      this.shape(ops, {...st, m, s: p.s, whole, ink});
      lines(p, true);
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

  /** The file of a picture or video; undefined while it is on its way. */
  fileOf(src) {
    try {
      return fileOf(src, this.publicDir);
    } catch (e) {
      if (!(e instanceof Waiting)) throw e;
      this.waits.push(e.ready);
      return undefined;
    }
  }
  /** Width and height of a picture file, or null. */
  pixels(src) {
    if (!src) return null;
    const file = this.fileOf(src);
    if (!file) return null;
    if (vector(file)) return fs.existsSync(file) ? drawing(file).size : null;
    const own = imageSize(file);
    if (own) return own;
    const m = media(file);
    return m && m.w ? [m.w, m.h] : null;
  }
  /** A picture inside a box; `spot` says which part of it when it does not fit. `src`: a file, or what a canvas shows. */
  picture(src, b, mode, st, spot, at, clear) {
    const ready = typeof src === 'object' && src, size = ready ? [ready.w, ready.h] : this.pixels(src), file = ready ? 'canvas' : this.fileOf(src);
    if (!file) return;
    if (!size) return this.warn(`No picture at ${String(src).slice(0, 80)}`);
    const [w, h] = size, film = at === undefined ? null : media(file), i = film && film.times ? frameAt(film.times, at) : 0;
    if (Number.isNaN(b.w)) b.w = Number.isNaN(b.h) ? w : (b.h * w) / h;
    if (Number.isNaN(b.h)) b.h = (b.w * h) / w;
    let sx = b.w / w, sy = b.h / h;
    if (mode === 'own') sx = sy = 1;
    else if (mode !== 'none') sx = sy = mode.includes('slice') ? Math.max(sx, sy) : Math.min(sx, sy);
    let [px, py] = position(spot || '50% 50%', b.w - w * sx, b.h - h * sy);
    if (spot !== undefined) {
      // in a page a picture lies on whole pixels
      const x = this.dot(b.x + px, 0), y = this.dot(b.y + py, 1);
      [sx, sy] = [(this.dot(b.x + px + w * sx, 0) - x) / w, (this.dot(b.y + py + h * sy, 1) - y) / h];
      [px, py] = [x - b.x, y - b.y];
    }
    const m = mul(st.m, [sx, 0, 0, sy, b.x + px, b.y + py]);
    if (!ready && vector(file)) {
      // its lines are drawn anew at every size; its names are its own
      const {n, moves} = drawing(file), {pass} = st, before = [this.ids, pass.clip];
      if (moves) this.warn(`${path.basename(file)} moves by itself: that is not drawn`);
      this.ids = new Map();
      this.collect([n]);
      this.clipRect(pass, st.m, b);
      this.svg({...n, p: {...n.p, x: undefined, y: undefined}}, {...st, m, s: {}, alpha: st.alpha ?? 1, box: {x: 0, y: 0, w, h}, lay: undefined, svg: false, rest: undefined});
      [this.ids, pass.clip] = before;
      return;
    }
    // reduced by whole steps first, so that a small copy of a large picture stays clean
    const hard = /^(pixelated|crisp-edges)$/.test(st.s?.imageRendering), k = hard ? 1 : Math.max(1, Math.floor(1 / Math.max(1e-6, scaleOf(m)))), key = `${file}*${k}*${film ? `${i}*${clear}` : ''}`;
    let t = ready ? null : this.files.get(key);
    if (!t) {
      // kept to the end of the frame: it may be asked for again
      const log = this.log;
      this.log = [];
      let off = this.alloc(w, h), W = w, H = h;
      if (ready) this.steps.push(['raw', w, h, off, this.data(ready.data), ready.clear || ready.solid ? 1 : 0]);
      else if (film) this.steps.push(['video', w, h, off, file, i, +seekTo(film.times, i).toFixed(6), [film.plain && (clear === 2 || film.w >= 1280 || film.h >= 720) ? 'setparams=colorspace=bt709' : '', film.filter].filter(Boolean).join(','), clear && film.alpha ? 1 : 0, clear && film.alpha ? film.decoder : '']);
      else this.steps.push(['load', w, h, off, file]);
      if (k > 1) {
        [W, H] = [Math.ceil(w / k), Math.ceil(h / k)];
        const to = this.alloc(W, H);
        this.steps.push(['shrink', W, H, off, to, w, h, k, k]);
        off = to;
      }
      this.log = log;
      t = {off, W, H};
      if (!ready) this.files.set(key, t);
    }
    const {pass} = st, back = mul([1 / k, 0, 0, 1 / k, 0, 0], inv(mul([1, 0, 0, 1, -pass.ox, -pass.oy], m)));
    const x0 = Math.max(0, -px / sx), y0 = Math.max(0, -py / sy);
    const edge = rectPath(x0, y0, Math.min(w, (b.w - px) / sx) - x0, Math.min(h, (b.h - py) / sy) - y0);
    pass.fill(pass.cover(flatten(edge, m, this.a.clear(), TOL)), this.image(pass, t.off, t.W, t.H, back, st.alpha ?? 1, hard ? 3 : 2), false);
  }

  /** A shape blurred by `sg` pixels of the picture; `box` holds it in its own units. */
  soft(ops, st, box, sg) {
    const pad = 3 * sg + 2, e = mapBox(st.m, box), v = this.view(st.pass);
    const r = [Math.max(v[0] - pad, e[0] - pad), Math.max(v[1] - pad, e[1] - pad), Math.min(v[2] + pad, e[2] + pad), Math.min(v[3] + pad, e[3] + pad)];
    if (!(r[2] > r[0] && r[3] > r[1])) return;
    const put = typeof ops === 'function' ? ops : (o) => this.shape(ops, o);
    if (!(sg > 0)) return put(st);
    const f = this.reduce(sg);
    this.offscreen(st, r, f, st.alpha, (o) => put({...o, ink: false}), (t, W, H) => this.blur(t, sg * f, sg * f, W, H));
  }

  missing(L) {
    if (L.missing) this.warn(`No letter ${L.missing} in the fonts of the film and of this computer: load one that has it`);
    if (L.colour) this.warn(`${L.colour} has colours in a browser: it is drawn as a plain sign`);
  }
}
