/** Draws the boxes that core/layout.mjs has placed: shadows, backgrounds, borders, lines of text, and what covers what. */
import {mixer, parseColor, wide} from './color.mjs';
import {fitGap, gaps, pieces, ruler} from './decor.mjs';
import {fitting, flatten, ID, lift, mul, mul4, parseTransform, Poly, rectPath, roundPath, scaleOf} from './geom.mjs';
import {Pass} from './raster.mjs';
import {affine, covered, level, moved4, pressed, seen4, sorted, STILL, turned, visible} from './space.mjs';
import {layout as shape} from './text.mjs';
import {len, num, outlineOf, part, split} from './values.mjs';

const TOL = 0.08, set = (v) => v && v !== 'none' && v !== 'normal' && v !== 'auto', PLACES = {left: '0%', top: '0%', center: '50%', right: '100%', bottom: '100%'};
/** How light a letter's colour is decides how heavy it is drawn; letters taller than about 256 px are plain shapes. */
export const inked = (size) => size < 210;
export const mapBox = (m, [x0, y0, x1, y1]) => {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) grow(b, m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
  return b;
};
export const grow = (b, x, y) => {
  if (x < b[0]) b[0] = x;
  if (y < b[1]) b[1] = y;
  if (x > b[2]) b[2] = x;
  if (y > b[3]) b[3] = y;
};
/** "left 10px top 20%", "center", "50% 0" as [x, y], each a length with an edge it counts from. */
export function position(v, w, h) {
  const a = split(v || '0% 0%'), at = (q, room) => (q === undefined ? room / 2 : num(PLACES[q] ?? q, room));
  if (a.length > 2) {
    let x = w / 2, y = h / 2;
    for (let i = 0; i < a.length; i++) {
      const by = PLACES[a[i + 1]] === undefined && a[i + 1] !== undefined ? a[++i] : 0, side = by ? a[i - 1] : a[i];
      if (side === 'left') x = num(by, w);
      else if (side === 'right') x = w - num(by, w);
      else if (side === 'top') y = num(by, h);
      else if (side === 'bottom') y = h - num(by, h);
    }
    return [x, y];
  }
  if (/top|bottom/.test(a[0]) || /left|right/.test(a[1] || '')) a.reverse(), a[0] ??= '50%';
  if (a.length === 1 && /top|bottom/.test(a[0])) a.unshift('50%');
  return [at(a[0], w), at(a[1], h)];
}
const inset = (b, [t, r, o, l]) => ({x: b.x + l, y: b.y + t, w: Math.max(0, b.w - l - r), h: Math.max(0, b.h - t - o)});
/** Corner radii [x, y] four times, made smaller by what lies between two outlines. */
const inner = (r, [t, e, o, l]) => [[r[0][0] - l, r[0][1] - t], [r[1][0] - e, r[1][1] - t], [r[2][0] - e, r[2][1] - o], [r[3][0] - l, r[3][1] - o]].map(([x, y]) => (x > 0 && y > 0 ? [x, y] : [0, 0]));
const outward = (r, by) => r.map(([x, y]) => [x > 0 ? Math.max(0, x + by) : 0, y > 0 ? Math.max(0, y + by) : 0]);
const path = (b, r) => roundPath(b.x, b.y, b.w, b.h, r), clips = (css) => (css.overflowX && css.overflowX !== 'visible') || (css.overflowY && css.overflowY !== 'visible');

const FAR = [-1e5, -1e5, 1e5, 1e5];
/** The element around a box. */
const parent = (b) => {
  let k = b.up;
  while (k && !k.n) k = k.up;
  return k;
};
/** True for a box whose children stand in space with it, not in its plane. What draws it as one picture makes it flat. */
const solid = (b) => {
  const {css} = b;
  return css.transformStyle === 'preserve-3d' && b.kind !== 'picture' && !clips(css) && !(css.opacity !== undefined && part(css.opacity) < 1) && css.isolation !== 'isolate' && !['filter', 'backdropFilter', 'mixBlendMode', 'clipPath', 'mask', 'maskImage', 'WebkitMask', 'WebkitMaskImage'].some((k) => set(css[k]));
};

export class Boxes {
  /** A box, or the lines of a run of text. */
  child(b, st) {
    if (b.kind === 'text') this.rows(b, st);
    else this.node(b.n, {...st, lay: b, svg: false});
  }
  /** What stands inside a box, from the back to the front. */
  inside(b, st) {
    for (const e of b.under || []) this.apart(e, st);
    for (const k of b.order || b.kids) if (!k.mark && !k.apartly) this.child(k, st);
    for (const e of b.over || []) this.apart(e, st);
  }
  /** A box that is drawn apart from the flow, within the boxes on its way that cut off what sticks out. */
  apart({b, cuts}, st) {
    const {pass} = st, before = pass.clip;
    for (const c of cuts) this.cut(c, st);
    this.child(b, st);
    pass.clip = before;
  }
  /** The whole pixel next to a place across (i = 0) or down (1). */
  dot(v, i) {
    const k = this.scale, off = this.off[i];
    return Math.floor((v + off) * k + 0.5) / k - off;
  }
  /** Edges on whole pixels, as Chrome draws boxes. */
  snap(b) {
    const x = this.dot(b.X, 0), y = this.dot(b.Y, 1);
    return {x, y, w: this.dot(b.X + b.w, 0) - x, h: this.dot(b.Y + b.h, 1) - y};
  }
  cut(b, st) {
    const box = this.snap(b), r = inner(this.corners(b.css, box), b.bd), q = inset(box, b.bd), far = 1e5, {css} = b;
    if (css.overflowX === 'visible' && css.overflowY === 'clip') Object.assign(q, {x: q.x - far, w: q.w + 2 * far});
    if (css.overflowY === 'visible' && css.overflowX === 'clip') Object.assign(q, {y: q.y - far, h: q.h + 2 * far});
    this.clipPath(st.pass, st.m, q, r);
  }
  /** All that moves, turns or scales a box, as one list of transforms. */
  turns({css}) {
    const t = [];
    if (set(css.translate)) {
      const a = split(css.translate);
      t.push(`translate${a.length > 2 ? '3d' : ''}(${a.join(',')})`);
    }
    if (set(css.rotate)) {
      const a = split(css.rotate);
      t.push(a.length === 4 ? `rotate3d(${a.join(',')})` : a.length === 2 ? `rotate${a[0].toUpperCase()}(${a[1]})` : `rotate(${a[0]})`);
    }
    if (set(css.scale)) {
      const a = (typeof css.scale === 'number' ? [css.scale] : split(css.scale)).map((v) => num(v));
      t.push(`scale${a.length > 2 ? '3d' : ''}(${a.join(',')})`);
    }
    if (set(css.transform)) t.push(css.transform);
    return t.join(' ');
  }
  /** The matrix of a box that is moved, turned or scaled in its plane. `exact`: as it is laid out, not as it is drawn on whole pixels. */
  moved(b, m, exact = false) {
    const t = this.turns(b);
    if (!t) return m;
    const now = this.about(m, t, b.css.transformOrigin || '50% 50%', {x: b.X, y: b.Y, w: b.w, h: b.h});
    if (exact || [0, 1, 2, 3].every((i) => Math.abs(now[i] - m[i]) < 1e-9)) return now;
    // what is turned or grown, not only moved, starts on a whole pixel
    const {x, y, off} = this.start(b), on = this.about(mul(m, [1, 0, 0, 1, x, y]), t, b.css.transformOrigin || '50% 50%', {x: b.X, y: b.Y, w: b.w, h: b.h});
    on.off = off;
    return on;
  }
  /** From where a box is laid out to the whole pixel that it is drawn from. */
  start(b) {
    const {x, y} = this.snap(b);
    return {x: x - b.X, y: y - b.Y, off: [x + this.off[0] - b.X, y + this.off[1] - b.Y]};
  }
  /** Where a box stands in space: {M: its matrix, off}, or null when its own transforms leave it in the plane of its parent. */
  pose(b, exact = false) {
    const t = this.turns(b), q = t && this.about(ID, t, b.css.transformOrigin || '50% 50%', {x: b.X, y: b.Y, w: b.w, h: b.h});
    if (!q?.deep) return null;
    const up = parent(b), eye = up && set(up.css.perspective) ? num(up.css.perspective) : null, {x, y, off} = exact ? {x: 0, y: 0} : this.start(b);
    let M = x || y ? mul4(moved4(x, y), q.deep) : q.deep;
    if (eye !== null) M = mul4(this.eye(up, eye), M);
    return {M, off};
  }
  /** What the perspective of a box does to the boxes in it. */
  eye(b, d = num(b.css.perspective)) {
    const [x, y] = position(b.css.perspectiveOrigin || '50% 50%', b.w, b.h);
    return seen4(d, b.X + x, b.Y + y);
  }
  /** Where a box stands on the page, in space, as it is laid out. */
  stand(b) {
    const list = [];
    let M = STILL, up = null;
    for (let k = b; k; k = k.up) if (k.n) list.unshift(k);
    for (const k of list) {
      const q = this.pose(k, true);
      if (up && !solid(up)) M = pressed(M);
      if (q) M = mul4(M, q.M);
      else {
        if (up && set(up.css.perspective) && solid(k)) M = mul4(M, this.eye(up));
        M = mul4(M, lift(this.moved(k, ID, true)));
      }
      up = k;
    }
    return M;
  }
  /** The planes of a box and of what stands in the same space: {b, M, off, box: how far it reaches, parts: what draws it} from the first to the
   *  last. `M`: where the parent of the box stands. */
  planes(b, M, list = []) {
    const q = this.pose(b), up = parent(b), outer = this.ids, full = solid(b), before = this.off;
    if (q) M = mul4(M, q.M);
    else {
      if (up && full && set(up.css.perspective)) M = mul4(M, this.eye(up));
      const m = this.moved(b, ID);
      M = mul4(M, lift(m));
      if (m.off) this.off = m.off;
    }
    if (q?.off) this.off = q.off;
    const {off} = this, plane = {b, M, off, full, hidden: b.css.backfaceVisibility === 'hidden' && turned(M)};
    if (!full) list.push({...plane, box: this.beyond(b, true), parts: null});
    else {
      const ids = this.scopes.get(b.n) || outer;
      let run = null;
      this.ids = ids;
      const put = (draw, box) => {
        if (!run) list.push((run = {...plane, ids, box: [...box], parts: []}));
        run.parts.push(draw);
        grow(run.box, box[0], box[1]);
        grow(run.box, box[2], box[3]);
      };
      if (!/hidden|collapse/.test(b.s.visibility || '')) put((st) => (this.skin(b, st, this.snap(b), this.corners(b.css, this.snap(b))), b.n.t === 'li' && this.bullet(b, st)), this.outside(b));
      const kid = (k, draw) => {
        if (k.kind === 'text' || !k.n || parent(k) !== b || !(solid(k) || k.css.backfaceVisibility === 'hidden' || this.pose(k))) return put(draw, k.kind === 'text' ? this.reach(k) : this.beyond(k));
        this.planes(k, M, list);
        run = null;
      };
      for (const e of b.under || []) kid(e.b, (st) => this.apart(e, st));
      for (const k of b.order || b.kids) if (!k.mark && !k.apartly) kid(k, (st) => this.child(k, st));
      for (const e of b.over || []) kid(e.b, (st) => this.apart(e, st));
      this.ids = outer;
    }
    this.off = before;
    return list;
  }
  /** Draws a box that leaves the plane of its parent, with all that stands in the same space. False when it is a box like any other. */
  spatial(b, st) {
    const full = solid(b);
    if (!full && !this.pose(b)) return false;
    const all = this.planes(b, lift(st.m));
    if (full && all.every((p) => !p.hidden && level(p.M))) return false;
    const view = this.view(st.pass), seen = all.filter((p) => !p.hidden && (p.points = visible(p.M, p.box, view)).length > 2), {off, ids} = this, {pass} = st, before = pass.clip;
    for (const {plane: p, cuts} of seen.length > 1 ? sorted(seen) : seen.map((plane) => ({plane, cuts: []}))) {
      if (cuts.length && !this.slit(pass, p, cuts)) continue;
      const m = affine(p.M), draw = (q, whole) => {
        this.off = p.off;
        this.ids = p.ids || ids;
        const s = {...st, ...q, rest: undefined, lay: undefined};
        if (p.parts) for (const part of p.parts) part({...s, s: p.b.s, box: {x: p.b.X, y: p.b.Y, w: p.b.w, h: p.b.h}});
        else this.node(p.b.n, {...s, lay: p.b, svg: false, held: p.b, whole});
        this.off = off;
        this.ids = ids;
      };
      if (m) {
        if (Math.abs(m[0] * m[3] - m[1] * m[2]) > 1e-12) draw({m});
      } else this.tilted(p, st, view, draw);
      pass.clip = before;
    }
    return true;
  }
  /** Leaves only the piece of a plane that lies on this side of what goes through it. */
  slit(pass, {points}, cuts) {
    const x = points.map((q) => q.x), y = points.map((q) => q.y), [x0, y0, x1, y1] = [Math.min(...x) - 2, Math.min(...y) - 2, Math.max(...x) + 2, Math.max(...y) + 2], p = this.a.clear();
    let list = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    for (const [a, b, c] of cuts) {
      list = list.flatMap((q, i) => {
        const r = list[(i + 1) % list.length], u = a * q[0] + b * q[1] + c, v = a * r[0] + b * r[1] + c, k = u / (u - v);
        return [...(u >= 0 ? [q] : []), ...(u * v < 0 ? [[q[0] + (r[0] - q[0]) * k, q[1] + (r[1] - q[1]) * k]] : [])];
      });
    }
    if (list.length < 3) return false;
    for (const [u, v] of list) p.add(u, v);
    p.end(true);
    pass.clip = pass.addClip(pass.cover(p));
    return true;
  }
  /** How far a box reaches with its shadows and its outline. */
  outside(b) {
    const {css} = b, o = [b.X, b.Y, b.X + b.w, b.Y + b.h], more = (by) => (grow(o, b.X - by, b.Y - by), grow(o, b.X + b.w + by, b.Y + b.h + by));
    if (set(css.boxShadow)) for (const v of split(css.boxShadow, ',')) more(split(v).filter((q) => /^[-+.\d]/.test(q)).reduce((n, q) => n + 1.5 * Math.abs(num(q)), 0));
    if (outlineOf(css).s !== 'none') more(outlineOf(css).w + outlineOf(css).off);
    return o;
  }
  /** How far a box and all that is in it reach. */
  reach(b) {
    if (b.far) return b.far;
    const {css} = b, o = b.kind === 'text' ? [b.X, b.Y, b.X + b.w, b.Y + b.h] : this.outside(b);
    const add = (q, by = 0) => (grow(o, q[0] - by, q[1] - by), grow(o, q[2] + by, q[3] + by));
    if (b.kind === 'text') {
      for (const r of b.rows || []) for (const i of r.row) if (i.atom) add(this.beyond(i.atom)); else if (i.w !== undefined) {
        const far = (v) => Math.max(0, ...(String(v || '').match(/[\d.]+(?=px)/g) || []).map(Number));
        add([i.x, b.Y + r.y, i.x + i.width, b.Y + r.y + r.h], this.layout.size(i.s) * 0.7 + 3 * far(i.s.textShadow) + far(i.s.WebkitTextStroke));
      }
    } else {
      if (!clips(css)) for (const k of b.kids) if (!k.mark) add(this.beyond(k));
      if (!clips(css)) for (const k of b.out || []) add(this.beyond(k));
      // boxes that go by one further out are found there; a box cannot know them, so it reaches as far as they do
      if (!clips(css)) for (const e of b.over || []) add(this.beyond(e.b));
      if (b.n.t === 'svg' && css.overflow === 'visible') add([-1e5, -1e5, 1e5, 1e5]);
    }
    return (b.far = o);
  }
  /** How far it reaches in its parent, or `own`: before its transforms. */
  beyond(b, own = false) {
    if (!own && b.kind !== 'text' && (solid(b) || this.pose(b))) {
      const o = [Infinity, Infinity, -Infinity, -Infinity];
      for (const p of this.planes(b, STILL)) {
        const q = !p.hidden && covered(p.M, p.box, FAR);
        if (q) grow(o, q[0], q[1]), grow(o, q[2], q[3]);
      }
      return o[2] < o[0] ? [b.X, b.Y, b.X, b.Y] : o;
    }
    let q = this.reach(b);
    if (b.kind === 'text') return q;
    if (set(b.css.filter)) {
      const by = 3 * Math.max(0, ...(String(b.css.filter).match(/[\d.]+(?=px)/g) || []).map(Number));
      q = [q[0] - by, q[1] - by, q[2] + by, q[3] + by];
    }
    return own ? q : mapBox(this.moved(b, ID), q);
  }

  paintBox(b, st) {
    const {css} = b, {pass} = st, before = pass.clip, seen = !/hidden|collapse/.test(st.s.visibility || '');
    const box = this.snap(b), r = this.corners(css, box);
    if (seen) this.skin(b, st, box, r);
    if (b.kind === 'picture') {
      if (seen) {
        const round = inner(r, b.bd.map((v, i) => v + b.pd[i])), at = inset(box, b.bd.map((v, i) => v + b.pd[i]));
        if (round.some(([x]) => x)) this.clipPath(pass, st.m, at, round);
        this.replaced(b, {...st, box: at});
      }
    } else {
      if (clips(css)) this.cut(b, st);
      if (b.n.t === 'li' && seen) this.bullet(b, st);
      this.inside(b, st);
    }
    pass.clip = before;
  }
  /** Shadows, backgrounds, borders and the outline of a box. */
  skin(b, st, box, r) {
    const {css} = b, {pass} = st, shade = set(css.boxShadow) ? split(css.boxShadow, ',').reverse() : [], bd = b.bd;
    for (const v of shade) if (!/\binset\b/.test(v)) this.shade(v, st, box, r);
    const letters = /\btext\b/.test(css.backgroundClip || '');
    if (letters && (set(css.backgroundImage) || css.backgroundColor)) {
      const p = new Poly(4096), before = pass.clip;
      this.letters(b, {...st, collect: p});
      pass.clip = pass.addClip(p.n ? pass.cover(p) : null);
      this.back(b, {...css, backgroundClip: undefined}, st, box, r);
      pass.clip = before;
    } else this.back(b, css, st, box, r);
    const pad = inset(box, bd), ir = inner(r, bd);
    for (const v of shade) if (/\binset\b/.test(v)) this.shade(v, st, pad, ir);
    if (bd.some((w) => w > 0)) this.border(b, st, box, r);
    const o = outlineOf(css);
    if (o.w > 0 && o.s !== 'none') {
      const e = o.off + o.w, out = {x: box.x - e, y: box.y - e, w: box.w + 2 * e, h: box.h + 2 * e}, or = outward(r, e), w = [o.w, o.w, o.w, o.w];
      this.shape([...path(out, or), ...path(inset(out, w), inner(or, w))], {...st, s: {color: st.s.color, fill: o.c, fillRule: 'evenodd'}});
    }
  }
  /** All letters inside a box, for a background that shows only in them. */
  letters(b, st) {
    for (const k of b.kids) if (k.kind === 'text') this.rows(k, st); else if (!k.mark && k.kind !== 'picture') this.letters(k, st);
  }

  /** Radii of the four corners, across and down; too large ones shrink together, as CSS says. */
  corners(css, b) {
    return fitting(['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map((k) => {
      const v = css[`border${k}Radius`];
      if (!v) return [0, 0];
      const [x, y = x] = typeof v === 'string' ? split(v) : [v];
      return [Math.max(0, num(x, b.w)), Math.max(0, num(y, b.h))];
    }), b.w, b.h);
  }
  /** The box that a clip goes by, {x, y, w, h, r}: "content-box", with its rounded corners. */
  around(b, which = 'border-box') {
    const box = {x: b.X, y: b.Y, w: b.w, h: b.h}, r = this.corners(b.css, box), less = {'padding-box': b.bd, 'content-box': b.bd.map((v, i) => v + b.pd[i]), 'margin-box': b.mg.map((v) => -v)}[which];
    return less ? {...inset(box, less), r: which === 'margin-box' ? r.map(([x, y], i) => (x && y ? [x + b.mg[i ? (i === 3 ? 3 : 1) : 3], y + b.mg[i < 2 ? 0 : 2]] : [0, 0])) : inner(r, less)} : {...box, r};
  }
  clipPath(pass, m, b, r) {
    if (r.every(([x]) => !x)) return this.clipRect(pass, m, b);
    pass.clip = pass.addClip(pass.cover(flatten(path(b, r), m, this.a.clear(), TOL)));
  }
  border(b, st, box, r) {
    const {css, bd} = b, S = ['Top', 'Right', 'Bottom', 'Left'], color = S.map((k) => css[`border${k}Color`] ?? 'currentColor'), kind = S.map((k) => css[`border${k}Style`]);
    const on = bd.map((w, i) => w > 0 && parseColor(/^currentcolor$/i.test(color[i]) ? st.s.color || '#000' : color[i])?.[3] !== 0 && color[i] !== 'transparent'), used = [0, 1, 2, 3].filter((i) => on[i]);
    if (!used.length) return;
    const [f] = used, same = used.every((i) => color[i] === color[f] && kind[i] === kind[f]), all = [0, 1, 2, 3].every((i) => on[i] || !bd[i]);
    const paint = (i) => ({color: st.s.color, fill: color[i], fillRule: 'evenodd'}), {pass} = st;
    if (kind.some((k, i) => on[i] && /groove|ridge|inset|outset/.test(k))) this.warn(`border ${kind[f]} is drawn solid`);
    const ring = (i, from = 0, to = 1) => {
      const a = bd.map((w) => w * from), z = bd.map((w) => w * to);
      this.shape([...path(inset(box, a), inner(r, a)), ...path(inset(box, z), inner(r, z))], {...st, s: paint(i)});
    };
    const draw = (i, whole) => {
      const w = bd[i];
      if (!/dashed|dotted/.test(kind[i])) return kind[i] === 'double' && w >= 3 ? (ring(i, 0, 1 / 3), ring(i, 2 / 3, 1)) : ring(i);
      const dots = kind[i] === 'dotted', long = dots ? w : w * (w >= 3 ? 2 : 3), gap = dots ? w : w * (w >= 3 ? 1 : 2), h = w / 2, half = bd.map((v) => v / 2);
      let ops, L;
      if (whole && r.some(([x]) => x)) {
        ops = path(inset(box, half), inner(r, half));
        const p = flatten(ops, ID, new Poly(256), 0.05);
        L = 0;
        for (let k = 0, j = p.n - 1; k < p.n; j = k++) L += Math.hypot(p.x[k] - p.x[j], p.y[k] - p.y[j]);
        const g = fitGap(L, long, gap, true);
        return this.stroke(ops, {...st, s: {color: st.s.color, stroke: color[i], strokeWidth: w, strokeLinecap: dots ? 'round' : 'butt', strokeDasharray: dots ? [0, g + w] : [long, g]}});
      }
      const {x, y, w: W, h: H} = box, e = dots ? h : 0;
      const [x0, y0, x1, y1] = [[x + e, y + h, x + W - e, y + h], [x + W - h, y + e, x + W - h, y + H - e], [x + e, y + H - h, x + W - e, y + H - h], [x + h, y + e, x + h, y + H - e]][i];
      L = Math.abs(x1 - x0 + y1 - y0) + 2 * e;
      const g = fitGap(L, long, gap, false);
      return this.stroke([0, x0, y0, 1, x1, y1], {...st, s: {color: st.s.color, stroke: color[i], strokeWidth: w, strokeLinecap: dots ? 'round' : 'butt', strokeDasharray: dots ? [0, g + w] : [long, g]}});
    };
    if (same && all && (!/dashed|dotted/.test(kind[f]) || (used.length === 4 && r.some(([x]) => x)))) return draw(f, true);
    // each side within its own corner of the frame
    const {x, y, w, h} = box, X = x + w, Y = y + h, q = inset(box, bd), QX = q.x + q.w, QY = q.y + q.h;
    const area = [[x, y, X, y, QX, q.y, q.x, q.y], [X, y, X, Y, QX, QY, QX, q.y], [X, Y, x, Y, q.x, QY, QX, QY], [x, Y, x, y, q.x, q.y, q.x, QY]];
    for (const i of used) {
      const before = pass.clip, a = area[i];
      if (!/dashed|dotted/.test(kind[i]) || r.some(([v]) => v)) pass.clip = pass.addClip(pass.cover(flatten([0, a[0], a[1], 1, a[2], a[3], 1, a[4], a[5], 1, a[6], a[7], 3], st.m, this.a.clear(), TOL)));
      draw(i, false);
      pass.clip = before;
    }
    return undefined;
  }
  /** One shadow of a box, "x y blur spread colour": around it, never under it, or inside it when it says inset. */
  shade(v, st, b, r) {
    const a = split(v).filter((q) => q !== 'inset'), inside = /\binset\b/.test(v), ci = a.findIndex((q) => !/^[-+.\d]/.test(q)), color = ci < 0 || /^currentcolor$/i.test(a[ci]) ? st.s.color || '#000' : a[ci];
    if (color === 'transparent' || parseColor(color)?.[3] === 0) return;
    const [dx = 0, dy = 0, blur = 0, more = 0] = a.filter((_, i) => i !== ci).map((q) => num(q)), e = inside ? -more : more, {pass} = st, before = pass.clip;
    if (!dx && !dy && !blur && !more) return;
    const own = path(b, r), far = Math.abs(dx) + Math.abs(dy) + Math.abs(more) + 2 * blur + 10, all = rectPath(b.x - far, b.y - far, b.w + 2 * far, b.h + 2 * far, 0);
    const it = path({x: b.x + dx - e, y: b.y + dy - e, w: Math.max(0, b.w + 2 * e), h: Math.max(0, b.h + 2 * e)}, outward(r, e)), ops = inside ? [...all, ...it] : it;
    pass.clip = pass.addClip(pass.cover(flatten(inside ? own : [...all, ...own], st.m, this.a.clear(), TOL), !inside));
    this.soft(ops, {...st, alpha: st.alpha ?? 1, s: {fill: color, fillRule: 'evenodd'}}, [b.x - far, b.y - far, b.x + b.w + far, b.y + b.h + far], (blur / 2) * scaleOf(st.m));
    pass.clip = before;
  }

  /** The colour and the pictures behind a box; the first picture lies on top. */
  back(b, css, st, box, r) {
    const list = (k, or) => split(css[k] ?? or, ','), images = list('backgroundImage', 'none'), sizes = list('backgroundSize', 'auto'), spots = list('backgroundPosition', '0% 0%'), again = list('backgroundRepeat', 'repeat'), ends = list('backgroundClip', 'border-box');
    const pad = inset(box, b.bd), area = (k) => (k === 'padding-box' ? [pad, inner(r, b.bd)] : k === 'content-box' ? [inset(pad, b.pd), inner(r, b.bd.map((v, i) => v + b.pd[i]))] : [box, r]);
    const {backgroundColor: c} = css;
    if (c && c !== 'transparent') this.shape(path(...area(ends[ends.length - 1])), {...st, s: {fill: /^currentcolor$/i.test(c) ? st.s.color || '#000' : c}});
    for (let i = images.length - 1; i >= 0; i--) if (images[i] !== 'none') this.layer(images[i], sizes[i % sizes.length], spots[i % spots.length], again[i % again.length], st, pad, area(ends[i % ends.length]));
  }
  /** One background picture: `home` is what its size and place count in, `area` where it shows. */
  layer(v, size, spot, again, st, home, [box, r]) {
    if (!(home.w > 0 && home.h > 0)) return;
    const {pass} = st, before = pass.clip, url = v.match(/^url\(\s*['"]?(.*?)['"]?\s*\)$/s), own = url ? this.pixels(url[1]) : null;
    if (url && !own) return void this.warn(`No picture at ${url[1].slice(0, 80)}`);
    let w = home.w, h = home.h;
    const k = own && own[0] / own[1], [a, b = 'auto'] = split(size);
    if (own && /cover|contain/.test(a)) {
      const f = (a === 'cover') === home.w / home.h > k;
      [w, h] = f ? [home.w, home.w / k] : [home.h * k, home.h];
    } else if (!/cover|contain/.test(a)) {
      const [x, y] = [len(a, home.w), len(b, home.h)];
      if (own) [w, h] = x === undefined && y === undefined ? own : [x ?? y * k, y ?? x / k];
      else [w, h] = [x ?? home.w, y ?? home.h];
    }
    if (!(w > 0 && h > 0)) return;
    const [px, py] = position(spot, home.w - w, home.h - h), tile = {x: home.x + px, y: home.y + py, w, h}, [ax, ay = ax] = again === 'repeat-x' ? ['repeat', 'no-repeat'] : again === 'repeat-y' ? ['no-repeat', 'repeat'] : split(again);
    const covers = (p, l, q, m) => p <= q + 0.01 && p + l >= q + m - 0.01, plain = !own && w === home.w && h === home.h;
    const once = plain || ((ax === 'no-repeat' || covers(tile.x, w, box.x, box.w)) && (ay === 'no-repeat' || covers(tile.y, h, box.y, box.h)));
    if (once && !own) {
      const whole = plain || (covers(tile.x, w, box.x, box.w) && covers(tile.y, h, box.y, box.h)), paint = this.tint(v, st, tile);
      if (!paint) return;
      if (!whole) this.clipPath(pass, st.m, box, r);
      pass.fill(pass.cover(flatten(whole ? path(box, r) : path(tile, [[0, 0], [0, 0], [0, 0], [0, 0]]), st.m, this.a.clear(), TOL)), paint.index, paint.opaque);
    } else if (once) {
      this.clipPath(pass, st.m, box, r);
      this.picture(url[1], tile, 'none', st);
    } else {
      // one tile is drawn on its own and then repeated
      const W = Math.min(4096, Math.max(1, Math.round(w * Math.hypot(st.m[0], st.m[1])))), H = Math.min(4096, Math.max(1, Math.round(h * Math.hypot(st.m[2], st.m[3])))), sub = new Pass(W, H, 0, 0, this.segs), off = this.alloc(W, H);
      const fit = [W / w, 0, 0, H / h, (-tile.x * W) / w, (-tile.y * H) / h], inside = {...st, pass: sub, m: fit, alpha: 1};
      if (own) this.picture(url[1], {...tile}, 'none', inside);
      else {
        const paint = this.tint(v, inside, tile);
        if (paint) sub.fill(sub.cover(flatten(rectPath(tile.x, tile.y, w, h), fit, this.a.clear(), TOL)), paint.index, paint.opaque);
      }
      this.close(sub, off);
      this.clipPath(pass, st.m, box, r);
      const band = {x: ax === 'no-repeat' ? tile.x : box.x, y: ay === 'no-repeat' ? tile.y : box.y, w: ax === 'no-repeat' ? w : box.w, h: ay === 'no-repeat' ? h : box.h};
      const paint = this.image(pass, off, W, H, mul(fit, this.inverse(mul([1, 0, 0, 1, -pass.ox, -pass.oy], st.m))), st.alpha ?? 1, 1);
      pass.fill(pass.cover(flatten(rectPath(band.x, band.y, band.w, band.h), st.m, this.a.clear(), TOL)), paint, false);
    }
    pass.clip = before;
  }
  /** The paint of a CSS gradient that fills the box b. */
  tint(v, st, b) {
    const f = v.match(/^(repeating-)?(linear|radial|conic)-gradient\((.*)\)$/s);
    if (!f) return void this.warn(`background ${v.slice(0, 40)} is not drawn`);
    const parts = split(f[3], ',');
    // "to right in oklab": the colours between two stops are mixed in that space
    let line = null, m = st.m, long = 1, turn, space = '';
    if (/(^|\s)in\s+[a-z]/.test(parts[0])) {
      space = parts[0].match(/(?:^|\s)in\s+([\w-]+(?:\s+(?:longer|shorter|increasing|decreasing)\s+hue)?)/)[1];
      parts[0] = parts[0].replace(/(^|\s)in\s+[\w-]+(\s+(longer|shorter|increasing|decreasing)\s+hue)?/, '').trim();
      if (!parts[0]) parts.shift();
    }
    const angle = (q) => (/turn$/.test(q) ? parseFloat(q) * 360 : /grad$/.test(q) ? parseFloat(q) * 0.9 : /rad$/.test(q) ? (parseFloat(q) * 180) / Math.PI : parseFloat(q));
    if (f[2] === 'linear') {
      let a = 180;
      if (/^to /.test(parts[0])) {
        const q = parts.shift().slice(3);
        a = {top: 0, right: 90, bottom: 180, left: 270}[q] ?? ((d) => (/top/.test(q) ? (/right/.test(q) ? d : 360 - d) : /right/.test(q) ? 180 - d : 180 + d))((Math.atan2(b.h, b.w) * 180) / Math.PI);
      } else if (/^[-+.\d]+(deg|turn|rad|grad)$/.test(parts[0]) || parts[0] === '0') a = angle(parts.shift());
      const s = Math.sin((a * Math.PI) / 180), c = -Math.cos((a * Math.PI) / 180), len = (Math.abs(b.w * s) + Math.abs(b.h * c)) / 2, cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      line = [cx - s * len, cy - c * len, cx + s * len, cy + c * len];
      long = 2 * len;
    } else if (f[2] === 'conic') {
      const a = /^(from|at)\b/.test(parts[0]) ? parts.shift() : '', [x, y] = position(a.split(/\bat\s+/)[1] || '50% 50%', b.w, b.h);
      turn = angle((a.match(/from\s+(\S+)/) || [0, '0'])[1]) / 360 || 0;
      m = mul(m, [1, 0, 0, 1, b.x + x, b.y + y]);
      long = 360;
    } else {
      let round = 'ellipse', size = [], reach = 'farthest-corner', cx = b.w / 2, cy = b.h / 2;
      if (/^(circle|ellipse|closest|farthest|at\b|[\d.])/.test(parts[0])) {
        const [a, at] = parts.shift().split(/\bat\s+/);
        if (at) [cx, cy] = position(at, b.w, b.h);
        size = split(a).filter((e) => /^([\d.]|calc)/.test(e));
        if (/circle/.test(a) || (size.length === 1 && !/ellipse/.test(a))) round = 'circle';
        reach = (a.match(/(closest|farthest)-(side|corner)/) || [reach])[0];
      }
      const near = /closest/.test(reach), X = near ? Math.min(cx, b.w - cx) : Math.max(cx, b.w - cx), Y = near ? Math.min(cy, b.h - cy) : Math.max(cy, b.h - cy), corner = /corner/.test(reach);
      let rx = corner ? X * Math.SQRT2 : X, ry = corner ? Y * Math.SQRT2 : Y;
      if (round === 'circle') rx = ry = corner ? Math.hypot(X, Y) : near ? Math.min(X, Y) : Math.max(X, Y);
      if (size.length) [rx, ry] = [num(size[0], b.w), num(size[1] ?? size[0], b.h)];
      if (!(rx > 0 && ry > 0)) return null;
      m = mul(m, [rx, 0, 0, ry, b.x + cx, b.y + cy]);
      long = rx;
    }
    const place = (q) => (f[2] === 'conic' && !/%$/.test(q) ? angle(q) / 360 : num(q, long) / long);
    let stops = [];
    for (const q of parts) {
      const a = split(q), i = a.findIndex((e) => !/^([-+.\d]|calc\()/.test(e));
      if (i < 0) {
        this.warn('a gradient with a hint between two colours is drawn without it');
        continue;
      }
      const name = a.splice(i, 1)[0], c = name === 'transparent' ? [0, 0, 0, 0] : (space ? wide : parseColor)(/^currentcolor$/i.test(name) ? st.s.color || '#000' : name);
      if (!c) this.warn(`Unknown colour ${name}`);
      for (const at of a.length ? a.map(place) : [null]) stops.push([at, ...(c || [0, 0, 0, 0])]);
    }
    if (!stops.length) return null;
    if (stops[0][0] === null) stops[0][0] = 0;
    if (stops[stops.length - 1][0] === null) stops[stops.length - 1][0] = 1;
    for (let i = 1, top = stops[0][0]; i < stops.length; i++) if (stops[i][0] !== null) top = stops[i][0] = Math.max(stops[i][0], top);
    for (let i = 1; i < stops.length; i++) if (stops[i][0] === null) {
      let j = i;
      while (stops[j][0] === null) j++;
      const a = stops[i - 1][0], d = (stops[j][0] - a) / (j - i + 1);
      for (let e = i; e < j; e++) stops[e][0] = a + d * (e - i + 1);
    }
    if (space && space !== 'srgb') {
      const fine = [[stops[0][0], ...stops[0].slice(1).map((v) => Math.min(1, Math.max(0, v)))]];
      for (let i = 1; i < stops.length; i++) {
        const [p, q] = [stops[i - 1], stops[i]], mix = mixer(space, p.slice(1), q.slice(1));
        if (q[0] > p[0]) for (let e = 1; e < 24; e++) fine.push([p[0] + ((q[0] - p[0]) * e) / 24, ...mix(e / 24)]);
        fine.push([q[0], ...mix(1)]);
      }
      stops = fine;
    }
    // a repeating one starts again after its last colour
    const [s0, s1] = [stops[0][0], stops[stops.length - 1][0]], again = f[1] && s1 > s0;
    if (again && line) {
      const [x1, y1, x2, y2] = line;
      line = [x1 + (x2 - x1) * s0, y1 + (y2 - y1) * s0, x1 + (x2 - x1) * s1, y1 + (y2 - y1) * s1];
      for (const s of stops) s[0] = (s[0] - s0) / (s1 - s0);
    } else if (again) {
      // written out to the end: a turn, or as far as the box reaches
      const far = f[2] === 'conic' ? 1 : (Math.hypot(b.w, b.h) / long) * 1.01, all = [];
      for (let k = Math.floor(-s0 / (s1 - s0)); s0 + k * (s1 - s0) < far && all.length < 4000; k++) for (const s of stops) all.push([s[0] + k * (s1 - s0), ...s.slice(1)]);
      if (f[2] === 'radial') {
        m = mul(m, [far, 0, 0, far, 0, 0]);
        for (const s of all) s[0] /= far;
      }
      stops = all;
    }
    return this.gradient(st, stops, st.alpha ?? 1, m, line, {css: true, turn, spread: again && line ? 'repeat' : undefined});
  }

  /** The dot or the number before an item of a list. */
  bullet(b, st) {
    const kind = b.s.listStyleType || (b.up && b.up.n && b.up.n.t === 'ol' ? 'decimal' : 'disc'), first = this.firstRow(b);
    if (kind === 'none' || !first) return;
    const [t, r] = first, rtl = b.s.direction === 'rtl', y = t.Y + r.base, size = this.layout.size(b.s), color = b.s.color || '#000';
    if (/disc|circle|square/.test(kind)) {
      const asc = Math.round(shape(' ', this.layout.font(b.s)).ascent), w = Math.trunc((Math.trunc((asc * 2) / 3) + 1) / 2), off = Math.trunc((asc * 2) / 3) + 7, x = Math.round(rtl ? b.X + b.w + off - w : b.X - off), top = y - asc + Math.trunc((3 * (asc - Math.trunc((asc * 2) / 3))) / 2);
      if (kind === 'circle') this.shape(rectPath(x + 0.5, top + 0.5, w - 1, w - 1, w / 2 - 0.5), {...st, s: {fill: 'none', stroke: color, strokeWidth: 1}});
      else this.shape(rectPath(x, top, w, w, kind === 'square' ? 0 : w / 2), {...st, s: {fill: color}});
      return;
    }
    if (!/decimal/.test(kind)) this.warn(`listStyle ${kind} is drawn as numbers`);
    const nr = b.up.kids.filter((k) => k.n && k.n.t === 'li').indexOf(b) + 1, text = `${nr}.`, L = shape(text, this.layout.font(b.s)), gap = shape(' ', this.layout.font(b.s)).width;
    this.word({s: b.s, L, w: text, up: r.base, down: 0}, st, rtl ? b.X + b.w + gap : b.X - L.width - gap, y, size);
  }
  firstRow(b) {
    for (const k of b.kids) {
      if (k.mark) continue;
      const q = k.kind === 'text' ? k.rows && k.rows[0] && [k, k.rows[0]] : this.firstRow(k);
      if (q) return q;
    }
    return null;
  }

  /** How far each element of a line of text reaches in it. */
  spans(r) {
    const seen = new Map();
    for (const i of r.row) if (!i.mark) for (const e of i.within) {
      if (!seen.has(e)) seen.set(e, {x0: Infinity, x1: -Infinity, first: false, last: false});
      const q = seen.get(e), step = (k) => (i.steps || []).find(([o, side]) => o === e && side === k)?.[2];
      const from = step('before'), to = step('after');
      q.x0 = Math.min(q.x0, from === undefined ? i.x + (i.within.indexOf(e) === 0 ? 0 : i.before && !from ? i.before : 0) : i.x + (i.before || 0) - from);
      q.x1 = Math.max(q.x1, to === undefined ? i.x + i.width - (i.after || 0) : i.x + i.width - (i.after || 0) + to);
      if (i.heads?.has(e)) q.first = true;
      if (i.tails?.has(e)) q.last = true;
      q.dx = i.dx || 0;
      q.dy = i.dy || 0;
      q.raise = i.raise || 0;
      q.alpha = i.alpha;
    }
    return seen;
  }
  /** The lines of a run of text. */
  rows(b, st) {
    const lay = this.layout;
    for (const r of b.rows || []) {
      // boxes go by where the line is, letters by the whole pixel next to it
      const line = b.Y + r.base, base = this.dot(line, 1);
      if (!st.collect) {
        // boxes of the elements in the line lie behind its letters, the outer ones first
        for (const [e, q] of this.spans(r)) {
          const {css} = e;
          if (e.s.visibility === 'hidden' || !(css.backgroundColor || set(css.backgroundImage) || set(css.boxShadow) || ['Top', 'Right', 'Bottom', 'Left'].some((k) => set(css[`border${k}Style`])) || outlineOf(css).s !== 'none')) continue;
          const g = lay.room(e.s, shape(' ', lay.font(e.s))), y = line - g.asc - e.pad[0] - q.raise + q.dy, size = lay.size(e.s);
          const box = {n: e.n, css, s: e.s, X: q.x0 + q.dx, Y: y, w: q.x1 - q.x0, h: g.asc + g.desc + e.pad[0] + e.pad[1], kids: [], pd: [0, 0, 0, 0], bd: ['Top', 'Right', 'Bottom', 'Left'].map((k) => (set(css[`border${k}Style`]) ? len(css[`border${k}Width`], 0, size) || 0 : 0))};
          // broken into lines, it is open where the line breaks
          const [l, t] = e.s.direction === 'rtl' ? [q.last, q.first] : [q.first, q.last], open = {};
          if (!l) open.borderTopLeftRadius = open.borderBottomLeftRadius = box.bd[3] = 0;
          if (!t) open.borderTopRightRadius = open.borderBottomRightRadius = box.bd[1] = 0;
          box.css = {...css, ...open};
          const at = this.snap(box), round = this.corners(box.css, at);
          if (/\btext\b/.test(css.backgroundClip || '')) {
            const p = new Poly(4096), {pass} = st, before = pass.clip;
            for (const i of r.row) if (i.w !== undefined && !i.space && i.within.includes(e)) this.word(i, {...st, collect: p}, i.x + (i.before || 0) + (i.dx || 0), base - (i.raise || 0) + (i.dy || 0));
            pass.clip = pass.addClip(p.n ? pass.cover(p) : null);
            this.back(box, {...css, backgroundClip: undefined}, st, at, round);
            pass.clip = before;
          } else this.skin(box, {...st, s: e.s, alpha: (st.alpha ?? 1) * (q.alpha ?? 1)}, at, round);
        }
      }
      // letters of one look that stand together, with the lines under and over them first and those through them last
      for (let k = 0, z; k < r.row.length; k = z) {
        const i = r.row[k];
        z = k + 1;
        if (i.mark || i.br) continue;
        if (i.atom) {
          if (!i.atom.apartly && !(st.collect && i.atom.kind === 'picture')) st.collect ? this.letters(i.atom, st) : this.child(i.atom, st);
          continue;
        }
        if (i.s.visibility === 'hidden') continue;
        const lined = i.s.decor && !st.collect, words = [], q = i.alpha === undefined ? st : {...st, alpha: (st.alpha ?? 1) * i.alpha};
        while (lined && z < r.row.length && r.row[z].w !== undefined && r.row[z].s === i.s && r.row[z].no === i.no) z++;
        for (const j of r.row.slice(k, z)) words.push([j, j.x + (j.before || 0) + (j.dx || 0), (j.seat ? this.dot(line - j.seat, 1) + j.seat : base) - (j.raise || 0) + (j.dy || 0)]);
        const run = lined && {s: i.s, x0: Math.min(...words.map((v) => v[1])), x1: Math.max(...words.map(([j, x]) => x + j.L.width)), y: words[0][2], under: (d) => line - (d.e?.raise || 0) + (i.dy || 0), start: (d) => Math.min(...r.row.filter((j) => !j.mark && !j.br && (!d.e || j.within.includes(d.e))).map((j) => j.x + (j.before || 0))) + (i.dx || 0), letters: lay.font(i.s), words: words.filter(([j]) => !j.space).map(([j, x, y]) => [j.L, x, y]), k: this.scale, off: this.off};
        // each piece of text has a line of its own
        const parts = !run ? [] : !i.parts ? [run] : [0, ...i.parts].map((v, j, a) => (i.s.direction === 'rtl' ? {...run, x0: run.x1 - (a[j + 1] ?? run.x1 - run.x0), x1: run.x1 - v} : {...run, x0: run.x0 + v, x1: run.x0 + (a[j + 1] ?? run.x1 - run.x0)}));
        for (const p of parts) this.decorate(p, q);
        for (const [j, x, y] of words) if (!j.space) this.word(j, q, x, y);
        for (const p of parts) this.decorate(p, q, true);
      }
    }
  }
  /** The lines of `text-decoration` at letters that reach from x0 to x1 and stand on y: under and over them, or (`after`) through
   *  them. `under(d)`: the baseline that a line under them goes by, which is that of the element that asks for it; in a drawing
   *  there is none, and lines are painted as the letters are. `start(d)`: where the whole line begins. `letters`: how they are shaped, `words`: [letters, x, y] of what a
   *  line stays away from, `k`: dots per pixel, `off`: how far whole dots are from those of the page. */
  decorate({s, x0, x1, y: foot, under, start, letters, words, k, off: [dx, dy] = [0, 0]}, st, after = false) {
    const m = mul(st.m, [1, 0, 0, 1, -dx, -dy]), on = m[1] || m[2] ? (x) => x : (x) => (Math.round(m[0] * x + m[4]) - m[4]) / m[0], alpha = st.alpha ?? 1, own = !under;
    [x0, x1, foot] = [x0 + dx, x1 + dx, foot + dy];
    for (const d of s.decor) for (const which of after ? ['through'] : ['under', 'over']) {
      if (!d[which]) continue;
      const r = ruler(d, which, own ? letters : this.layout.font(d.s), letters, k, x0, x1, own || which !== 'under' ? foot : under(d) + dy, start ? start(d) + dx : x0), more = 1 / k;
      const holes = after || s.textDecorationSkipInk === 'none' ? [] : words.flatMap(([L, x, y]) => gaps(L, r.from + 0.5 / k - y - dy, r.to - 0.5 / k - y - dy).map(([a, b]) => [on(x + dx + a - r.off), on(x + dx + b + r.off)]));
      const parts = pieces(x0, x1, holes), paint = r.solid ? r.solid.flatMap(([y, h]) => parts.flatMap(([a, b]) => rectPath(a, y, b - a, h))) : null;
      const draw = (q) => {
        if (paint) return this.shape(paint, q);
        const before = q.pass.clip;
        if (r.cut || holes.length) q.pass.clip = q.pass.addClip(q.pass.cover(flatten(parts.flatMap(([a, b]) => (r.cut ? rectPath(a, r.from, b - a, r.to - r.from) : rectPath(a - (a === x0 ? 9 : 0), r.from - more, b - a + (a === x0 ? 9 : 0) + (b === x1 ? 9 : 0), r.to - r.from + 2 * more))), q.m, this.a.clear(), TOL)));
        this.stroke(r.line, {...q, s: {...q.s, stroke: q.s.fill, strokeLinejoin: 'miter', strokeDasharray: 'none', ...r.s}});
        q.pass.clip = before;
        return undefined;
      };
      if (set(s.textShadow)) this.shadows(s, m, scaleOf(m), (to, fill, blur) => this.soft(draw, {...st, alpha, m: to, s: {color: s.color, fill}}, [x0, r.from - more, x1, r.to + more], blur));
      draw(own && paint ? {...st, s: d.s} : {...st, m, alpha, s: {color: s.color, fill: own ? d.s.fill ?? '#000' : d.color}});
    }
  }
  /** Calls f(where, colour, blur) for each shadow of letters, the last one first. `k`: dots per pixel. */
  shadows(s, m, k, f) {
    const color = s.WebkitTextFillColor || s.color || '#000';
    for (const d of split(s.textShadow, ',').reverse()) {
      const a = split(d), ci = a.findIndex((v) => !/^[-+.\d]/.test(v)), l = a.filter((_, j) => j !== ci).map((v) => len(v, 0, this.layout.size(s)) || 0);
      f(mul([1, 0, 0, 1, (l[0] || 0) * k, (l[1] || 0) * k], m), ci < 0 || /^currentcolor$/i.test(a[ci]) ? color : a[ci], ((l[2] || 0) / 2) * k);
    }
  }

  /** One word with its baseline at (x, y). The shadow is that of the letters without their outline, and it lies on the
   *  outline when that is drawn first: so does Chrome. */
  word(i, st, x, y) {
    let m = mul(st.m, [1, 0, 0, 1, x, y]), {ops} = i.L;
    const rest = st.rest ?? this.upright(st.m), size = this.layout.size(i.s);
    if (rest && !m[1] && !m[2]) ({m, ops} = this.seat(m, 0, ops, i.L.marks, rest));
    if (st.collect) return void flatten(ops, m, st.collect, TOL);
    const color = i.s.WebkitTextFillColor || i.s.color || '#000', box = [0, -(i.up ?? size), i.L.width, i.down ?? size];
    const [w, ...c] = i.s.WebkitTextStroke ? split(i.s.WebkitTextStroke) : [i.s.WebkitTextStrokeWidth || 0, i.s.WebkitTextStrokeColor || 'currentColor'], thick = len(w, 0, size) || 0;
    const s = {color: i.s.color, fill: color, stroke: thick ? c.join(' ') || 'currentColor' : 'none', strokeWidth: thick, strokeLinejoin: 'miter', paintOrder: i.s.paintOrder};
    const k = scaleOf(m), q = {...st, m, s, alpha: st.alpha ?? 1, ink: inked(size * k)}, letters = {...s, stroke: 'none'}, first = String(s.paintOrder || '').trim().startsWith('stroke');
    if (first) this.stroke(ops, q);
    if (set(i.s.textShadow)) this.shadows(i.s, m, k, (to, fill, blur) => this.soft(ops, {...q, m: to, s: {...letters, fill}}, box, blur));
    this.shape(ops, {...q, s: letters});
    if (!first) this.stroke(ops, q);
    return undefined;
  }

  /** A mask made of gradients: what it does not cover is not seen. */
  veil(b, st) {
    const {css} = b, {pass} = st, v = css.maskImage ?? css.WebkitMaskImage ?? css.mask ?? css.WebkitMask, box = this.snap(b);
    const before = pass.clip, meet = /intersect|source-in/.test(css.maskComposite ?? css.WebkitMaskComposite ?? ''), pick = (k) => css[`mask${k}`] ?? css[`WebkitMask${k}`];
    const end = () => {
      pass.clip = before;
      pass.endMask(true);
    };
    if (!meet) pass.begin();
    pass.clip = 0;
    for (const one of split(v, ',')) {
      const g = split(one).find((q) => /(gradient|url)\(/.test(q));
      if (meet) pass.begin(), (pass.clip = 0);
      if (g) this.layer(g, pick('Size') ?? 'auto', pick('Position') ?? '0% 0%', pick('Repeat') ?? 'repeat', {...st, alpha: 1}, box, [box, [[0, 0], [0, 0], [0, 0], [0, 0]]]);
      if (meet) end();
    }
    if (!meet) end();
  }
}
export const veiled = (css) => /gradient\(|url\(\s*['"]?(?!#)/.test(css.maskImage ?? css.WebkitMaskImage ?? css.mask ?? css.WebkitMask ?? '');
