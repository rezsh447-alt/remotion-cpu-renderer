/** Planes in space: 4x4 matrices column by column, what the eye sees of a plane, and which plane lies in front of which. */
import {ID, lift, mul4} from './geom.mjs';

export const STILL = lift(ID);
export const moved4 = (x, y, z = 0) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
/** Seen from the distance d, straight above (x, y). */
export const seen4 = (d, x, y) => mul4(mul4(moved4(x, y), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -1 / Math.max(1, d), 0, 0, 0, 1]), moved4(-x, -y));
/** What a matrix makes of a plane, without its depth: what stands in that plane stands on the screen from then on. */
export const pressed = (M) => [M[0], M[1], 0, M[3], M[4], M[5], 0, M[7], 0, 0, 1, 0, M[12], M[13], 0, M[15]];
/** True when nothing leaves the plane that it lies in. */
export const level = (M) => [2, 3, 6, 7, 14].every((k) => Math.abs(M[k]) < 1e-9) && Math.abs(M[15] - 1) < 1e-9;
/** The matrix of the plane when it is not seen in perspective: parallel lines stay parallel. */
export function affine(M) {
  const w = M[15];
  return w > 0 && Math.abs(M[3]) < 1e-9 * w && Math.abs(M[7]) < 1e-9 * w ? [M[0] / w, M[1] / w, M[4] / w, M[5] / w, M[12] / w, M[13] / w] : null;
}
const three = (a, b, c, d, e, f, g, h, i) => a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
/** True when the plane shows its back. */
export function turned(M) {
  const [a, b, c, d, e, f, g, h, i, j, k, l, m, n, o, p] = M;
  const all = a * three(f, g, h, j, k, l, n, o, p) - e * three(b, c, d, j, k, l, n, o, p) + i * three(b, c, d, f, g, h, n, o, p) - m * three(b, c, d, f, g, h, j, k, l);
  return all * three(a, b, d, e, f, h, m, n, p) < 0;
}
/** From pixels of the screen to places in the plane, 3x3 row by row, so that what lies before the eye has a third number above zero. */
export function back3(M) {
  const [a, b, c, d, e, f, g, h, i] = [M[0], M[4], M[12], M[1], M[5], M[13], M[3], M[7], M[15]], D = three(a, b, c, d, e, f, g, h, i);
  return Math.abs(D) < 1e-12 ? null : [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d].map((v) => v / D);
}
const NEAR = 1e-3;
/** The part of a rectangle of the plane that is before the eye and inside `view`: corners {x, y, z: on the screen, u, v: in the plane}. */
export function visible(M, [x0, y0, x1, y1], view) {
  let list = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([u, v]) => [M[0] * u + M[4] * v + M[12], M[1] * u + M[5] * v + M[13], M[2] * u + M[6] * v + M[14], M[3] * u + M[7] * v + M[15], u, v]);
  const sides = [(p) => p[3] - NEAR];
  if (view) sides.push((p) => p[0] - view[0] * p[3], (p) => view[2] * p[3] - p[0], (p) => p[1] - view[1] * p[3], (p) => view[3] * p[3] - p[1]);
  for (const side of sides) list = halved(list, side)[0];
  return list.map(([x, y, z, w, u, v]) => ({x: x / w, y: y / w, z: z / w, u, v}));
}
/** Cuts a polygon in two where `side` is zero; `cut` are the places on the line. */
function halved(list, side) {
  const more = [], less = [], cut = [], at = list.map(side);
  list.forEach((p, i) => {
    const q = list[(i + 1) % list.length], a = at[i], b = at[(i + 1) % list.length];
    if (a >= 0) more.push(p);
    if (a <= 0) less.push(p);
    if (a * b < 0) {
      const k = a / (a - b), m = p.map((v, j) => v + (q[j] - v) * k);
      more.push(m);
      less.push(m);
      cut.push(m);
    } else if (a === 0) cut.push(p);
  });
  return [more, less, cut];
}
/** [x0, y0, x1, y1] of what is seen of a rectangle of the plane, or null. */
export function covered(M, box, view) {
  const p = visible(M, box, view);
  return p.length < 3 ? null : [Math.min(...p.map((q) => q.x)), Math.min(...p.map((q) => q.y)), Math.max(...p.map((q) => q.x)), Math.max(...p.map((q) => q.y))];
}
/** How much larger than itself the plane is seen, across and down, where it is seen largest. */
export function growth(M, points) {
  const most = [0, 0];
  for (const {x, y, u, v} of points) {
    const w = M[3] * u + M[7] * v + M[15];
    most[0] = Math.max(most[0], Math.hypot(M[0] - x * M[3], M[1] - y * M[3]) / w);
    most[1] = Math.max(most[1], Math.hypot(M[4] - x * M[7], M[5] - y * M[7]) / w);
  }
  return most;
}

/** Planes from the farthest to the nearest. Each has `points` (see visible); one that goes through another is cut there. What comes back is
 *  {plane, cuts}: lines [a, b, c] of the screen, the piece lies where ax + by + c is above zero. The far one of two pieces goes on a little
 *  under the near one, so that nothing shines through between them. */
export function sorted(planes) {
  const out = [], pieces = planes.map((plane, i) => ({plane, i, cuts: [], list: plane.points.map((p) => [p.x, p.y, p.z])}));
  const visit = (list) => {
    if (!list.length) return;
    const [root, ...rest] = list, face = facing(root.list), near = [], far = [], same = [root];
    if (!face) {
      // seen from its edge or as small as a point: there is nothing to draw
      return visit(rest);
    }
    const {n, d} = face, side = (p) => n[0] * p[0] + n[1] * p[1] + n[2] * p[2] - d;
    for (const q of rest) {
      const at = q.list.map(side), up = Math.max(...at), down = Math.min(...at);
      if (up <= 0.1 && down >= -0.1) same.push(q);
      else if (down >= -0.05) near.push(q);
      else if (up <= 0.05) far.push(q);
      else {
        const [more, less, cut] = halved(q.list, side);
        const line = cut.length > 1 ? through(cut[0], cut[1]) : null, middle = more.reduce((m, p) => [m[0] + p[0] / more.length, m[1] + p[1] / more.length], [0, 0]);
        const s = line && line[0] * middle[0] + line[1] * middle[1] + line[2] < 0 ? -1 : 1, by = (k, grown) => (line ? [...q.cuts, [line[0] * k, line[1] * k, line[2] * k + grown]] : q.cuts);
        near.push({...q, list: more, cuts: by(s, 0)});
        far.push({...q, list: less, cuts: by(-s, 0.75)});
      }
    }
    visit(far);
    for (const q of same.sort((a, b) => a.i - b.i)) out.push({plane: q.plane, cuts: q.cuts});
    visit(near);
  };
  visit(pieces);
  return out;
}
/** The side of a polygon that looks at the eye: {n: its direction, d: how far it lies along it}. */
function facing(p) {
  const n = [0, 0, 0], c = [0, 0, 0];
  p.forEach((a, i) => {
    const b = p[(i + 1) % p.length];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
    a.forEach((v, k) => (c[k] += v / p.length));
  });
  const l = Math.hypot(...n) * (n[2] < 0 ? -1 : 1);
  if (Math.abs(l) < 1e-6) return null;
  const u = n.map((v) => v / l);
  return {n: u, d: u[0] * c[0] + u[1] * c[1] + u[2] * c[2]};
}
function through(a, b) {
  const x = b[0] - a[0], y = b[1] - a[1], l = Math.hypot(x, y);
  return l < 1e-6 ? null : [-y / l, x / l, (y * a[0] - x * a[1]) / l];
}
