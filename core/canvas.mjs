/** A canvas that is drawn on with lines, letters and pictures: getContext('2d'). What a film's code draws is gathered with the means of the page
 *  (see Frame in svg.mjs) and becomes pixels when somebody looks: the page, a texture, or the code itself. */
import {spawnSync} from 'node:child_process';
import {gl} from '../native/build.mjs';
import {parseColor} from './color.mjs';
import {flatten, ID, inv, mul, parsePath, Poly, rectPath, roundPath, scaleOf} from './geom.mjs';
import {grow, inked, mapBox} from './html.mjs';
import {still} from './image.mjs';
import {DOMMatrix} from './matrix.mjs';
import {Grow, Pass} from './raster.mjs';
import {lose} from './remote.mjs';
import {BLEND, Frame, lutFor, vector} from './svg.mjs';
import {layout, tune} from './text.mjs';
import {len, longhands} from './values.mjs';

const TOL = 0.08, FINE = 0.05, TURN = 2 * Math.PI;
/** Ways to put something on what is there already, as numbers of the drawing program (see blend() and duff() in native/worker.rs). */
const {normal: _, 'plus-lighter': lighter, ...mixes} = BLEND;
const WAYS = {'source-over': 0, ...mixes, lighter, 'source-in': 17, 'source-out': 18, 'source-atop': 19, 'destination-over': 20, 'destination-in': 21, 'destination-out': 22, 'destination-atop': 23, xor: 24, copy: 25};
/** Those that change the canvas where nothing new is drawn as well. */
const WHOLE = new Set([17, 18, 21, 23, 25]);
const fault = (what, name) => new DOMException(what, name);
const real = (...v) => v.every((q) => Number.isFinite(+q));
/** What the canvases of the frame that is being made have to say to the one who renders the film. */
export const murmurs = new Set();

/* ------------------------------------------------------------------------------------------------------------------- lines */

const moved = (ops, m) => {
  const out = [];
  for (let i = 0; i < ops.length; ) {
    const op = ops[i++];
    out.push(op);
    for (let c = op === 2 ? 3 : op === 3 ? 0 : 1; c > 0; c--, i += 2) out.push(m[0] * ops[i] + m[2] * ops[i + 1] + m[4], m[1] * ops[i] + m[3] * ops[i + 1] + m[5]);
  }
  return out;
};
/** A path as it grows. Its points lie in the space of the matrix `m`; `via`: what new points go through on their way there. */
class Track {
  constructor() {
    this.clear();
  }
  clear() {
    this.ops = [];
    this.m = ID;
    this.via = null;
    /** Where the pen is, and where the part of the path that it is on has begun; null when there is none. */
    this.at = this.from = null;
  }
  put(x, y) {
    const {via: v} = this;
    return v ? [v[0] * x + v[2] * y + v[4], v[1] * x + v[3] * y + v[5]] : [x, y];
  }
  /** Where the pen is, in the words of the one who draws. */
  here() {
    if (!this.at || !this.via) return this.at;
    const v = inv(this.via), [x, y] = this.at;
    return [v[0] * x + v[2] * y + v[4], v[1] * x + v[3] * y + v[5]];
  }
  move(x, y) {
    this.at = this.from = this.put(x, y);
    this.ops.push(0, ...this.at);
  }
  line(x, y) {
    if (!this.at) return this.move(x, y);
    this.at = this.put(x, y);
    this.ops.push(1, ...this.at);
  }
  curve(a, b, c, d, x, y) {
    if (!this.at) this.move(a, b);
    this.at = this.put(x, y);
    this.ops.push(2, ...this.put(a, b), ...this.put(c, d), ...this.at);
  }
  close() {
    if (!this.at) return;
    this.ops.push(3);
    this.at = this.from;
  }
  /** Whole parts, each with its own beginning. */
  add(ops) {
    if (!ops.length) return;
    const own = this.via ? moved(ops, this.via) : ops;
    for (const v of own) this.ops.push(v);
    let from = null, at = null;
    for (let i = 0; i < own.length; ) {
      const op = own[i++];
      if (op === 3) at = from;
      else {
        i += op === 2 ? 4 : 0;
        at = [own[i], own[i + 1]];
        if (op === 0) from = at;
        i += 2;
      }
    }
    [this.at, this.from] = [at, from];
  }
}
/** The functions that draw a path. `road()` gives the path that they go on. */
const Pen = (Base) => class extends Base {
  moveTo(x, y) { if (real(x, y)) this.road().move(+x, +y); }
  lineTo(x, y) { if (real(x, y)) this.road().line(+x, +y); }
  closePath() { this.road().close(); }
  bezierCurveTo(a, b, c, d, x, y) { if (real(a, b, c, d, x, y)) this.road().curve(+a, +b, +c, +d, +x, +y); }
  quadraticCurveTo(a, b, x, y) {
    if (!real(a, b, x, y)) return;
    const p = this.road();
    if (!p.at) p.move(+a, +b);
    const [u, v] = p.here();
    p.curve(u + (2 / 3) * (a - u), v + (2 / 3) * (b - v), +x + (2 / 3) * (a - x), +y + (2 / 3) * (b - y), +x, +y);
  }
  rect(x, y, w, h) {
    if (!real(x, y, w, h)) return;
    [x, y, w, h] = [+x, +y, +w, +h];
    this.road().add([0, x, y, 1, x + w, y, 1, x + w, y + h, 1, x, y + h, 3]);
  }
  roundRect(x, y, w, h, radii = 0) {
    if (!real(x, y, w, h)) return;
    const given = (Array.isArray(radii) || (typeof radii === 'object' && radii?.[Symbol.iterator]) ? [...radii] : [radii]).map((r) => (typeof r === 'object' && r ? [r.x ?? 0, r.y ?? 0] : [+r, +r]));
    if (!given.length || given.length > 4) throw new RangeError(`${given.length} radii provided. Between one and four radii are necessary.`);
    if (given.some(([a, b]) => a < 0 || b < 0)) throw new RangeError('Radius value is negative.');
    if (!given.flat().every(Number.isFinite)) return;
    [x, y, w, h] = [+x, +y, +w, +h];
    const [a, b = a, c = a, d = b] = given;
    let r = [a, b, c, d];
    // a box that is drawn from the right or from below has its corners the other way round
    if (w < 0) [x, w, r] = [x + w, -w, [r[1], r[0], r[3], r[2]]];
    if (h < 0) [y, h, r] = [y + h, -h, [r[3], r[2], r[1], r[0]]];
    const f = Math.min(1, w / (r[0][0] + r[1][0] || 1e-9), w / (r[3][0] + r[2][0] || 1e-9), h / (r[0][1] + r[3][1] || 1e-9), h / (r[1][1] + r[2][1] || 1e-9));
    const p = this.road();
    p.add(roundPath(x, y, w, h, r.map(([u, v]) => [u * f, v * f])));
    p.move(x, y);
  }
  ellipse(x, y, rx, ry, turn, a, b, back = false) {
    if (!real(x, y, rx, ry, turn, a, b)) return;
    [x, y, rx, ry, turn, a, b] = [+x, +y, +rx, +ry, +turn, +a, +b];
    if (rx < 0 || ry < 0) throw fault(`The ${rx < 0 ? 'major-axis' : 'minor-axis'} radius provided (${rx < 0 ? rx : ry}) is negative.`, 'IndexSizeError');
    const full = back ? a - b >= TURN : b - a >= TURN;
    let way = full ? (back ? -TURN : TURN) : (b - a) % TURN;
    if (!full && !back && way < 0) way += TURN;
    if (!full && back && way > 0) way -= TURN;
    const p = this.road(), c = Math.cos(turn), s = Math.sin(turn), at = (u, v) => [x + c * rx * u - s * ry * v, y + s * rx * u + c * ry * v], n = Math.max(1, Math.ceil(Math.abs(way) / (Math.PI / 2) - 1e-9)), d = way / n, k = (4 / 3) * Math.tan(d / 4);
    p.line(...at(Math.cos(a), Math.sin(a)));
    if (way) for (let i = 0; i < n; i++) {
      const [p0, p1] = [a + i * d, a + (i + 1) * d], [c0, s0, c1, s1] = [Math.cos(p0), Math.sin(p0), Math.cos(p1), Math.sin(p1)];
      p.curve(...at(c0 - k * s0, s0 + k * c0), ...at(c1 + k * s1, s1 - k * c1), ...at(c1, s1));
    }
  }
  arc(x, y, r, a, b, back = false) {
    if (!real(x, y, r, a, b)) return;
    if (r < 0) throw fault(`The radius provided (${r}) is negative.`, 'IndexSizeError');
    this.ellipse(x, y, r, r, 0, a, b, back);
  }
  arcTo(a, b, c, d, r) {
    if (!real(a, b, c, d, r)) return;
    if (r < 0) throw fault(`The radius provided (${r}) is negative.`, 'IndexSizeError');
    [a, b, c, d, r] = [+a, +b, +c, +d, +r];
    const p = this.road();
    if (!p.at) p.move(a, b);
    const [x, y] = p.here(), u = [x - a, y - b], v = [c - a, d - b], lu = Math.hypot(...u), lv = Math.hypot(...v), across = u[0] * v[1] - u[1] * v[0];
    if (!r || !lu || !lv || Math.abs(across) < 1e-9 * lu * lv) return p.line(a, b);
    const cos = (u[0] * v[0] + u[1] * v[1]) / (lu * lv), away = r / Math.tan(Math.acos(Math.max(-1, Math.min(1, cos))) / 2), s = [a + (u[0] / lu) * away, b + (u[1] / lu) * away], e = [a + (v[0] / lv) * away, b + (v[1] / lv) * away];
    // the middle lies beside the first line, on the side of the second one
    const side = across > 0 ? 1 : -1, m = [s[0] - (side * r * u[1]) / lu, s[1] + (side * r * u[0]) / lu];
    this.arc(...m, r, Math.atan2(s[1] - m[1], s[0] - m[0]), Math.atan2(e[1] - m[1], e[0] - m[0]), side > 0);
  }
};
export class Path2D extends Pen(Object) {
  constructor(from) {
    super();
    Object.defineProperty(this, 'track', {value: new Track()});
    if (from instanceof Path2D) this.track.add(from.track.ops);
    else if (from !== undefined) this.track.add(parsePath(String(from)));
  }
  road() { return this.track; }
  addPath(path, m) { this.track.add(m ? moved(path.track.ops, new DOMMatrix(m).flat) : path.track.ops); }
}
const polyBox = (p) => {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.n; i++) grow(b, p.x[i], p.y[i]);
  return b[2] >= b[0] ? b : null;
};
/** Whether a point lies in a shape. */
function holds(p, x, y, evenodd) {
  let n = 0;
  for (let k = 0, s = 0; k < p.ends.length; s = p.ends[k++]) for (let i = s, j = p.ends[k] - 1; i < p.ends[k]; j = i++) {
    const [ax, ay, bx, by] = [p.x[j], p.y[j], p.x[i], p.y[i]], on = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (Math.abs(on) < 1e-9 && Math.min(ax, bx) <= x && x <= Math.max(ax, bx) && Math.min(ay, by) <= y && y <= Math.max(ay, by)) return true;
    if (ay <= y !== by <= y && on > 0 === by > ay) n += by > ay ? 1 : -1;
  }
  return evenodd ? (n & 1) === 1 : n !== 0;
}

/* ------------------------------------------------------------------------------------------------------------------ paints */

/** A colour of the code; a canvas knows neither a parent's nor a page's. */
const tint = (s) => (/^\s*transparent\s*$/i.test(s) ? [0, 0, 0, 0] : /^\s*currentcolor\s*$/i.test(s) ? [0, 0, 0, 1] : parseColor(String(s).trim()));
const spell = ([r, g, b, a]) => {
  const v = [r, g, b].map((q) => Math.round(q * 255));
  return a >= 1 ? `#${v.map((q) => q.toString(16).padStart(2, '0')).join('')}` : `rgba(${v.join(', ')}, ${+a.toFixed(3)})`;
};
export class CanvasGradient {
  constructor(kind, v) {
    Object.defineProperties(this, {kind: {value: kind}, v: {value: v}, stops: {value: []}});
  }
  addColorStop(at, color) {
    if (!(at >= 0 && at <= 1)) throw Number.isFinite(+at) ? fault(`The provided value (${at}) is outside the range (0.0, 1.0).`, 'IndexSizeError') : new TypeError('The provided double value is non-finite.');
    const c = tint(String(color));
    if (!c) throw fault(`The value provided ('${color}') could not be parsed as a color.`, 'SyntaxError');
    let i = this.stops.length;
    while (i && this.stops[i - 1][0] > at) i--;
    this.stops.splice(i, 0, [+at, ...c]);
  }
  /** As a paint of a picture (see paint_at() in native/worker.rs). */
  paint(f, st, alpha) {
    const {kind, v, stops} = this, {pass, m} = st;
    if (!stops.length) return null;
    if (kind === 'linear') return v[0] === v[2] && v[1] === v[3] ? null : f.gradient(st, stops, alpha, m, v);
    if (kind === 'conic') return f.gradient(st, stops, alpha, mul(m, [1, 0, 0, 1, v[1], v[2]]), null, {turn: (((v[0] / TURN + 0.25) % 1) + 1) % 1});
    const [x, y, r, x1, y1, r1] = v;
    if (x === x1 && y === y1 && r === r1) return null;
    const i = inv(mul([1, 0, 0, 1, -pass.ox, -pass.oy], mul(m, [1, 0, 0, 1, x, y])));
    return {index: pass.paint([5, x1 - x, y1 - y, r, alpha, i[0], i[2], i[4], i[1], i[3], i[5], r1 - r, 0, f.lut(lutFor(stops)), 0]), opaque: false};
  }
}
export class CanvasPattern {
  constructor(what, beyond) {
    Object.defineProperties(this, {what: {value: what}, beyond: {value: beyond}, m: {value: ID, writable: true}});
  }
  setTransform(m) { this.m = new DOMMatrix(m).flat; }
  paint(f, st, alpha) {
    const {pass} = st, {w, h} = this.what, m = mul([1, 0, 0, 1, -pass.ox, -pass.oy], mul(st.m, this.m)), [k, more] = care(st.smooth, scaleOf(m), w, h), t = f.still(this.what, k);
    return {index: f.image(pass, t.off, t.w, t.h, mul([t.w / w, 0, 0, t.h / h, 0, 0], inv(m)), alpha, this.beyond + more), opaque: false};
  }
}

/* ------------------------------------------------------------------------------------------------- what is on its way to be pixels */

/** A frame for a canvas: what is drawn is an `item` {draw(f, st), box(m)}, `st.m` being how the canvas lies in the picture that is made. */
class Sheet extends Frame {
  constructor(w, h, dir, into) {
    super(w, h, 1, dir, into);
    this.stills = new Map();
  }
  // letters stand on whole rows of pixels at any size
  upright(m) { return m[1] || m[2] ? 0 : 1; }
  paintOf(v, st, alpha, ops, box) { return v?.paint ? v.paint(this, st, alpha) : super.paintOf(v, st, alpha, ops, box); }
  content(n, st) { return n.item ? n.item.draw(this, st) : super.content(n, st); }
  bounds(n, m, ...more) { return n.item ? n.item.box(m) : super.bounds(n, m, ...more); }
  /** A picture {data, w, h, clear: its colours are multiplied} in the pool, for as long as this lasts; `k` times smaller. */
  still(p, k = 1) {
    if (k > 1) {
      const key = `${k}*${this.still(p).off}`, had = this.stills.get(key), [W, H] = [Math.floor(p.w / k), Math.floor(p.h / k)];
      if (had) return had;
      const {log} = this, {off} = this.still(p);
      this.log = [];
      const t = {off: this.alloc(W, H), w: W, h: H};
      this.steps.push(['shrink', W, H, off, t.off, p.w, p.h, k, k]);
      this.log = log;
      this.stills.set(key, t);
      return t;
    }
    let t = this.stills.get(p.data);
    if (!t) {
      const {log} = this;
      this.log = [];
      t = {off: this.alloc(p.w, p.h), w: p.w, h: p.h};
      this.steps.push(['raw', p.w, p.h, t.off, this.data(p.data), p.clear ? 1 : 0]);
      this.log = log;
      this.stills.set(p.data, t);
    }
    return t;
  }
}
/** How a picture is brought to its size by `soft`, one of a canvas's three qualities or nothing: [how much smaller it is made first, what is added
 *  to `beyond` in texel() of native/worker.rs]. */
const care = (soft, scale, w, h) => {
  if (!soft) return [1, 8];
  if (soft === 'low') return [1, 0];
  return scale < 1 ? [2 ** Math.max(0, Math.min(Math.floor(-Math.log2(Math.max(1e-6, scale))), Math.floor(Math.log2(Math.min(w, h))))), 0] : [1, soft === 'high' && scale > 1.001 ? 16 : 0];
};
/** Lines and letters. `gm`: the matrix of the points, `m`: that of the paint and of the pen; `pen`: how a line is drawn, or null to fill. */
class Shape {
  constructor(o) {
    Object.assign(this, o);
  }
  poly(f, st, own = this.ops, G = mul(st.m, this.gm)) {
    const {pen, m, gm, evenodd} = this;
    if (!pen) return flatten(own, G, f.a.clear(), TOL, FINE);
    return f.outline(gm === m ? own : moved(own, mul(inv(m), gm)), {m: mul(G, mul(inv(gm), m)), s: pen}, pen.width);
  }
  draw(f, st) {
    const {style, alpha, text, evenodd, pen, smooth} = this, P = mul(st.m, this.m), paint = f.paint(style, {...st, m: P, smooth}, alpha * (st.alpha ?? 1), this.ops);
    if (!paint) return;
    let {ops} = this, G = mul(st.m, this.gm), ink = 0;
    if (text) {
      ink = inked(text.size * scaleOf(G)) && paint.ink;
      if (ink && f.upright(G)) ({m: G, ops} = f.seat(G, text.base, ops, text.marks, 1));
    }
    st.pass.fill(st.pass.cover(this.poly(f, st, ops, G), !pen && evenodd), paint.index, paint.opaque, ink);
  }
  box(m) {
    const f = {a: new Poly(), b: new Poly(), d: new Poly(), outline: Frame.prototype.outline};
    return polyBox(this.poly(f, {m}));
  }
}
/** A picture: the part `s` of it goes to the rectangle `d`. */
class Print {
  constructor(o) {
    Object.assign(this, o);
  }
  draw(f, st) {
    const {what, s, d, smooth} = this, {pass} = st, alpha = this.alpha * (st.alpha ?? 1), kx = d[2] / s[2], ky = d[3] / s[3], M = mul(mul(st.m, this.m), [kx, 0, 0, ky, d[0], d[1]]), [w, h] = [s[2], s[3]];
    if (what.file) {
      const own = mul(mul(st.m, this.m), ID), before = pass.clip, [W, H] = f.pixels(what.file) ?? [0, 0];
      f.clipRect(pass, own, {x: d[0], y: d[1], w: d[2], h: d[3]});
      f.picture(what.file, {x: d[0] - s[0] * kx, y: d[1] - s[1] * ky, w: W * kx * (what.w / W), h: H * ky * (what.h / H)}, 'none', {...st, m: own, s: {}, alpha});
      pass.clip = before;
      return;
    }
    // only the part that is meant may be seen at its edges
    const x = Math.max(0, Math.floor(s[0])), y = Math.max(0, Math.floor(s[1])), r = Math.min(what.w, Math.ceil(s[0] + w)), b = Math.min(what.h, Math.ceil(s[1] + h)), part = x || y || r < what.w || b < what.h ? cropped(what, x, y, r - x, b - y) : what;
    if (!(part.w > 0 && part.h > 0)) return;
    const [k, more] = care(smooth, scaleOf(M), part.w, part.h), t = f.still(part, k), back = mul([t.w / part.w, 0, 0, t.h / part.h, ((s[0] - x) * t.w) / part.w, ((s[1] - y) * t.h) / part.h], inv(mul([1, 0, 0, 1, -pass.ox, -pass.oy], M)));
    pass.fill(pass.cover(flatten(rectPath(0, 0, w, h), M, f.a.clear(), TOL)), f.image(pass, t.off, t.w, t.h, back, alpha, 2 + more), false);
  }
  box(m) {
    const {d} = this;
    return mapBox(mul(m, this.m), [Math.min(d[0], d[0] + d[2]), Math.min(d[1], d[1] + d[3]), Math.max(d[0], d[0] + d[2]), Math.max(d[1], d[1] + d[3])]);
  }
}
const parts = new WeakMap();
function cropped(p, x, y, w, h) {
  let all = parts.get(p.data);
  if (!all) parts.set(p.data, (all = new Map()));
  const key = `${x},${y},${w},${h}`;
  let out = all.get(key);
  if (out || !(w > 0 && h > 0)) return out ?? {w, h};
  out = {data: new Uint8Array(4 * w * h), w, h, clear: p.clear};
  const from = new Uint8Array(p.data.buffer, p.data.byteOffset, p.data.length);
  for (let j = 0; j < h; j++) out.data.set(from.subarray(4 * ((y + j) * p.w + x), 4 * ((y + j) * p.w + x + w)), 4 * j * w);
  if (all.size > 500) all.clear();
  all.set(key, out);
  return out;
}

/* ----------------------------------------------------------------------------------------------------------------- letters */

const oneOf = (...all) => (v) => (all.includes(String(v)) ? String(v) : undefined), positive = (v) => (+v > 0 && Number.isFinite(+v) ? +v : undefined), number = (v) => (Number.isFinite(+v) ? +v : undefined), length = (v) => (len(String(v), 16, 16) === undefined ? undefined : String(v));
const colour = (v) => {
  if (v instanceof CanvasGradient || v instanceof CanvasPattern) return v;
  const c = tint(String(v));
  return c ? spell(c) : undefined;
};
const letters = (v) => {
  const s = longhands({font: String(v)});
  return s.fontFamily && len(s.fontSize, 16, 16) >= 0 ? String(v) : undefined;
};
/** What can be set: how it begins, and what is taken of a new value; undefined: it stays as it was. */
const SET = {
  fillStyle: ['#000000', colour], strokeStyle: ['#000000', colour], globalAlpha: [1, (v) => (+v >= 0 && +v <= 1 ? +v : undefined)], globalCompositeOperation: ['source-over', (v) => (String(v) in WAYS ? String(v) : undefined)],
  lineWidth: [1, positive], lineCap: ['butt', oneOf('butt', 'round', 'square')], lineJoin: ['miter', oneOf('miter', 'round', 'bevel')], miterLimit: [10, positive], lineDashOffset: [0, number],
  shadowBlur: [0, (v) => (+v >= 0 && Number.isFinite(+v) ? +v : undefined)], shadowColor: ['rgba(0, 0, 0, 0)', (v) => (typeof v === 'object' ? undefined : colour(v))], shadowOffsetX: [0, number], shadowOffsetY: [0, number], filter: ['none', (v) => String(v || 'none')],
  imageSmoothingEnabled: [true, (v) => !!v], imageSmoothingQuality: ['low', oneOf('low', 'medium', 'high')],
  font: ['10px sans-serif', letters], textAlign: ['start', oneOf('start', 'end', 'left', 'right', 'center')], textBaseline: ['alphabetic', oneOf('top', 'hanging', 'middle', 'alphabetic', 'ideographic', 'bottom')], direction: ['inherit', oneOf('ltr', 'rtl', 'inherit')],
  letterSpacing: ['0px', length], wordSpacing: ['0px', length], fontKerning: ['auto', oneOf('auto', 'normal', 'none')], fontStretch: ['normal', oneOf('ultra-condensed', 'extra-condensed', 'condensed', 'semi-condensed', 'normal', 'semi-expanded', 'expanded', 'extra-expanded', 'ultra-expanded')],
  fontVariantCaps: ['normal', oneOf('normal', 'small-caps', 'all-small-caps', 'petite-caps', 'all-petite-caps', 'unicase', 'titling-caps')], textRendering: ['auto', oneOf('auto', 'optimizeSpeed', 'optimizeLegibility', 'geometricPrecision')], lang: ['inherit', String],
};
const FIRST = {m: ID, clip: null, dash: [], ...Object.fromEntries(Object.entries(SET).map(([k, [v]]) => [k, v]))};
const bases = new WeakMap();
/** How far the baselines of a font lie above the one that its letters stand on, for letters of size 1. */
function baselines(font) {
  let v = bases.get(font);
  if (!v) {
    const t = font.face?.referenceTable('OS/2'), d = t?.length >= 72 ? new DataView(t.buffer, t.byteOffset, t.byteLength) : null;
    let [up, down] = d ? [d.getInt16(68), -d.getInt16(70)] : [0, 0];
    if (!(up > 0 && up + down > 0)) [up, down] = [font.ascent, font.descent];
    // the middle of a letter's square, whatever its font says of its height
    const top = up / (up + down);
    bases.set(font, (v = {top, bottom: top - 1, middle: top - 0.5, hanging: 0.8 * font.ascent, ideographic: -font.descent, alphabetic: 0}));
  }
  return v;
}

/* -------------------------------------------------------------------------------------------------------------- the context */

let native = null;
const VIEW = 1e5;
export class CanvasRenderingContext2D extends Pen(Object) {
  /** `at`: {dir: where files lie, ready(): the fonts of the film are known, rtl(canvas): it stands in a text from right to left, changes(): grows with every change
   *  of an element, picture(q): {data, w, h, clear} or {file, w, h} of what can be drawn}. */
  constructor(canvas, wish, at) {
    super();
    const own = {w: -1, h: -1, wish: {alpha: true, colorSpace: 'srgb', desynchronized: false, willReadFrequently: false, ...wish}, at, looked: -1, s: FIRST, stack: [], path: new Track(), sheet: null, pass: null, main: 0, bits: null, straight: null, store: {data: new Grow(Uint8Array, 1 << 12), segs: new Grow(Int16Array, 5 << 9)}};
    Object.defineProperty(this, 'own', {value: own});
    Object.defineProperty(this, 'canvas', {value: canvas, enumerable: true});
  }
  /** The size of the canvas; a new one empties it. */
  fit() {
    const o = this.own, now = o.at.changes();
    if (now === o.looked) return o.w > 0 && o.h > 0;
    o.looked = now;
    const w = this.canvas.width | 0, h = this.canvas.height | 0;
    if (w !== o.w || h !== o.h) {
      const first = o.w < 0;
      Object.assign(o, {w, h});
      if (first) this.wipe();
      else this.reset();
    }
    return w > 0 && h > 0;
  }
  wipe() {
    const o = this.own;
    o.sheet = o.pass = o.bits = o.straight = null;
    if (!o.wish.alpha && o.w > 0 && o.h > 0) {
      o.bits = new Uint8Array(4 * o.w * o.h);
      new Uint32Array(o.bits.buffer).fill(0xff000000);
    }
  }
  reset() {
    const o = this.own;
    this.wipe();
    o.s = FIRST;
    o.stack = [];
    o.path.clear();
  }
  /** What is being drawn on: everything since the last look. */
  begin() {
    const o = this.own;
    if (!this.fit()) return null;
    if (o.pass?.cmds.n > 1 << 22) this.flush();
    if (!o.sheet) {
      const {w, h} = o, f = (o.sheet = new Sheet(w, h, o.at.dir(), o.store));
      o.main = f.alloc(w, h);
      o.pass = new Pass(w, h, 0, 0, f.segs);
      if (o.bits) {
        const t = f.still({data: o.bits, w, h, clear: true});
        o.pass.fill(o.pass.cover(flatten(rectPath(0, 0, w, h), ID, f.a.clear())), f.image(o.pass, t.off, w, h, ID, 1, 3), false);
      }
    }
    o.straight = null;
    return o.sheet;
  }
  /** Makes pixels of it: {data: four bytes for each, colours multiplied}. */
  flush() {
    const o = this.own, {sheet: f, pass, w, h} = o;
    if (!f) return;
    o.sheet = o.pass = null;
    const from = performance.now();
    f.close(pass, o.main);
    const {head, blob} = f.message(o.main), out = new Uint8Array(4 * w * h);
    native ??= gl();
    native.paint(JSON.stringify(head), blob, out);
    if (!o.wish.alpha) for (let i = 3; i < out.length; i += 4) out[i] = 255;
    o.bits = out;
    for (const t of f.warnings) murmurs.add(t);
    // a browser would do this beside the code
    lose(performance.now() - from);
  }
  /** What the canvas shows, or null when it is empty. */
  show() {
    const o = this.own;
    if (!this.fit()) return null;
    this.flush();
    return o.bits && {data: o.bits, w: o.w, h: o.h};
  }
  /** Its pixels as pictures have them: colours not multiplied. */
  pixels() {
    const o = this.own, q = this.show();
    if (!q) return new Uint8ClampedArray(4 * Math.max(0, o.w) * Math.max(0, o.h));
    if (!o.straight) {
      const d = (o.straight = new Uint8ClampedArray(q.data));
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] % 255) for (let c = 0; c < 3; c++) d[i + c] = Math.round((d[i + c] * 255) / d[i + 3]);
    }
    return o.straight;
  }

  /* the state */
  get s() { return this.own.s; }
  set(more) { this.own.s = {...this.own.s, ...more}; }
  save() { this.own.stack.push(this.own.s); }
  restore() { this.own.s = this.own.stack.pop() ?? this.own.s; }
  getContextAttributes() { return {...this.own.wish}; }
  isContextLost() { return false; }
  setLineDash(l) {
    const d = [...l].map(Number);
    if (d.every((v) => v >= 0 && Number.isFinite(v))) this.set({dash: d.length % 2 ? [...d, ...d] : d});
  }
  getLineDash() { return this.s.dash.slice(); }
  to(m) { if (m.every(Number.isFinite)) this.set({m}); }
  scale(x, y) { this.to(mul(this.s.m, [+x, 0, 0, +y, 0, 0])); }
  rotate(a) { this.to(mul(this.s.m, [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0])); }
  translate(x, y) { this.to(mul(this.s.m, [1, 0, 0, 1, +x, +y])); }
  transform(...m) { this.to(mul(this.s.m, m.map(Number))); }
  setTransform(...m) { this.to(m.length > 1 ? m.map(Number) : new DOMMatrix(m[0]).flat); }
  resetTransform() { this.set({m: ID}); }
  getTransform() { return new DOMMatrix(this.s.m); }

  /* paths */
  road() {
    const {path: p, s: {m}} = this.own;
    if (!p.ops.length) [p.m, p.via] = [m, null];
    else if (!p.via && p.m !== m) {
      // the pen now goes by another matrix: from here on all points are those of the canvas
      const v = p.m, on = (q) => q && [v[0] * q[0] + v[2] * q[1] + v[4], v[1] * q[0] + v[3] * q[1] + v[5]];
      Object.assign(p, {ops: moved(p.ops, v), at: on(p.at), from: on(p.from), m: ID, via: m});
    } else if (p.via) p.via = m;
    return p;
  }
  beginPath() { this.own.path.clear(); }
  /** What a function was given: (path?, rule?) as {ops, gm, evenodd}. */
  given(a, b) {
    const own = a instanceof Path2D, {path} = this.own;
    return {ops: own ? a.track.ops : path.ops.slice(), gm: own ? this.s.m : path.m, evenodd: (own ? b : a) === 'evenodd'};
  }
  pen() {
    const {s} = this;
    return {width: s.lineWidth, strokeLinecap: s.lineCap, strokeLinejoin: s.lineJoin, strokeMiterlimit: s.miterLimit, strokeDasharray: s.dash.some((v) => v > 0) ? s.dash : 'none', strokeDashoffset: s.lineDashOffset};
  }
  /** How well pictures are brought to another size. */
  get soft() { return this.s.imageSmoothingEnabled && this.s.imageSmoothingQuality; }
  /** True when nothing drawn now could be seen. */
  get flat() {
    const {m} = this.s;
    return !(Math.abs(m[0] * m[3] - m[1] * m[2]) > 1e-12);
  }
  fill(a, b) {
    const {s} = this;
    this.lay(new Shape({...this.given(a, b), m: s.m, style: s.fillStyle, alpha: s.globalAlpha, smooth: this.soft}));
  }
  stroke(a) {
    const {s} = this;
    if (!this.flat) this.lay(new Shape({...this.given(a), m: s.m, pen: this.pen(), style: s.strokeStyle, alpha: s.globalAlpha, smooth: this.soft}));
  }
  clip(a, b) {
    const {ops, gm, evenodd} = this.given(a, b);
    this.set({clip: {ops, gm, evenodd, up: this.s.clip, pass: null, index: 0}});
  }
  isPointInPath(a, b, c, d) {
    const own = a instanceof Path2D, [x, y, rule] = own ? [b, c, d] : [a, b, c], q = this.given(own ? a : rule, rule);
    return real(x, y) && holds(flatten(q.ops, q.gm, new Poly(), 0.01), +x, +y, rule === 'evenodd');
  }
  isPointInStroke(a, b, c) {
    const own = a instanceof Path2D, [x, y] = own ? [b, c] : [a, b], shape = new Shape({...this.given(own ? a : undefined), m: this.s.m, pen: this.pen()});
    return real(x, y) && !this.flat && holds(shape.poly({a: new Poly(), b: new Poly(), d: new Poly(), outline: Frame.prototype.outline}, {m: ID}), +x, +y, false);
  }
  box(x, y, w, h, more) {
    if (!real(x, y, w, h)) return;
    const {s} = this;
    [x, y, w, h] = [+x, +y, +w, +h];
    this.lay(new Shape({ops: more.pen && (!w || !h) ? [0, x, y, 1, x + w, y + h, ...(w || h ? [] : [3])] : [0, x, y, 1, x + w, y, 1, x + w, y + h, 1, x, y + h, 3], gm: s.m, m: s.m, alpha: s.globalAlpha, smooth: this.soft, ...more}));
  }
  /** True when a rectangle hides all that is there. */
  over(x, y, w, h) {
    const {s, own: o} = this, q = mapBox(s.m, [Math.min(x, x + w), Math.min(y, y + h), Math.max(x, x + w), Math.max(y, y + h)]);
    return !s.clip && ((!s.m[1] && !s.m[2]) || (!s.m[0] && !s.m[3])) && q[0] <= 0 && q[1] <= 0 && q[2] >= o.w && q[3] >= o.h;
  }
  fillRect(x, y, w, h) {
    const {s} = this;
    if (typeof s.fillStyle === 'string' && s.fillStyle[0] === '#' && s.globalAlpha === 1 && /^(source-over|copy)$/.test(s.globalCompositeOperation) && s.filter === 'none' && real(x, y, w, h) && this.fit() && this.over(+x, +y, +w, +h)) this.wipe();
    if (w && h) this.box(x, y, w, h, {style: s.fillStyle});
  }
  strokeRect(x, y, w, h) { if (!this.flat && (w || h)) this.box(x, y, w, h, {pen: this.pen(), style: this.s.strokeStyle}); }
  clearRect(x, y, w, h) {
    if (!real(x, y, w, h) || !this.fit()) return;
    if (this.over(+x, +y, +w, +h)) return this.wipe();
    const {s, own: o} = this;
    if (!o.bits && !o.sheet) return;
    o.s = {...FIRST, m: s.m, clip: s.clip, globalCompositeOperation: 'destination-out'};
    if (w && h) this.box(x, y, w, h, {style: '#000'});
    o.s = s;
  }

  /* pictures */
  drawImage(what, ...a) {
    if (![2, 4, 8].includes(a.length)) throw new TypeError(`Failed to execute 'drawImage' on 'CanvasRenderingContext2D': Valid arities are: [3, 5, 9], but ${a.length + 1} arguments provided.`);
    if (!real(...a)) return;
    const q = what === this.canvas ? this.self() : this.own.at.picture(what), {s} = this;
    if (!q) return;
    const {w, h} = q;
    a = a.map(Number);
    let [sx, sy, sw, sh, dx, dy, dw, dh] = a.length === 2 ? [0, 0, w, h, a[0], a[1], w, h] : a.length === 4 ? [0, 0, w, h, ...a] : a;
    if (!sw || !sh || !dw || !dh) return;
    if (sw < 0) [sx, sw] = [sx + sw, -sw];
    if (sh < 0) [sy, sh] = [sy + sh, -sh];
    if (dw < 0) [dx, dw] = [dx + dw, -dw];
    if (dh < 0) [dy, dh] = [dy + dh, -dh];
    // what lies beside the picture is not drawn
    const x0 = Math.max(0, sx), y0 = Math.max(0, sy), x1 = Math.min(w, sx + sw), y1 = Math.min(h, sy + sh);
    if (!(x1 > x0 && y1 > y0)) return;
    this.lay(new Print({what: q, s: [x0, y0, x1 - x0, y1 - y0], d: [dx + ((x0 - sx) * dw) / sw, dy + ((y0 - sy) * dh) / sh, ((x1 - x0) * dw) / sw, ((y1 - y0) * dh) / sh], m: s.m, alpha: s.globalAlpha, smooth: this.soft}));
  }
  self() {
    const q = this.show();
    return q && {...q, clear: true};
  }
  createLinearGradient(...v) { return this.shade('linear', v, 4); }
  createRadialGradient(...v) {
    if (v[2] < 0 || v[5] < 0) throw fault(`The ${v[2] < 0 ? 'r0' : 'r1'} provided (${v[2] < 0 ? v[2] : v[5]}) is less than 0.`, 'IndexSizeError');
    return this.shade('radial', v, 6);
  }
  createConicGradient(...v) { return this.shade('conic', v, 3); }
  shade(kind, v, n) {
    if (v.length < n || !real(...v.slice(0, n))) throw new TypeError(v.length < n ? `${n} arguments required, but only ${v.length} present.` : 'The provided double value is non-finite.');
    return new CanvasGradient(kind, v.slice(0, n).map(Number));
  }
  createPattern(what, how) {
    const beyond = {repeat: 1, '': 1, null: 1, 'repeat-x': 4, 'repeat-y': 5, 'no-repeat': 0}[how];
    if (beyond === undefined) throw fault(`The provided type ('${how}') is not one of 'repeat', 'no-repeat', 'repeat-x', or 'repeat-y'.`, 'SyntaxError');
    let q = what === this.canvas ? this.self() : this.own.at.picture(what);
    if (!q) return null;
    if (q.file) q = raster(q, this.own.at.dir());
    return new CanvasPattern(q, beyond);
  }
  createImageData(w, h) { return typeof w === 'object' ? new this.own.at.ImageData(w.width, w.height) : new this.own.at.ImageData(Math.abs(Math.trunc(w)), Math.abs(Math.trunc(h))); }
  getImageData(x, y, w, h) {
    [x, y, w, h] = [x, y, w, h].map((v) => Math.trunc(+v));
    if (!w || !h) throw fault(`The source ${w ? 'height' : 'width'} is 0.`, 'IndexSizeError');
    if (w < 0) [x, w] = [x + w, -w];
    if (h < 0) [y, h] = [y + h, -h];
    const from = this.pixels(), {w: W, h: H} = this.own, out = new this.own.at.ImageData(w, h), a = Math.max(0, x), b = Math.min(W, x + w);
    if (b > a) for (let j = Math.max(0, y); j < Math.min(H, y + h); j++) out.data.set(from.subarray(4 * (j * W + a), 4 * (j * W + b)), 4 * ((j - y) * w + a - x));
    return out;
  }
  putImageData(p, dx, dy, x = 0, y = 0, w = p.width, h = p.height) {
    if (!this.fit()) return;
    const o = this.own, {w: W, h: H} = o;
    [dx, dy, x, y, w, h] = [dx, dy, x, y, w, h].map((v) => Math.trunc(+v));
    if (w < 0) [x, w] = [x + w, -w];
    if (h < 0) [y, h] = [y + h, -h];
    this.flush();
    const to = (o.bits = o.bits ? o.bits.slice() : new Uint8Array(4 * W * H)), d = p.data, solid = !o.wish.alpha;
    o.straight = null;
    const x0 = Math.max(0, x, -dx), x1 = Math.min(p.width, x + w, W - dx), y0 = Math.max(0, y, -dy), y1 = Math.min(p.height, y + h, H - dy);
    for (let j = y0; j < y1; j++) for (let i = x0, q = 4 * (j * p.width + x0), t = 4 * ((j + dy) * W + x0 + dx); i < x1; i++, q += 4, t += 4) {
      const a = d[q + 3];
      if (a === 255) [to[t], to[t + 1], to[t + 2]] = [d[q], d[q + 1], d[q + 2]];
      else for (let c = 0; c < 3; c++) to[t + c] = (d[q + c] * a + 127) / 255;
      to[t + 3] = solid ? 255 : a;
    }
  }

  /* letters */
  get rtl() {
    const {direction} = this.s;
    return direction === 'rtl' || (direction === 'inherit' && this.own.at.rtl(this.canvas));
  }
  get direction() { return this.rtl ? 'rtl' : 'ltr'; }
  set direction(v) { this.set({direction: SET.direction[1](v) ?? this.s.direction}); }
  /** One line, set: {L, width, size, from: where it begins, up: how far its letters go up from where they are wanted}. */
  line(text, each) {
    const {s: o, rtl} = this, s = longhands({font: o.font}), size = len(s.fontSize, 16, 16) ?? 10, letters = len(o.letterSpacing, size, size) || 0, words = len(o.wordSpacing, size, size) || 0, say = String(text).replace(/\s/g, ' ');
    this.own.at.ready();
    // unlike a page, a canvas sets a line word by word, unless it is told to take care
    const L = layout(say, {family: s.fontFamily, weight: s.fontWeight, italic: /italic|oblique/.test(s.fontStyle), size, spacing: letters, ...(each ? {each} : {words}), rtl, ...tune({fontKerning: o.fontKerning, fontStretch: o.fontStretch, fontVariantCaps: o.fontVariantCaps}, letters), apart: o.fontKerning === 'auto' && !/^(optimizeLegibility|geometricPrecision)$/.test(o.textRendering)});
    const width = L.width + (each ? words * (say.match(/ /g) || []).length || 0 : 0), end = o.textAlign === 'right' || (o.textAlign === 'end' && !rtl) || (o.textAlign === 'start' && rtl);
    return {L, width, size, words, share: o.textAlign === 'center' ? 0.5 : end ? 1 : 0, up: baselines(L.main)[o.textBaseline] * size};
  }
  write(text, x, y, most, more) {
    if (!real(x, y) || (most !== undefined && !(most > 0))) return;
    const {L, width, size, share, up} = this.line(text), {s} = this, k = most !== undefined && width > most ? most / width : 1;
    if (!L.ops.length && !L.missing) return;
    this.begin()?.missing(L);
    const base = +y + up, m = mul(s.m, [k, 0, 0, 1, +x - share * width * k, base]);
    this.lay(new Shape({ops: L.ops, gm: m, m: s.m, alpha: s.globalAlpha, smooth: this.soft, text: {size, base: 0, marks: L.marks}, ...more}));
  }
  fillText(text, x, y, most) { this.write(text, x, y, most, {style: this.s.fillStyle}); }
  strokeText(text, x, y, most) { if (!this.flat) this.write(text, x, y, most, {style: this.s.strokeStyle, pen: this.pen()}); }
  measureText(text) {
    // Chrome measures the pixels that every sign takes, one after the other: a row counts from a tenth of it on, and an installed font has whole rows
    let b = [0, 0, 0, 0], shift = 0;
    const {L, width, size, share, up} = this.line(text, (ops, x, y, font) => {
      const p = flatten(ops, [1, 0, 0, 1, -x, -y], new Poly(), 0.02), q = polyBox(p) ?? [0, 0, 0, 0], least = font.system ? 0.5 : 0.1, r = p.n ? [Math.floor(q[0] - 0.26) + x + shift, Math.floor(q[1] + least) + y, Math.ceil(q[2] + 0.26) + x + shift, Math.ceil(q[3] - least) + y] : [x + shift, y, x + shift, y];
      if (b[0] === b[2] || b[1] === b[3]) b = r;
      else if (p.n) b = [Math.min(b[0], r[0]), Math.min(b[1], r[1]), Math.max(b[2], r[2]), Math.max(b[3], r[3])];
      if (!p.n) shift += len(this.s.wordSpacing, size, size) || 0;
    }), from = -share * width, lines = baselines(L.main), high = Math.round(L.ascent), low = Math.round(L.descent);
    return {width, actualBoundingBoxLeft: -b[0] - from, actualBoundingBoxRight: b[2] + from, actualBoundingBoxAscent: -b[1] - up, actualBoundingBoxDescent: b[3] + up, fontBoundingBoxAscent: high - up, fontBoundingBoxDescent: low + up,
      emHeightAscent: lines.top * size - up, emHeightDescent: -lines.bottom * size + up, hangingBaseline: lines.hanging * size - up, alphabeticBaseline: -up || 0, ideographicBaseline: lines.ideographic * size - up};
  }
  drawFocusIfNeeded() {}

  /* drawing */
  /** Puts an item on the canvas, with its shadow and in the way that is set. */
  lay(item) {
    const f = this.begin(), {s, own: {pass, w, h}} = this;
    if (!f) return;
    pass.clip = this.within(s.clip, f, pass);
    const st = {pass, m: ID, s: {}, alpha: 1, box: {x: 0, y: 0, w, h}}, way = WAYS[s.globalCompositeOperation];
    if (s.filter !== 'none') item = this.through(item, s.filter, f);
    const put = (draw) => {
      if (!way) return draw();
      const {clip} = pass;
      pass.begin();
      pass.clip = 0;
      if (WHOLE.has(way)) for (let t = pass.cols * pass.rows; t--; ) if (pass.shown(t)) pass.syncLayer(t, pass.layer);
      draw();
      pass.clip = clip;
      pass.end(1, way);
    };
    const c = s.shadowBlur || s.shadowOffsetX || s.shadowOffsetY ? parseColor(s.shadowColor) : null;
    if (c?.[3]) put(() => this.shadow(item, f, st, c));
    put(() => item.draw(f, st));
    pass.clip = 0;
  }
  shadow(item, f, st, c) {
    // the shadow is that of the canvas: no matrix turns or widens it
    const {s, own: {w, h}} = this, sigma = s.shadowBlur / 2, pad = 3 * sigma + 1, b = item.box([1, 0, 0, 1, s.shadowOffsetX, s.shadowOffsetY]);
    if (!b) return;
    const r = [Math.max(-pad, b[0] - pad), Math.max(-pad, b[1] - pad), Math.min(w + pad, b[2] + pad), Math.min(h + pad, b[3] + pad)], q = f.reduce(sigma || Infinity);
    if (r[2] > r[0] && r[3] > r[1]) f.offscreen(st, r, q, 1, (o) => item.draw(f, {...o, m: mul(o.m, [1, 0, 0, 1, s.shadowOffsetX, s.shadowOffsetY])}), (t, W, H) => f.blur(f.matrix(t, [0, 0, 0, 0, c[0], 0, 0, 0, 0, c[1], 0, 0, 0, 0, c[2], 0, 0, 0, c[3], 0], W, H), sigma * q, sigma * q, W, H));
  }
  through(item, value, f) {
    if (/url\(/.test(value)) f.collect(this.own.at.tree());
    return {draw: (f, st) => f.filtered({t: '#', p: {}, c: [], item}, {...st, s: {}}, value, 1), box: () => [-VIEW, -VIEW, VIEW, VIEW]};
  }
  within(c, f, pass) {
    if (!c) return 0;
    if (c.pass !== pass) {
      const up = this.within(c.up, f, pass), p = flatten(c.ops, c.gm, f.a.clear(), TOL);
      c.index = pass.addClip(p.n ? pass.cover(p, c.evenodd) : null, up);
      c.pass = pass;
    }
    return c.index;
  }
}
for (const [k, [, take]] of Object.entries(SET)) if (k !== 'direction') Object.defineProperty(CanvasRenderingContext2D.prototype, k, {configurable: true, enumerable: true, get() { return this.s[k]; }, set(v) {
  const q = take(v);
  if (q !== undefined && q !== this.s[k]) this.set({[k]: q});
}});
export const OffscreenCanvasRenderingContext2D = CanvasRenderingContext2D;
/** The context that only shows a finished picture. */
export class ImageBitmapRenderingContext {
  constructor(canvas) { Object.defineProperty(this, 'canvas', {value: canvas, enumerable: true}); }
  transferFromImageBitmap(p) { this.p = p && {data: p.data, w: p.width, h: p.height}; }
  show() { return this.p ?? null; }
  wipe() {}
}

/* ----------------------------------------------------------------------------------------------------------- SVG files, files */

const rasters = new Map();
/** An SVG drawing {file, w, h} as pixels in this size: {data, w, h, clear}. */
export function raster({file, w, h}, dir) {
  [w, h] = [Math.max(1, Math.round(w)), Math.max(1, Math.round(h))];
  const key = `${file}*${w}*${h}`;
  let p = rasters.get(key);
  if (!p) {
    const f = new Sheet(w, h, dir, {data: new Grow(Uint8Array, 1 << 12), segs: new Grow(Int16Array, 5 << 9)}), main = f.alloc(w, h), pass = new Pass(w, h, 0, 0, f.segs), data = new Uint8Array(4 * w * h);
    f.upright = Frame.prototype.upright;
    f.picture(file, {x: 0, y: 0, w, h}, 'none', {pass, m: ID, s: {}, alpha: 1, box: {x: 0, y: 0, w, h}});
    f.close(pass, main);
    const {head, blob} = f.message(main);
    native ??= gl();
    native.paint(JSON.stringify(head), blob, data);
    for (const t of f.warnings) murmurs.add(t);
    if (rasters.size > 60) rasters.clear();
    rasters.set(key, (p = {data, w, h, clear: true}));
  }
  return p;
}
export {vector};
/** The pixels {data, width, height} as a file: its bytes and its type. */
export function filed({data, width, height}, type, quality) {
  const kind = /^image\/(jpeg|webp)$/.exec(String(type).toLowerCase())?.[1];
  if (!kind) return {bytes: still({data, width, height}), type: 'image/png'};
  const q = quality >= 0 && quality <= 1 ? quality : kind === 'webp' ? 0.8 : 0.92, solid = Buffer.from(data);
  // a JPEG has nothing behind it: black
  if (kind === 'jpeg') for (let i = 0; i < solid.length; i += 4) if (solid[i + 3] < 255) for (let c = 0; c < 3; c++) solid[i + c] = (solid[i + c] * solid[i + 3]) / 255;
  const r = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-i', '-', '-frames:v', '1', ...(kind === 'webp' ? ['-c:v', 'libwebp', '-quality', String(Math.round(100 * q))] : ['-c:v', 'mjpeg', '-pix_fmt', 'yuvj420p', '-q:v', String(Math.max(1, Math.round(1 + (1 - q) * 30))), '-qmin', '1']), '-f', 'image2pipe', '-'], {input: solid, windowsHide: true, maxBuffer: 2 ** 30});
  if (r.error || r.status) throw new Error(`FFmpeg could not write a picture: ${String(r.stderr || r.error).slice(0, 300)}`);
  return {bytes: r.stdout, type: `image/${kind}`};
}
