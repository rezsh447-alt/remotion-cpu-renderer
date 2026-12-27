import assert from 'node:assert/strict';
import test from 'node:test';
import {dashed, flatten, ID, parsePath, Poly, polyLength, stroke} from '../core/geom.mjs';

const area = (p) => {
  let sum = 0;
  for (let k = 0, s = 0; k < p.ends.length; s = p.ends[k++]) for (let i = s, j = p.ends[k] - 1; i < p.ends[k]; j = i++) sum += (p.x[j] * p.y[i] - p.x[i] * p.y[j]) / 2;
  return Math.abs(sum);
};
const line = (d) => flatten(parsePath(d), ID, new Poly(), 0.01);
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what || 'value'}: ${a} is not ${b} within ${tol}`);

test('path data: relative commands, arcs and short forms', () => {
  near(area(line('M10 10h20v20h-20z')), 400, 1e-9);
  near(area(line('M-50 0a50 50 0 1 0 100 0a50 50 0 1 0-100 0z')), Math.PI * 2500, 3);
  near(area(line('M0 0L10-5.5.5.5z')), area(line('M 0,0 L 10,-5.5 L 0.5,0.5 Z')), 1e-9);
});

test('stroke outlines have the right area for every cap', () => {
  const s = (cap) => area(stroke(line('M0 0L100 0'), 20, cap, 'miter', 4, 0.01, new Poly()));
  near(s('butt'), 2000, 1e-6, 'butt');
  near(s('square'), 2400, 1e-6, 'square');
  near(s('round'), 2000 + Math.PI * 100, 1, 'round');
});

test('round caps bulge outwards at both ends', () => {
  const p = stroke(line('M0 0L100 0'), 20, 'round', 'round', 4, 0.01, new Poly()), xs = [...p.x.slice(0, p.n)];
  near(Math.min(...xs), -10, 0.05, 'left end');
  near(Math.max(...xs), 110, 0.05, 'right end');
});

test('dashes keep their lengths and their phase', () => {
  const d = dashed(line('M0 0L100 0'), [30, 10], 5, new Poly());
  near(polyLength(d), 25 + 30 + 25, 1e-9);
  assert.equal(d.x[1], 25);
});

test('thinned lines stay within the tolerance of every left-out point', () => {
  const pts = [];
  for (let i = 0; i <= 4000; i++) pts.push([i * 0.2, 40 * Math.sin(i / 90) + 0.03 * Math.sin(i * 7)]);
  const ops = pts.flatMap(([x, y], i) => [i ? 1 : 0, x, y]), p = flatten(ops, ID, new Poly(), 0.08, 0.05);
  assert.ok(p.n < 700, `${p.n} points are left`);
  let worst = 0, k = 0;
  for (const [x, y] of pts) {
    while (k < p.n - 2 && p.x[k + 1] < x) k++;
    const dx = p.x[k + 1] - p.x[k], dy = p.y[k + 1] - p.y[k];
    worst = Math.max(worst, Math.abs((x - p.x[k]) * dy - (y - p.y[k]) * dx) / Math.hypot(dx, dy));
  }
  assert.ok(worst <= 0.0501, `a point is ${worst} away`);
});

test('a line that turns straight back ends there, at every angle and width', () => {
  let seed = 1;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 3000; k++) {
    const x = rnd() * 1900, y = rnd() * 1000, a = rnd() * 20 - 10, b = rnd() * 20 - 10, t = rnd(), w = 1.6 + rnd() * 12;
    const p = stroke(flatten([0, x, y, 1, x + a, y + b, 1, x + a * t, y + b * t], ID, new Poly(), 0.08), w, 'butt', 'miter', 4, 0.05, new Poly());
    for (let i = 0; i < p.n; i++) assert.ok(Math.hypot(p.x[i] - x, p.y[i] - y) < Math.hypot(a, b) + 2.1 * w, `line ${k}: a corner at ${p.x[i]}, ${p.y[i]}`);
  }
});
