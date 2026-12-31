/** DOMMatrix, DOMPoint and DOMRect: what a page's code counts with. */
import {lift, mul4, parseTransform} from './geom.mjs';

const ID = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], RAD = Math.PI / 180;
const turn = (x, y, z, deg) => {
  const l = Math.hypot(x, y, z) || 1, c = Math.cos(deg * RAD), s = Math.sin(deg * RAD), k = 1 - c;
  [x, y, z] = [x / l, y / l, z / l];
  return [c + x * x * k, y * x * k + z * s, z * x * k - y * s, 0, x * y * k - z * s, c + y * y * k, z * y * k + x * s, 0, x * z * k + y * s, y * z * k - x * s, c + z * z * k, 0, 0, 0, 0, 1];
};
/** The matrix that undoes a 4x4 one, or null. */
function back4(m) {
  const a = Array.from({length: 4}, (_, r) => Array.from({length: 8}, (_, c) => (c < 4 ? m[4 * c + r] : c - 4 === r ? 1 : 0)));
  for (let c = 0; c < 4; c++) {
    let p = c;
    for (let r = c + 1; r < 4; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    if (!Math.abs(a[p][c])) return null;
    [a[c], a[p]] = [a[p], a[c]];
    const k = a[c][c];
    a[c] = a[c].map((v) => v / k);
    for (let r = 0; r < 4; r++) if (r !== c && a[r][c]) {
      const q = a[r][c];
      a[r] = a[r].map((v, i) => v - q * a[c][i]);
    }
  }
  return Array.from({length: 16}, (_, i) => a[i % 4][4 + Math.floor(i / 4)]);
}
const FLAT = {a: 0, b: 1, c: 4, d: 5, e: 12, f: 13}, names = [...Object.entries(FLAT), ...Array.from({length: 16}, (_, i) => [`m${Math.floor(i / 4) + 1}${(i % 4) + 1}`, i])];
const read = (v) => {
  if (v === undefined || v === '') return ID.slice();
  if (typeof v === 'string') {
    const m = parseTransform(v);
    return m.deep ? m.deep.slice() : lift(m);
  }
  if (v instanceof DOMMatrixReadOnly) return v.v.slice();
  if (typeof v[Symbol.iterator] === 'function') {
    const l = [...v].map(Number);
    if (l.length === 6) return lift(l);
    if (l.length === 16) return l;
    throw new TypeError('A matrix has 6 or 16 numbers');
  }
  const out = ID.slice();
  for (const [k, i] of names) if (v[k] !== undefined) out[i] = Number(v[k]);
  return out;
};
export class DOMMatrixReadOnly {
  constructor(v) { Object.defineProperty(this, 'v', {value: read(v), writable: true}); }
  static fromMatrix(v) { return new this(v); }
  static fromFloat32Array(v) { return new this(v); }
  static fromFloat64Array(v) { return new this(v); }
  get is2D() { return [2, 3, 6, 7, 8, 9, 11, 14].every((i) => !this.v[i]) && this.v[10] === 1 && this.v[15] === 1; }
  get isIdentity() { return this.v.every((q, i) => q === ID[i]); }
  /** As a canvas has it: six numbers. */
  get flat() { return [0, 1, 4, 5, 12, 13].map((i) => this.v[i]); }
  of(v) {
    const m = new DOMMatrix();
    m.v = v;
    return m;
  }
  multiply(m) { return this.of(mul4(this.v, read(m))); }
  translate(x = 0, y = 0, z = 0) { return this.of(mul4(this.v, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1])); }
  scale(x = 1, y = x, z = 1, ox = 0, oy = 0, oz = 0) { return this.of(mul4(this.v, [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, ox - ox * x, oy - oy * y, oz - oz * z, 1])); }
  scaleNonUniform(x = 1, y = 1) { return this.scale(x, y); }
  scale3d(k = 1, ox = 0, oy = 0, oz = 0) { return this.scale(k, k, k, ox, oy, oz); }
  rotate(x = 0, y, z) {
    if (y === undefined && z === undefined) [x, y, z] = [0, 0, x];
    return this.of(mul4(mul4(mul4(this.v, turn(0, 0, 1, z ?? 0)), turn(0, 1, 0, y ?? 0)), turn(1, 0, 0, x)));
  }
  rotateFromVector(x = 0, y = 0) { return this.rotate(x || y ? Math.atan2(y, x) / RAD : 0); }
  rotateAxisAngle(x = 0, y = 0, z = 0, deg = 0) { return this.of(x || y || z ? mul4(this.v, turn(x, y, z, deg)) : this.v.slice()); }
  skewX(deg = 0) { return this.of(mul4(this.v, lift([1, 0, Math.tan(deg * RAD), 1, 0, 0]))); }
  skewY(deg = 0) { return this.of(mul4(this.v, lift([1, Math.tan(deg * RAD), 0, 1, 0, 0]))); }
  flipX() { return this.of(mul4(this.v, lift([-1, 0, 0, 1, 0, 0]))); }
  flipY() { return this.of(mul4(this.v, lift([1, 0, 0, -1, 0, 0]))); }
  inverse() { return this.of(back4(this.v) ?? new Array(16).fill(NaN)); }
  transformPoint({x = 0, y = 0, z = 0, w = 1} = {}) {
    const {v} = this;
    return new DOMPoint(...[0, 1, 2, 3].map((i) => v[i] * x + v[4 + i] * y + v[8 + i] * z + v[12 + i] * w));
  }
  toFloat32Array() { return Float32Array.from(this.v); }
  toFloat64Array() { return Float64Array.from(this.v); }
  toString() { return this.is2D ? `matrix(${this.flat.join(', ')})` : `matrix3d(${this.v.join(', ')})`; }
  toJSON() { return {...Object.fromEntries(names.map(([k, i]) => [k, this.v[i]])), is2D: this.is2D, isIdentity: this.isIdentity}; }
}
for (const [k, i] of names) Object.defineProperty(DOMMatrixReadOnly.prototype, k, {get() { return this.v[i]; }, set(q) { if (this instanceof DOMMatrix) this.v[i] = Number(q); }, configurable: true});
export class DOMMatrix extends DOMMatrixReadOnly {
  take(m) {
    this.v = m.v;
    return this;
  }
  multiplySelf(m) { return this.take(this.multiply(m)); }
  preMultiplySelf(m) { return this.take(this.of(mul4(read(m), this.v))); }
  invertSelf() { return this.take(this.inverse()); }
  setMatrixValue(t) { return this.take(new DOMMatrix(t)); }
}
for (const k of ['translate', 'scale', 'scale3d', 'rotate', 'rotateFromVector', 'rotateAxisAngle', 'skewX', 'skewY']) DOMMatrix.prototype[`${k}Self`] = function (...a) { return this.take(this[k](...a)); };
export class DOMPoint {
  constructor(x = 0, y = 0, z = 0, w = 1) { Object.assign(this, {x, y, z, w}); }
  static fromPoint({x, y, z, w} = {}) { return new this(x, y, z, w); }
  matrixTransform(m) { return new DOMMatrixReadOnly(m).transformPoint(this); }
  toJSON() { return {...this}; }
}
export class DOMRect {
  constructor(x = 0, y = 0, width = 0, height = 0) { Object.assign(this, {x, y, width, height}); }
  static fromRect({x, y, width, height} = {}) { return new this(x, y, width, height); }
  get left() { return Math.min(this.x, this.x + this.width); }
  get right() { return Math.max(this.x, this.x + this.width); }
  get top() { return Math.min(this.y, this.y + this.height); }
  get bottom() { return Math.max(this.y, this.y + this.height); }
  toJSON() { return {...this, left: this.left, right: this.right, top: this.top, bottom: this.bottom}; }
}
