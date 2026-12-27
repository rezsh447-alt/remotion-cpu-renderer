/** The shapes of CSS as outlines: inset(), rect(), xywh(), circle(), ellipse(), polygon() and path(). */
import {ellipsePath, fitting, parsePath, pointsPath, roundPath} from './geom.mjs';
import {position} from './html.mjs';
import {len, split} from './values.mjs';

const four = (v) => {
  const [a, b = a, c = a, d = b] = split(v);
  return [a, b, c, d];
};
/** Radii of the corners, [x, y] four times, from what stands in `border-radius`: "10px 20% / 5px". */
const rounds = (v, w, h, size) => {
  const [x, y] = split(v, '/').map(four);
  return fitting(x.map((q, i) => [Math.max(0, len(q, w, size) || 0), Math.max(0, len((y || x)[i], h, size) || 0)]), w, h);
};

/** A shape inside the box {x, y, w, h}: {ops, evenodd, m}, `m` when the outline has a place of its own; null for what is no shape. `size`: of a letter. */
export function shapeOf(value, b, size) {
  const f = String(value).match(/^([\w-]+)\(([^]*)\)$/);
  if (!f) return null;
  const kind = f[1].toLowerCase(), all = split(f[2]), at = (v, rel) => len(v, rel, size) || 0;
  if (kind === 'inset' || kind === 'rect' || kind === 'xywh') {
    const i = all.indexOf('round'), v = i < 0 ? all : all.slice(0, i);
    let x, y, w, h;
    if (kind === 'inset') {
      const [t, r, o, l] = four(v.join(' ')), left = at(l, b.w), top = at(t, b.h);
      [x, y, w, h] = [left, top, b.w - left - at(r, b.w), b.h - top - at(o, b.h)];
    } else if (kind === 'xywh') [x, y, w, h] = [at(v[0], b.w), at(v[1], b.h), at(v[2], b.w), at(v[3], b.h)];
    else {
      const [t, r, o, l] = v.map((q, k) => (q === 'auto' ? [0, b.w, b.h, 0][k] : at(q, k % 2 ? b.w : b.h)));
      [x, y, w, h] = [l, t, r - l, o - t];
    }
    if (!(w > 0 && h > 0)) return {ops: []};
    return {ops: i < 0 ? roundPath(b.x + x, b.y + y, w, h, SHARP) : roundPath(b.x + x, b.y + y, w, h, rounds(all.slice(i + 1).join(' '), w, h, size))};
  }
  if (kind === 'circle' || kind === 'ellipse') {
    const i = all.indexOf('at'), v = i < 0 ? all : all.slice(0, i), [x, y] = position(i < 0 ? '50% 50%' : all.slice(i + 1).join(' '), b.w, b.h), sides = [[Math.abs(x), Math.abs(b.w - x)], [Math.abs(y), Math.abs(b.h - y)]];
    const reach = (q, some, rel) => (q === undefined || q === 'closest-side' ? Math.min(...some.flat()) : q === 'farthest-side' ? Math.max(...some.flat()) : Math.max(0, at(q, rel)));
    const [rx, ry] = kind === 'circle' ? Array(2).fill(reach(v[0], sides, Math.sqrt((b.w * b.w + b.h * b.h) / 2))) : [reach(v[0], [sides[0]], b.w), reach(v[1] ?? v[0], [sides[1]], b.h)];
    return {ops: rx > 0 && ry > 0 ? ellipsePath(b.x + x, b.y + y, rx, ry) : []};
  }
  if (kind !== 'polygon' && kind !== 'path') return null;
  const v = split(f[2], ','), evenodd = v[0] === 'evenodd';
  if (/^(evenodd|nonzero)$/.test(v[0])) v.shift();
  if (kind === 'path') return {ops: parsePath(v.join(',').replace(/^['"]|['"]$/g, '')), evenodd, m: [1, 0, 0, 1, b.x, b.y]};
  return {ops: pointsPath(v.map((q) => split(q)).map(([x, y]) => [b.x + at(x, b.w), b.y + at(y, b.h)]), true), evenodd};
}
const SHARP = [[0, 0], [0, 0], [0, 0], [0, 0]];
