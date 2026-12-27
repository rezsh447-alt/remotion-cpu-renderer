/** Coarse rasterizer. Bins outlines into 32x16 tiles (Madar's grid, see NOTICE) and writes one painter-ordered command list per
 *  tile. Coverage is exact area, so there is no limit on points, contours or holes. */
export const TW = 32, TH = 16;
export const OP = {FILL: 1, FULL: 2, MASK1: 3, CLIP: 4, PUSH: 5, POP: 6, POPMASK: 7, ZERO: 8};
const PAINT = 16, FULL = 1, PART = 2, DEPTH = 200;

/** Edges are kept in thousandths of a pixel from the corner of their tile: five 16-bit numbers. */
const EDGE = 1000;
// scratch space shared by every cover() call of this thread
let D = new Int32Array(1 << 12), K = new Int32Array(1 << 12), T = new Int32Array(1 << 12), S = new Int16Array(5 << 12), many = 0, most = 0;
const zeroed = (a, n) => (a.length < n ? new Int32Array(2 * n) : a.fill(0, 0, n));

/** A list that grows. It is used again and again; one that a heavy frame left far too large is given up. */
export class Grow {
  constructor(Type, size) {
    this.Type = Type;
    this.least = size;
    this.a = new Type(size);
    this.n = 0;
  }
  room(k) {
    if (this.n + k > this.a.length) {
      const b = new this.Type(Math.max(this.a.length * (this.a.length < 1 << 23 ? 2 : 1.4) | 0, this.n + k));
      b.set(this.view());
      this.a = b;
    }
    return this.a;
  }
  clear() {
    if (this.a.length > 16 * this.least && this.a.length > 4 * this.n) this.a = new this.Type(Math.max(this.least, 2 * this.n));
    this.n = 0;
    return this;
  }
  push(v) {
    this.room(1)[this.n++] = v;
  }
  view() {
    return this.a.subarray(0, this.n);
  }
}

/** Lists of finished pictures, used again by the next ones. */
const spare = [];
/** Gives up scratch space that only one heavy frame needed. */
export function tidy() {
  if (T.length > 1 << 16 && T.length > 4 * most) [T, S] = [new Int32Array(2 * most + 4096), new Int16Array(10 * most + 5 * 4096)];
  most = 0;
}
/** One picture: the frame itself, or an off-screen layer for a filter or a pattern. (ox, oy) is its device origin. */
export class Pass {
  /** `segs`: the list of edges that all pictures of a frame share. */
  constructor(w, h, ox, oy, segs) {
    this.w = w;
    this.h = h;
    this.ox = ox;
    this.oy = oy;
    this.cols = Math.ceil(w / TW);
    this.rows = Math.ceil(h / TH);
    const n = this.cols * this.rows;
    this.segs = segs;
    this.lists = spare.pop() || [new Grow(Float32Array, 1 << 10), new Grow(Int32Array, 1 << 12), new Grow(Int32Array, 1 << 10)];
    [this.paints, this.cmds, this.at] = this.lists;
    this.tileClip = new Int32Array(n);
    this.tileLayer = new Int32Array(n);
    this.reset = new Int32Array(n);
    this.clips = [null];
    this.layers = [null];
    this.layer = 0;
    this.clip = 0;
  }


  /** Bins closed contours. Returns the touched tiles with their segments and winding numbers. */
  cover(p, evenodd = false) {
    const {cols, rows, ox, oy} = this;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < p.n; i++) {
      const x = p.x[i], y = p.y[i];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    x0 -= ox;
    x1 -= ox;
    y0 -= oy;
    y1 -= oy;
    if (!(x1 > 0 && y1 > 0 && x0 < this.w && y0 < this.h)) return null;
    const c0 = Math.max(0, Math.floor(x0 / TW)), c1 = Math.min(cols - 1, Math.floor(x1 / TW));
    const r0 = Math.max(0, Math.floor(y0 / TH)), r1 = Math.min(rows - 1, Math.floor(y1 / TH));
    const nc = c1 - c0 + 1, nr = r1 - r0 + 1, stride = nc + 1;
    const delta = (D = zeroed(D, stride * nr)), count = (K = zeroed(K, nc * nr));
    many = 0;
    const put = (c, r, ax, ay, bx, by, ye) => {
      const t = (r - r0) * nc + c - c0, tx = c * TW, ty = r * TH;
      if (many === T.length) {
        const a = new Int32Array(2 * many), b = new Int16Array(10 * many);
        a.set(T);
        b.set(S);
        T = a;
        S = b;
      }
      const q = 5 * many;
      count[t]++;
      T[many++] = t;
      S[q] = (ax - tx) * EDGE + 0.5;
      S[q + 1] = (ay - ty) * EDGE + 0.5;
      S[q + 2] = (bx - tx) * EDGE + 0.5;
      S[q + 3] = (by - ty) * EDGE + 0.5;
      // 0: the left tile edge is not crossed; otherwise 1 + height of the crossing, negative when leaving to the left
      S[q + 4] = ye < 0 ? 0 : left * Math.floor((1 + ye - ty) * EDGE + 0.5);
    };
    let left = 1;
    const row = (r, ax, ay, bx, by) => {
      // one row: split at the vertical tile edges; the same floor() decides the winding deltas
      let c = Math.floor(ax / TW);
      const z = Math.floor(bx / TW), dir = z > c ? 1 : -1;
      left = dir;
      let px = ax, py = ay, ye = -1;
      while (c !== z) {
        const ex = (dir > 0 ? c + 1 : c) * TW;
        let ey = ay + ((ex - ax) * (by - ay)) / (bx - ax);
        ey = ay < by ? Math.min(by, Math.max(ay, ey)) : Math.max(by, Math.min(ay, ey));
        if (c >= c0 && c <= c1) put(c, r, px, py, ex, ey, dir > 0 ? ye : ey);
        c += dir;
        px = ex;
        py = ey;
        ye = dir > 0 ? ey : -1;
        if (dir > 0 && c > c1) return;
        if (dir < 0 && c < c0) return;
        if (dir > 0 && c < c0 && z >= c0) {
          // jump over the part left of the picture
          c = c0 - 1;
        } else if (dir < 0 && c > c1 && z <= c1) c = c1 + 1;
      }
      if (c >= c0 && c <= c1) put(c, r, px, py, bx, by, ye);
    };
    for (let k = 0, s = 0; k < p.ends.length; s = p.ends[k++]) {
      const e = p.ends[k];
      if (e - s < 2) continue;
      let ax = p.x[e - 1] - ox, ay = p.y[e - 1] - oy;
      for (let i = s; i < e; i++) {
        const bx = p.x[i] - ox, by = p.y[i] - oy;
        const top = Math.min(ay, by), bottom = Math.max(ay, by), west = Math.min(ax, bx);
        if (bottom >= r0 * TH && top < (r1 + 1) * TH && west < (c1 + 1) * TW && (ax !== bx || ay !== by)) {
          let ra = Math.floor(ay / TH);
          const rb = Math.floor(by / TH);
          if (ra === rb) {
            if (ra >= r0 && ra <= r1) row(ra, ax, ay, bx, by);
          } else {
            const dir = rb > ra ? 1 : -1, slope = (bx - ax) / (by - ay);
            let px = ax, py = ay;
            if (dir > 0 && ra < r0 - 1) {
              ra = r0 - 1;
              py = ra * TH;
              px = ax + (py - ay) * slope;
            } else if (dir < 0 && ra > r1 + 1) {
              ra = r1 + 1;
              py = (ra + 1) * TH;
              px = ax + (py - ay) * slope;
            }
            while (ra !== rb) {
              const line = dir > 0 ? ra + 1 : ra, ey = line * TH, ex = ax + (ey - ay) * slope;
              if (ra >= r0 && ra <= r1) row(ra, px, py, ex, ey);
              if (line >= r0 && line <= r1) {
                const c = Math.floor(ex / TW) + 1;
                if (c <= c1) delta[(line - r0) * stride + Math.max(0, c - c0)] -= dir;
              }
              ra += dir;
              px = ex;
              py = ey;
              if (ra < r0 && dir < 0) break;
              if (ra > r1 && dir > 0) break;
            }
            if (ra === rb && ra >= r0 && ra <= r1) row(ra, px, py, bx, by);
          }
        }
        ax = bx;
        ay = by;
      }
    }
    if (many > most) most = many;
    const base = this.segs.n / 5, segs = this.segs.room(5 * many), tile = [], info = [];
    let sum = base;
    for (let r = 0; r < nr; r++) {
      let wind = 0;
      for (let c = 0; c < nc; c++) {
        wind += delta[r * stride + c];
        const i = r * nc + c, n = count[i];
        if (n) {
          tile.push((r + r0) * cols + c + c0);
          info.push(sum, n, wind);
        } else if (evenodd ? wind & 1 : wind) {
          tile.push((r + r0) * cols + c + c0);
          info.push(0, 0, 1);
        }
        count[i] = sum;
        sum += n;
      }
    }
    for (let i = 0; i < many; i++) {
      const o = count[T[i]]++ * 5, q = i * 5;
      segs[o] = S[q];
      segs[o + 1] = S[q + 1];
      segs[o + 2] = S[q + 2];
      segs[o + 3] = S[q + 3];
      segs[o + 4] = S[q + 4];
    }
    this.segs.n += 5 * many;
    return tile.length ? {tile, info, evenodd} : null;
  }

  cmd(t, op, a, b, c) {
    this.at.push(t);
    const v = this.cmds.room(4), n = this.cmds.n;
    v[n] = op;
    v[n + 1] = a;
    v[n + 2] = b;
    v[n + 3] = c;
    this.cmds.n = n + 4;
  }

  /** A clip under the current one: draws are multiplied by its coverage. Set `pass.clip` to use it. */
  addClip(cov, parent = this.clip) {
    const state = new Uint8Array(this.cols * this.rows), index = cov && new Int32Array(this.cols * this.rows);
    if (cov) cov.tile.forEach((t, i) => {
      state[t] = cov.info[3 * i + 1] ? PART : FULL;
      index[t] = i;
    });
    this.clips.push({cov, state, index, parent});
    return this.clips.length - 1;
  }

  visible(t, clip) {
    for (let c = clip; c; c = this.clips[c].parent) if (!this.clips[c].state[t]) return false;
    return true;
  }
  /** False where the clip, or the clip of a layer around it, hides the whole tile. */
  shown(t) {
    if (this.clip && !this.visible(t, this.clip)) return false;
    for (let l = this.layer; l; l = this.layers[l].parent) if (this.layers[l].clip && !this.visible(t, this.layers[l].clip)) return false;
    return true;
  }

  syncClip(t, clip) {
    if (this.tileClip[t] === clip) return true;
    let fresh = false;
    for (let c = clip; c; c = this.clips[c].parent) {
      const q = this.clips[c];
      if (q.state[t] !== PART) continue;
      const i = q.index[t] * 3;
      this.cmd(t, OP.CLIP | (q.cov.evenodd ? 256 : 0), fresh ? 0 : 1, q.cov.info[i], (q.cov.info[i + 1] & 0xffff) | (q.cov.info[i + 2] << 16));
      fresh = true;
    }
    if (!fresh) this.cmd(t, OP.MASK1, 0, 0, 0);
    this.tileClip[t] = clip;
    return !fresh;
  }

  syncLayer(t, layer) {
    if (this.tileLayer[t] === layer) return;
    this.syncLayer(t, this.layers[layer].parent);
    this.cmd(t, OP.PUSH, 0, 0, 0);
    this.layers[layer].tiles.push(t);
    this.tileLayer[t] = layer;
  }

  /** `ink` 1..8: letters, by how light they are. */
  fill(cov, paint, opaque, ink = 0) {
    if (!cov) return;
    const {tile, info} = cov, rule = (cov.evenodd ? 256 : 0) | (ink << 9), clip = this.clip;
    for (let k = 0; k < tile.length; k++) {
      const t = tile[k], i = 3 * k;
      if (!this.shown(t)) continue;
      const full = !info[i + 1];
      if (full && opaque && !this.layer) {
        let hard = true;
        for (let c = clip; c; c = this.clips[c].parent) if (this.clips[c].state[t] === PART) hard = false;
        if (hard) {
          // an opaque tile hides everything below it
          this.reset[t] = this.at.n;
          this.tileClip[t] = -1;
        }
      }
      this.syncLayer(t, this.layer);
      this.syncClip(t, clip);
      if (full) this.cmd(t, OP.FULL, paint, 0, 0);
      else this.cmd(t, OP.FILL | rule, paint, info[i], (info[i + 1] & 0xffff) | (info[i + 2] << 16));
    }
  }

  begin() {
    let deep = 1;
    for (let l = this.layer; l; l = this.layers[l].parent) deep++;
    if (deep > DEPTH) throw new Error(`Groups with opacity, masks or blending lie more than ${DEPTH} deep in each other`);
    this.layers.push({parent: this.layer, tiles: [], clip: this.clip});
    return (this.layer = this.layers.length - 1);
  }

  /** Composites the open layer on the one below. */
  end(alpha = 1, blend = 0) {
    const L = this.layers[this.layer], a = new Int32Array(new Float32Array([alpha]).buffer)[0];
    this.layer = L.parent;
    for (const t of L.tiles) {
      this.syncClip(t, L.clip);
      this.cmd(t, OP.POP, blend, a, 0);
      this.tileLayer[t] = L.parent;
    }
  }

  /** Ends a mask layer: the layer below keeps only what the mask shows. */
  endMask(alphaMask) {
    const L = this.layers[this.layer], below = this.layers[L.parent], own = new Set(L.tiles);
    this.layer = L.parent;
    for (const t of L.tiles) {
      this.cmd(t, OP.POPMASK, alphaMask ? 1 : 0, 0, 0);
      this.tileLayer[t] = L.parent;
    }
    for (const t of below.tiles) if (!own.has(t)) this.cmd(t, OP.ZERO, 0, 0, 0);
  }

  paint(values) {
    const a = this.paints.room(PAINT), n = this.paints.n;
    a.fill(0, n, n + PAINT);
    for (let i = 0; i < values.length; i++) a[n + i] = values[i];
    this.paints.n += PAINT;
    return n / PAINT;
  }
  /** Writes an integer into a paint record (pool offsets do not fit a float). */
  setInt(paint, i, v) {
    new Int32Array(this.paints.a.buffer)[paint * PAINT + i] = v;
  }

  /** Groups the commands by tile, in painter order, without the hidden ones, and hands everything to `put(array)`. */
  finish(put) {
    const n = this.cols * this.rows, at = this.at.view(), src = this.cmds.a, tiles = new Int32Array(n + 1);
    for (let i = 0; i < at.length; i++) if (i >= this.reset[at[i]]) tiles[at[i] + 1]++;
    for (let i = 0; i < n; i++) tiles[i + 1] += tiles[i];
    const out = new Int32Array(tiles[n] * 4), next = tiles.slice();
    for (let i = 0; i < at.length; i++) {
      const t = at[i];
      if (i < this.reset[t]) continue;
      const o = next[t]++ * 4, q = i * 4;
      out[o] = src[q];
      out[o + 1] = src[q + 1];
      out[o + 2] = src[q + 2];
      out[o + 3] = src[q + 3];
    }
    const places = [put(tiles), put(out), put(this.paints.view())];
    for (const l of this.lists) l.clear();
    if (spare.length < 24) spare.push(this.lists);
    this.lists = null;
    return places;
  }
}
