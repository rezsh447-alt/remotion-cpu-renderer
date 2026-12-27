/** Paths: parsing, flattening, dashes and stroke outlines. Plain float64 polylines, no dependencies. */
import {Cache} from './cache.mjs';

/** Growable set of polylines. `ends[k]` is the index one past contour k's last point. */
export class Poly {
  constructor(size = 1024) {
    this.x = new Float64Array(size);
    this.y = new Float64Array(size);
    this.bend = new Uint8Array(size); // 1: inside a curve, where a wide line turns round and never has a corner
    this.n = 0;
    this.ends = [];
    this.closed = [];
  }
  clear() {
    this.n = 0;
    this.ends.length = this.closed.length = 0;
    return this;
  }
  add(x, y, bend = 0) {
    if (this.n === this.x.length) {
      const X = new Float64Array(this.n * 2), Y = new Float64Array(this.n * 2), B = new Uint8Array(this.n * 2);
      X.set(this.x);
      Y.set(this.y);
      B.set(this.bend);
      this.x = X;
      this.y = Y;
      this.bend = B;
    }
    this.bend[this.n] = bend;
    this.x[this.n] = x;
    this.y[this.n++] = y;
  }
  end(closed) {
    const start = this.ends.length ? this.ends[this.ends.length - 1] : 0;
    if (this.n === start) return;
    this.ends.push(this.n);
    this.closed.push(closed);
  }
}

const M = 0, L = 1, C = 2, Z = 3;
const ARGS = {m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0};

function arc(out, x0, y0, rx, ry, rot, large, sweep, x, y) {
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  if (!rx || !ry || (x0 === x && y0 === y)) return void out.push(L, x, y);
  const s = Math.sin((rot * Math.PI) / 180), c = Math.cos((rot * Math.PI) / 180);
  const dx = (x0 - x) / 2, dy = (y0 - y) / 2;
  const px = c * dx + s * dy, py = c * dy - s * dx;
  const over = (px * px) / (rx * rx) + (py * py) / (ry * ry);
  if (over > 1) {
    rx *= Math.sqrt(over);
    ry *= Math.sqrt(over);
  }
  const a = rx * rx * py * py + ry * ry * px * px;
  let k = Math.sqrt(Math.max(0, (rx * rx * ry * ry - a) / a));
  if (large === sweep) k = -k;
  const qx = (k * rx * py) / ry, qy = (-k * ry * px) / rx;
  const cx = c * qx - s * qy + (x0 + x) / 2, cy = s * qx + c * qy + (y0 + y) / 2;
  const t0 = Math.atan2((py - qy) / ry, (px - qx) / rx);
  let dt = Math.atan2((-py - qy) / ry, (-px - qx) / rx) - t0;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9)), d = dt / n, h = (4 / 3) * Math.tan(d / 4);
  const at = (u, v) => [cx + c * rx * u - s * ry * v, cy + s * rx * u + c * ry * v];
  for (let i = 0; i < n; i++) {
    const a0 = t0 + i * d, a1 = a0 + d;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    out.push(C, ...at(c0 - h * s0, s0 + h * c0), ...at(c1 + h * s1, s1 - h * c1), ...(i === n - 1 ? [x, y] : at(c1, s1)));
  }
}

const parsed = new Cache(3e6, (ops, d) => ops.length + d.length / 8 + 30);
/** SVG path data as a flat [op, coords...] array with ops M L C Z only. Results are cached. */
export function parsePath(d) {
  let out = parsed.get(d);
  if (out) return out;
  out = [];
  const n = d.length;
  let i = 0, x = 0, y = 0, sx = 0, sy = 0, cx = 0, cy = 0, last = '';
  const skip = () => {
    while (i < n) {
      const c = d.charCodeAt(i);
      if (c === 32 || c === 44 || (c >= 9 && c <= 13)) i++;
      else break;
    }
  };
  const num = () => {
    skip();
    const a = i;
    let c = d.charCodeAt(i);
    if (c === 43 || c === 45) c = d.charCodeAt(++i);
    while (c >= 48 && c <= 57) c = d.charCodeAt(++i);
    if (c === 46) {
      c = d.charCodeAt(++i);
      while (c >= 48 && c <= 57) c = d.charCodeAt(++i);
    }
    if (c === 101 || c === 69) {
      c = d.charCodeAt(++i);
      if (c === 43 || c === 45) c = d.charCodeAt(++i);
      while (c >= 48 && c <= 57) c = d.charCodeAt(++i);
    }
    return a === i ? NaN : +d.slice(a, i);
  };
  const flag = () => {
    skip();
    return d[i++] === '1';
  };
  let cmd = '';
  while (true) {
    skip();
    if (i >= n) break;
    const ch = d[i], low = ch.toLowerCase();
    if (low in ARGS) {
      cmd = ch;
      i++;
    } else if (!cmd || cmd === 'z' || cmd === 'Z') break;
    const k = cmd.toLowerCase(), rel = k === cmd, bx = rel ? x : 0, by = rel ? y : 0;
    if (k === 'z') {
      out.push(Z);
      x = sx;
      y = sy;
    } else if (k === 'a') {
      const rx = num(), ry = num(), rot = num(), la = flag(), sw = flag(), ex = num() + bx, ey = num() + by;
      if (!(ex === ex && ey === ey)) break;
      arc(out, x, y, rx, ry, rot, la, sw, ex, ey);
      x = ex;
      y = ey;
    } else {
      const v = [];
      for (let q = 0; q < ARGS[k]; q++) v.push(num());
      if (v.some((e) => e !== e)) break;
      if (k === 'm') {
        x = sx = v[0] + bx;
        y = sy = v[1] + by;
        out.push(M, x, y);
        cmd = rel ? 'l' : 'L';
      } else if (k === 'l') out.push(L, (x = v[0] + bx), (y = v[1] + by));
      else if (k === 'h') out.push(L, (x = v[0] + bx), y);
      else if (k === 'v') out.push(L, x, (y = v[0] + by));
      else {
        let x1, y1, x2, y2;
        if (k === 'c') [x1, y1, x2, y2] = [v[0] + bx, v[1] + by, v[2] + bx, v[3] + by];
        else if (k === 's') [x1, y1, x2, y2] = [/[cs]/.test(last) ? 2 * x - cx : x, /[cs]/.test(last) ? 2 * y - cy : y, v[0] + bx, v[1] + by];
        const ex = v[v.length - 2] + bx, ey = v[v.length - 1] + by;
        if (k === 'q' || k === 't') {
          const qx = k === 'q' ? v[0] + bx : /[qt]/.test(last) ? 2 * x - cx : x;
          const qy = k === 'q' ? v[1] + by : /[qt]/.test(last) ? 2 * y - cy : y;
          out.push(C, x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey), ex, ey);
          cx = qx;
          cy = qy;
        } else {
          out.push(C, x1, y1, x2, y2, ex, ey);
          cx = x2;
          cy = y2;
        }
        x = ex;
        y = ey;
      }
    }
    last = k;
  }
  parsed.set(d, out);
  return out;
}

const K = 0.5522847498307936;
export const ellipsePath = (cx, cy, rx, ry) => {
  const a = rx * K, b = ry * K;
  return [M, cx + rx, cy, C, cx + rx, cy + b, cx + a, cy + ry, cx, cy + ry, C, cx - a, cy + ry, cx - rx, cy + b, cx - rx, cy,
    C, cx - rx, cy - b, cx - a, cy - ry, cx, cy - ry, C, cx + a, cy - ry, cx + rx, cy - b, cx + rx, cy, Z];
};
export const rectPath = (x, y, w, h, rx = 0, ry = rx) => {
  rx = Math.min(rx, w / 2);
  ry = Math.min(ry, h / 2);
  if (!(rx > 0 && ry > 0)) return [M, x, y, L, x + w, y, L, x + w, y + h, L, x, y + h, Z];
  const a = rx * (1 - K), b = ry * (1 - K), X = x + w, Y = y + h;
  return [M, x + rx, y, L, X - rx, y, C, X - a, y, X, y + b, X, y + ry, L, X, Y - ry, C, X, Y - b, X - a, Y, X - rx, Y,
    L, x + rx, Y, C, x + a, Y, x, Y - b, x, Y - ry, L, x, y + ry, C, x, y + b, x + a, y, x + rx, y, Z];
};
/** Radii [x, y] of four corners that are too large for a box shrink together, as CSS says. */
export const fitting = (r, w, h) => {
  const f = Math.min(1, w / (r[0][0] + r[1][0]), w / (r[3][0] + r[2][0]), h / (r[0][1] + r[3][1]), h / (r[1][1] + r[2][1]));
  return f < 1 ? r.map(([x, y]) => [x * f, y * f]) : r;
};
/** A box with a radius [x, y] for each corner, from the upper left one round. */
export function roundPath(x, y, w, h, r) {
  const [[a, b]] = r;
  if (r.every((q) => q[0] === a && q[1] === b)) return rectPath(x, y, w, h, a, b);
  const X = x + w, Y = y + h, [tl, tr, br, bl] = r, k = 1 - K;
  return [M, x + tl[0], y, L, X - tr[0], y, C, X - tr[0] * k, y, X, y + tr[1] * k, X, y + tr[1], L, X, Y - br[1], C, X, Y - br[1] * k, X - br[0] * k, Y, X - br[0], Y,
    L, x + bl[0], Y, C, x + bl[0] * k, Y, x, Y - bl[1] * k, x, Y - bl[1], L, x, y + tl[1], C, x, y + tl[1] * k, x + tl[0] * k, y, x + tl[0], y, Z];
}
export const pointsPath = (pts, close) => {
  const v = typeof pts === 'string' ? (pts.match(/[-+]?(?:\d*\.)?\d+(?:e[-+]?\d+)?/gi) || []).map(Number) : pts.flat();
  const out = [];
  for (let i = 0; i + 1 < v.length; i += 2) out.push(i ? L : M, v[i], v[i + 1]);
  if (close) out.push(Z);
  return out;
};

/** Flattens ops under the matrix [a b c d e f] into `out`; `tol` is the largest error in output units. Points of a
 *  polyline that lie within `fine` of a longer straight piece are left out, which thins coastlines drawn far below their detail. */
export function flatten(ops, m, out, tol = 0.08, fine = 0) {
  const [a, b, c, d, e, f] = m;
  // ax, ay: last kept point; hx, hy: a skipped point after it; (lx, ly), (rx, ry): directions that pass every skipped point
  let ax = 0, ay = 0, hx = 0, hy = 0, held = false, lx = 0, ly = 0, rx = 0, ry = 0, cone = false;
  const keep = (px, py) => {
    out.add(px, py);
    ax = px;
    ay = py;
    held = cone = false;
  };
  const line = (px, py) => {
    let dx = px - ax, dy = py - ay, len = dx * dx + dy * dy;
    if (held && ((cone && (lx * dy - ly * dx > 0 || rx * dy - ry * dx < 0)) || (px - hx) * (hx - ax) + (py - hy) * (hy - ay) < 0)) {
      keep(hx, hy);
      dx = px - ax;
      dy = py - ay;
      len = dx * dx + dy * dy;
    }
    hx = px;
    hy = py;
    held = true;
    if (len <= fine * fine) return;
    len = Math.sqrt(len);
    const s = fine / len, q = Math.sqrt(1 - s * s), x1 = q * dx - s * dy, y1 = q * dy + s * dx, x2 = q * dx + s * dy, y2 = q * dy - s * dx;
    if (!cone || lx * y1 - ly * x1 < 0) {
      lx = x1;
      ly = y1;
    }
    if (!cone || rx * y2 - ry * x2 > 0) {
      rx = x2;
      ry = y2;
    }
    cone = true;
  };
  const settle = () => {
    if (held) keep(hx, hy);
  };
  let i = 0, x = 0, y = 0, sx = 0, sy = 0, open = false;
  const start = () => {
    if (!open) {
      keep(x, y);
      open = true;
    }
  };
  while (i < ops.length) {
    const op = ops[i++];
    if (op !== L) settle();
    if (op === M) {
      if (open) out.end(false);
      open = false;
      const u = ops[i++], v = ops[i++];
      sx = x = a * u + c * v + e;
      sy = y = b * u + d * v + f;
    } else if (op === L) {
      start();
      const u = ops[i++], v = ops[i++];
      x = a * u + c * v + e;
      y = b * u + d * v + f;
      if (fine) line(x, y);
      else out.add(x, y);
    } else if (op === C) {
      start();
      const u1 = ops[i++], v1 = ops[i++], u2 = ops[i++], v2 = ops[i++], u3 = ops[i++], v3 = ops[i++];
      const x1 = a * u1 + c * v1 + e, y1 = b * u1 + d * v1 + f, x2 = a * u2 + c * v2 + e, y2 = b * u2 + d * v2 + f;
      const x3 = a * u3 + c * v3 + e, y3 = b * u3 + d * v3 + f;
      const dd = Math.max(Math.hypot(x - 2 * x1 + x2, y - 2 * y1 + y2), Math.hypot(x1 - 2 * x2 + x3, y1 - 2 * y2 + y3));
      const n = Math.min(200, Math.max(1, Math.ceil(Math.sqrt((0.75 * dd) / tol))));
      for (let k = 1; k < n; k++) {
        const t = k / n, s = 1 - t, p = s * s * s, q = 3 * s * s * t, r = 3 * s * t * t, w = t * t * t;
        out.add(p * x + q * x1 + r * x2 + w * x3, p * y + q * y1 + r * y2 + w * y3, 1);
      }
      keep((x = x3), (y = y3));
    } else {
      if (open) out.end(true);
      else if (i > 1) {
        out.add(x, y);
        out.end(true);
      }
      open = false;
      x = sx;
      y = sy;
    }
  }
  settle();
  if (open) out.end(false);
  return out;
}

export function polyLength(p) {
  let len = 0;
  for (let k = 0, s = 0; k < p.ends.length; s = p.ends[k++]) {
    const e = p.ends[k];
    for (let i = s + 1; i < e; i++) len += Math.hypot(p.x[i] - p.x[i - 1], p.y[i] - p.y[i - 1]);
    if (p.closed[k]) len += Math.hypot(p.x[s] - p.x[e - 1], p.y[s] - p.y[e - 1]);
  }
  return len;
}

/** Cuts polylines into dashes. `dash` and `offset` are in the same units as the points. */
export function dashed(p, dash, offset, out) {
  let total = dash.reduce((s, v) => s + v, 0);
  if (!(total > 0) || dash.some((v) => v < 0)) return p;
  if (dash.length % 2) {
    dash = [...dash, ...dash];
    total *= 2;
  }
  for (let k = 0, s = 0; k < p.ends.length; s = p.ends[k++]) {
    const e = p.ends[k], n = e - s + (p.closed[k] ? 1 : 0);
    let pos = ((offset % total) + total) % total, j = 0;
    while (pos > dash[j] || (pos && pos === dash[j])) {
      pos -= dash[j];
      j = (j + 1) % dash.length;
    }
    let left = dash[j] - pos, on = j % 2 === 0, budget = 20000;
    // the first dash of a ring waits: the last one may run into it, with a joint between them
    const head = p.closed[k] && on ? [] : null;
    let waits = !!head;
    const put = (x, y, bend) => (waits ? head.push(x, y, bend) : out.add(x, y, bend)), cut = () => (waits ? (waits = false) : out.end(false));
    if (on) put(p.x[s], p.y[s], 0);
    for (let i = 1; i < n; i++) {
      const a = s + i - 1, b = s + (i % (e - s));
      const x0 = p.x[a], y0 = p.y[a], dx = p.x[b] - x0, dy = p.y[b] - y0, len = Math.hypot(dx, dy);
      let at = 0;
      while (len - at > left && budget-- > 0) {
        at += left;
        const x = x0 + (dx * at) / len, y = y0 + (dy * at) / len;
        put(x, y, 0);
        if (on) cut();
        on = !on;
        j = (j + 1) % dash.length;
        left = dash[j];
      }
      left -= len - at;
      if (on) put(p.x[b], p.y[b], p.bend[b]);
    }
    if (head) {
      const whole = waits;
      waits = false;
      for (let i = on && !whole ? 3 : 0; i < head.length; i += 3) out.add(head[i], head[i + 1], head[i + 2]);
      out.end(false);
    } else if (on) out.end(false);
  }
  return out;
}

/** Outlines polylines as contours of one orientation, for a nonzero fill. `err` is the largest curve error. */
export function stroke(p, width, cap, join, limit, err, out) {
  const h = width / 2, step = 2 * Math.acos(Math.max(0.2, 1 - err / Math.max(h, err)));
  const X = [], Y = [], N = [], O = [], D = [], B = [];
  let lx = [], ly = [], rx = [], ry = [];
  const arcTo = (cx, cy, ax, ay, sweep, px, py) => {
    const n = Math.ceil(Math.abs(sweep) / step);
    for (let q = 1; q < n; q++) {
      const t = (sweep * q) / n, c = Math.cos(t), s = Math.sin(t);
      px.push(cx + ax * c - ay * s);
      py.push(cy + ax * s + ay * c);
    }
  };
  const emit = (px, py) => {
    let area = 0;
    for (let i = 0, j = px.length - 1; i < px.length; j = i++) area += px[j] * py[i] - px[i] * py[j];
    if (area <= 0) for (let i = 0; i < px.length; i++) out.add(px[i], py[i]);
    else for (let i = px.length - 1; i >= 0; i--) out.add(px[i], py[i]);
    out.end(true);
  };
  const flush = () => {
    if (lx.length > 1) {
      for (let i = 0; i < lx.length; i++) out.add(lx[i], ly[i]);
      for (let i = rx.length - 1; i >= 0; i--) out.add(rx[i], ry[i]);
      out.end(true);
    }
    lx = [];
    ly = [];
    rx = [];
    ry = [];
  };
  const pair = (x, y, nx, ny) => {
    lx.push(x + nx);
    ly.push(y + ny);
    rx.push(x - nx);
    ry.push(y - ny);
  };
  for (let k = 0, s = 0; k < p.ends.length; s = p.ends[k++]) {
    X.length = Y.length = N.length = O.length = D.length = B.length = 0;
    const e = p.ends[k];
    for (let i = s; i < e; i++) {
      const j = X.length - 1;
      if (j < 0 || Math.abs(p.x[i] - X[j]) + Math.abs(p.y[i] - Y[j]) > 1e-7) {
        X.push(p.x[i]);
        Y.push(p.y[i]);
        B.push(p.bend[i]);
      }
    }
    let closed = p.closed[k], n = X.length;
    if (closed && n > 1 && Math.abs(X[0] - X[n - 1]) + Math.abs(Y[0] - Y[n - 1]) < 1e-7) {
      X.pop();
      Y.pop();
      B.pop();
      n--;
    }
    if (n < 2) {
      if (cap === 'round') {
        const px = [X[0] + h], py = [Y[0]];
        arcTo(X[0], Y[0], h, 0, 2 * Math.PI, px, py);
        emit(px, py);
      } else if (cap === 'square') emit([X[0] - h, X[0] + h, X[0] + h, X[0] - h], [Y[0] - h, Y[0] - h, Y[0] + h, Y[0] + h]);
      continue;
    }
    // a line there and back has no ends, but a joint at each
    const ends = n === 2 && closed ? (join === 'round' ? 'round' : 'butt') : cap;
    if (n === 2) closed = false;
    const segs = closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % n, dx = X[j] - X[i], dy = Y[j] - Y[i], len = Math.hypot(dx, dy);
      N.push((-dy / len) * h);
      O.push((dx / len) * h);
      D.push(len);
    }
    // A joint is shared (one offset point on each side) when that is as exact as `err` and the inner side has room.
    const smooth = (a, b) => {
      const cos = (N[a] * N[b] + O[a] * O[b]) / (h * h);
      if (cos < 0.3) return 0;
      const tan = Math.sqrt(Math.max(0, (1 - cos) / (1 + cos)));
      if (h * tan > Math.min(D[a], D[b])) return 0;
      if ((join !== 'miter' || B[b]) && h * (Math.sqrt(2 / (1 + cos)) - 1) > err) return 0;
      return 1 + cos;
    };
    const corner = (i, a, b) => {
      const cr = N[a] * O[b] - O[a] * N[b], cos = (N[a] * N[b] + O[a] * O[b]) / (h * h), g = cr > 0 ? -1 : 1;
      if (Math.abs(cr) < 1e-9 * h * h && cos > 0) return;
      const px = [X[i], X[i] + g * N[a]], py = [Y[i], Y[i] + g * O[a]];
      const how = B[i] ? 'round' : join, turn = Math.atan2(cr, cos * h * h);
      if (how === 'round') arcTo(X[i], Y[i], g * N[a], g * O[a], cr > 0 ? turn : -Math.abs(turn), px, py); // straight back: round the far side
      else if (how === 'miter' && 1 + cos > 1e-6 && 2 / (1 + cos) <= limit * limit) { // straight back: rounding may even put it below 0
        px.push(X[i] + (g * (N[a] + N[b])) / (1 + cos));
        py.push(Y[i] + (g * (O[a] + O[b])) / (1 + cos));
      }
      px.push(X[i] + g * N[b]);
      py.push(Y[i] + g * O[b]);
      emit(px, py);
    };
    let first = 0;
    if (closed) {
      while (first < n && smooth((first + n - 1) % n, first)) first++;
      if (first === n) {
        for (let i = 0; i < n; i++) {
          const a = (i + n - 1) % n, q = smooth(a, i);
          pair(X[i], Y[i], (N[a] + N[i]) / q, (O[a] + O[i]) / q);
        }
        for (let i = 0; i < n; i++) out.add(lx[i], ly[i]);
        out.end(true);
        for (let i = n - 1; i >= 0; i--) out.add(rx[i], ry[i]);
        out.end(true);
        lx = [];
        ly = [];
        rx = [];
        ry = [];
        continue;
      }
      corner(first, (first + n - 1) % n, first);
    }
    const at = (i) => (first + i) % n;
    if (!closed && ends === 'round') {
      arcTo(X[0], Y[0], -N[0], -O[0], -Math.PI, lx, ly);
      lx.unshift(X[0] - N[0]);
      ly.unshift(Y[0] - O[0]);
      lx.push(X[0] + N[0]);
      ly.push(Y[0] + O[0]);
    } else if (!closed && ends === 'square') pair(X[0] - O[0], Y[0] + N[0], N[0], O[0]);
    else pair(X[first], Y[first], N[first], O[first]);
    for (let i = 1; i < segs; i++) {
      const v = at(i), a = at(i - 1), q = smooth(a, v);
      if (q) pair(X[v], Y[v], (N[a] + N[v]) / q, (O[a] + O[v]) / q);
      else {
        pair(X[v], Y[v], N[a], O[a]);
        flush();
        corner(v, a, v);
        pair(X[v], Y[v], N[v], O[v]);
      }
    }
    const z = closed ? first : n - 1, w = at(segs - 1);
    if (!closed && ends === 'square') pair(X[z] + O[w], Y[z] - N[w], N[w], O[w]);
    else {
      pair(X[z], Y[z], N[w], O[w]);
      if (!closed && ends === 'round') {
        arcTo(X[z], Y[z], N[w], O[w], -Math.PI, lx, ly);
      }
    }
    flush();
  }
  return out;
}

export const mul = (p, q) => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3],
  p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];
export const inv = (m) => {
  const d = m[0] * m[3] - m[1] * m[2] || 1e-30;
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
};
export const ID = [1, 0, 0, 1, 0, 0];
export const scaleOf = (m) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

const transforms = new Cache(10000), SPACE = /\b(matrix3d|translate3d|translateZ|scale3d|scaleZ|rotateX|rotateY|rotate3d|perspective)\s*\(/;
/** Matrices of space, 4x4, column by column. */
const lift = ([a, b, c, d, e, f]) => [a, b, 0, 0, c, d, 0, 0, 0, 0, 1, 0, e, f, 0, 1];
const mul4 = (p, q) => Array.from({length: 16}, (_, i) => p[i % 4] * q[i - (i % 4)] + p[(i % 4) + 4] * q[i - (i % 4) + 1] + p[(i % 4) + 8] * q[i - (i % 4) + 2] + p[(i % 4) + 12] * q[i - (i % 4) + 3]);
/** One function that leaves the plane, or null for the others. Angles are in degrees. */
function space(name, v) {
  if (name === 'matrix3d') return v;
  if (name === 'translate3d' || name === 'translateZ') return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...(name === 'translateZ' ? [0, 0, v[0]] : [v[0], v[1] || 0, v[2] || 0]), 1];
  if (name === 'scale3d' || name === 'scaleZ') return name === 'scaleZ' ? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, v[0], 0, 0, 0, 0, 1] : [v[0], 0, 0, 0, 0, v[1], 0, 0, 0, 0, v[2], 0, 0, 0, 0, 1];
  if (name === 'perspective') return v[0] >= 0 ? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -1 / Math.max(1, v[0]), 0, 0, 0, 1] : null;
  if (!/^rotate(X|Y|3d)$/.test(name)) return null;
  let [x, y, z, a] = name === 'rotateX' ? [1, 0, 0, v[0]] : name === 'rotateY' ? [0, 1, 0, v[0]] : v;
  const l = Math.hypot(x, y, z);
  if (!l) return null;
  [x, y, z] = [x / l, y / l, z / l];
  const s = Math.sin((a * Math.PI) / 180), c = Math.cos((a * Math.PI) / 180), k = 1 - c;
  return [c + x * x * k, y * x * k + z * s, z * x * k - y * s, 0, x * y * k - z * s, c + y * y * k, z * y * k + x * s, 0, x * z * k + y * s, y * z * k - x * s, c + z * z * k, 0, 0, 0, 0, 1];
}
/** SVG and CSS transform lists. Lengths may end in px, angles in deg, rad or turn. What leaves the plane is seen from straight above;
 *  the result then has `deep`: whether it is seen in perspective (`far`), stands out of the plane (`out`) or shows its back (`back`). */
export function parseTransform(t) {
  if (!t || t === 'none') return ID;
  let m = transforms.get(t);
  if (m) return m;
  m = ID;
  const r = (d) => (d * Math.PI) / 180;
  let M = SPACE.test(t) ? lift(ID) : null;
  for (const [, name, body] of t.matchAll(/([a-zA-Z0-9]+)\s*\(([^)]*)\)/g)) {
    const v = body.trim().split(/[\s,]+/).map((s) => (/turn$/.test(s) ? parseFloat(s) * 360 : /g?rad$/.test(s) ? parseFloat(s) * (/grad$/.test(s) ? 0.9 : 180 / Math.PI) : parseFloat(s))), own = M && space(name, v);
    if (own) {
      M = mul4(M, own);
      continue;
    }
    let q = ID;
    if (name === 'matrix') q = v;
    else if (name === 'translate') q = [1, 0, 0, 1, v[0], v[1] || 0];
    else if (name === 'translateX') q = [1, 0, 0, 1, v[0], 0];
    else if (name === 'translateY') q = [1, 0, 0, 1, 0, v[0]];
    else if (name === 'scale') q = [v[0], 0, 0, v[1] ?? v[0], 0, 0];
    else if (name === 'scaleX') q = [v[0], 0, 0, 1, 0, 0];
    else if (name === 'scaleY') q = [1, 0, 0, v[0], 0, 0];
    else if (name === 'skewX') q = [1, 0, Math.tan(r(v[0])), 1, 0, 0];
    else if (name === 'skewY') q = [1, Math.tan(r(v[0])), 0, 1, 0, 0];
    else if (name === 'rotate' || name === 'rotateZ') {
      const c = Math.cos(r(v[0])), s = Math.sin(r(v[0])), x = v[1] || 0, y = v[2] || 0;
      q = [c, s, -s, c, x - c * x + s * y, y - s * x - c * y];
    }
    if (M) M = mul4(M, lift(q));
    else m = mul(m, q);
  }
  if (M) {
    const w = M[15], some = (...i) => i.some((k) => Math.abs(M[k]) > 1e-9);
    // behind the eye there is nothing to see
    m = w > 0 ? [M[0] / w, M[1] / w, M[4] / w, M[5] / w, M[12] / w, M[13] / w] : [0, 0, 0, 0, 0, 0];
    const front = (M[5] * M[10] - M[6] * M[9]) * M[0] - (M[1] * M[10] - M[2] * M[9]) * M[4] + (M[1] * M[6] - M[2] * M[5]) * M[8], back = (M[0] * M[5] - M[1] * M[4]) * front < 0;
    if (some(2, 3, 6, 7, 14) || back) m.deep = {far: some(3, 7), out: some(2, 6, 14), back};
  }
  transforms.set(t, m);
  return m;
}
