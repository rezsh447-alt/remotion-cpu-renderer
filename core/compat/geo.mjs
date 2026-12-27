/** d3-geo with faster paths: they reach the renderer as numbers instead of text, and on a globe the land that lies wholly on
 *  the near or the far side skips the clipping. The picture stays the same. */
import {geoArea, geoCircle as circle, geoOrthographic as orthographic, geoPath as printed, geoRotation} from 'd3-geo';
import {Cache} from '../cache.mjs';
export * from 'd3-geo';

const M = 0, L = 1, Z = 3, round = (v) => Math.round(v * 1000) / 1000;

/** Stands in for a path string: the renderer reads `ops`, and any string operation prints the usual text first. */
export class PathData {
  constructor(ops) {
    this.ops = ops;
  }
  toString() {
    if (this.text === undefined) {
      const out = [];
      for (let i = 0; i < this.ops.length; ) {
        const op = this.ops[i++];
        out.push(op === M ? 'M' : op === L ? 'L' : 'Z');
        if (op !== Z) out.push(round(this.ops[i++]), ',', round(this.ops[i++]));
      }
      this.text = out.join('');
    }
    return this.text;
  }
  get length() {
    return this.toString().length;
  }
}
for (const k of Object.getOwnPropertyNames(String.prototype))
  if (!(k in PathData.prototype) && typeof String.prototype[k] === 'function') PathData.prototype[k] = function (...a) {
    return this.toString()[k](...a);
  };

class Recorder {
  constructor() {
    this.ops = [];
  }
  moveTo(x, y) {
    this.ops.push(M, x, y);
  }
  lineTo(x, y) {
    this.ops.push(L, x, y);
  }
  closePath() {
    this.ops.push(Z);
  }
  arc(x, y, r) {
    for (let i = 1; i < 24; i++) this.lineTo(x + r * Math.cos((i * Math.PI) / 12), y + r * Math.sin((i * Math.PI) / 12));
    this.closePath();
  }
}

const globes = new WeakSet(), solids = new WeakMap(), RAD = Math.PI / 180;
export function geoOrthographic() {
  const p = orthographic();
  globes.add(p);
  return p;
}
const circles = new Cache(4096);
/** Circles with the same centre and radius are the same object, so that a globe's fixed features count as drawn again. */
export function geoCircle() {
  const p = circle(), set = {};
  const make = (...a) => {
    if (a.length || typeof set.center === 'function' || typeof set.radius === 'function') return p(...a);
    const key = `${set.center}|${set.radius}|${set.precision}`;
    return circles.get(key) || circles.set(key, p());
  };
  for (const k of ['center', 'radius', 'precision']) make[k] = (...a) => {
    if (!a.length) return p[k]();
    set[k] = a[0];
    p[k](a[0]);
    return make;
  };
  return make;
}
const vector = ([lon, lat]) => [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)];

/** Unit vectors, bounding cap and longest edge of a polygon that is drawn again and again; null if it is a one-off or
 *  covers more than half the sphere. */
function solid(rings) {
  const known = solids.get(rings);
  if (known !== 1) {
    if (known === undefined) solids.set(rings, 1);
    return known || null;
  }
  let s = null;
  if (geoArea({type: 'Polygon', coordinates: rings}) < 2 * Math.PI) {
    const parts = rings.map((ring) => new Float64Array(ring.flatMap(vector))), c = [0, 0, 0];
    for (let i = 0; i < parts[0].length; i++) c[i % 3] += parts[0][i];
    const len = Math.hypot(...c);
    let near = 1, edge = 0;
    for (const v of parts)
      for (let i = 0; i < v.length; i += 3) {
        near = Math.min(near, (v[i] * c[0] + v[i + 1] * c[1] + v[i + 2] * c[2]) / len);
        if (i) edge = Math.max(edge, Math.hypot(v[i] - v[i - 3], v[i + 1] - v[i - 2], v[i + 2] - v[i - 1]));
      }
    if (len > 0 && near > 0.01) s = {parts, c: c.map((q) => q / len), sin: Math.sqrt(Math.max(0, 1 - near * near)), edge};
  }
  solids.set(rings, s);
  return s;
}
const polygons = (o, out = []) => {
  if (o.type === 'FeatureCollection') o.features.every((f) => polygons(f, out)) || (out.other = true);
  else if (o.type === 'Feature') return o.geometry ? polygons(o.geometry, out) : out;
  else if (o.type === 'GeometryCollection') o.geometries.every((g) => polygons(g, out)) || (out.other = true);
  else if (o.type === 'MultiPolygon') out.push(...o.coordinates);
  else if (o.type === 'Polygon') out.push(o.coordinates);
  else out.other = true;
  return out.other ? null : out;
};
/** Draws polygons on a globe, leaving only those that cross the horizon to d3. False when this is not such a drawing. */
function globe(proj, object, ops, d3) {
  if (!globes.has(proj) || proj.clipAngle() !== 90 || proj.clipExtent() || proj.angle() || proj.reflectX() || proj.reflectY()) return false;
  const list = polygons(object);
  if (!list) return false;
  const turn = geoRotation(proj.rotate()), X = vector(turn([0, 0])), Y = vector(turn([90, 0])), Zed = vector(turn([0, 90]));
  const k = proj.scale(), [tx, ty] = proj.translate();
  for (const rings of list) {
    const s = solid(rings), facing = s && X[0] * s.c[0] + Y[0] * s.c[1] + Zed[0] * s.c[2];
    if (s && facing < -s.sin - 1e-3) continue;
    if (!s || facing < s.sin + 1e-3 || k * s.edge * s.edge > 0.8) {
      d3({type: 'Polygon', coordinates: rings});
      continue;
    }
    for (const v of s.parts) {
      for (let i = 0; i < v.length - 3; i += 3)
        ops().push(i ? L : M, tx + k * (X[1] * v[i] + Y[1] * v[i + 1] + Zed[1] * v[i + 2]), ty - k * (X[2] * v[i] + Y[2] * v[i + 1] + Zed[2] * v[i + 2]));
      ops().push(Z);
    }
  }
  return true;
}

/** Coordinates in steps of 1/k, for a film that asks for short paths (`digits`): its dashes are counted along them. */
const cut = (ops, k) => {
  for (let i = 0; i < ops.length; ) if (ops[i++] !== Z) for (let c = 0; c < 2; c++, i++) ops[i] = Math.round(ops[i] * k) / k;
  return ops;
};

export function geoPath(projection, context) {
  const rec = new Recorder(), p = printed(projection, context || rec);
  let steps = 0;
  const path = (object, ...rest) => {
    if (context || !object || !projection || !globe(projection, object, () => rec.ops, p)) {
      const r = p(object, ...rest);
      if (context) return r;
    }
    const {ops} = rec;
    rec.ops = [];
    return ops.length ? new PathData(steps ? cut(ops, steps) : ops) : null;
  };
  for (const k of ['area', 'measure', 'bounds', 'centroid']) path[k] = p[k];
  for (const k of ['projection', 'pointRadius']) path[k] = (...a) => (a.length ? (p[k](...a), path) : p[k] ? p[k]() : null);
  path.digits = (...a) => {
    if (!a.length) return p.digits();
    p.digits(a[0]);
    steps = a[0] !== null && a[0] < 3 ? 10 ** Math.floor(a[0]) : 0;
    return path;
  };
  path.context = (...a) => {
    if (!a.length) return context || null;
    context = a[0];
    p.context(context || rec);
    return path;
  };
  return path;
}
