/** WOFF and WOFF2 files as the plain font (sfnt) that is packed in them. WOFF2 follows the recommendation of the W3C: the outlines are taken
 *  apart into streams there and are put together again here. */
import zlib from 'node:zlib';

const TAGS = 'cmap head hhea hmtx maxp name OS/2 post cvt_ fpgm glyf loca prep CFF_ VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG_ sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill'.split(' ').map((t) => t.replace('_', ' '));

class Reader {
  constructor(bytes, at = 0) {
    this.b = bytes;
    this.at = at;
  }
  u8() { return this.b[this.at++]; }
  u16() { return (this.b[this.at++] << 8) | this.b[this.at++]; }
  u32() { return this.u16() * 65536 + this.u16(); }
  /** A number of one to three bytes. */
  short() {
    const c = this.u8();
    return c === 253 ? this.u16() : c === 255 ? this.u8() + 253 : c === 254 ? this.u8() + 506 : c;
  }
  /** A number of one to five bytes. */
  long() {
    let v = 0;
    for (let i = 0; i < 5; i++) {
      const c = this.u8();
      v = v * 128 + (c & 127);
      if (c < 128) return v;
    }
    throw new Error('a length in the font file is broken');
  }
  part(n) { return this.b.subarray(this.at, (this.at += n)); }
}

/** A font file from its tables: [tag, bytes]. They are looked up by name, so they have to be in order. */
function sfnt(flavor, tables) {
  tables.sort(([a], [b]) => (a < b ? -1 : 1));
  const n = tables.length, head = Buffer.alloc(12 + 16 * n), out = [head];
  let at = head.length;
  head.writeUInt32BE(flavor, 0);
  head.writeUInt16BE(n, 4);
  tables.forEach(([tag, data], i) => {
    head.write(tag, 12 + 16 * i, 'latin1');
    head.writeUInt32BE(at, 20 + 16 * i);
    head.writeUInt32BE(data.length, 24 + 16 * i);
    const pad = Buffer.alloc((data.length + 3) & ~3);
    pad.set(data);
    out.push(pad);
    at += pad.length;
  });
  return Buffer.concat(out);
}
function woff(file) {
  const r = new Reader(file, 4), flavor = r.u32(), tables = [];
  r.at = 12;
  const n = r.u16();
  r.at = 44;
  for (let i = 0; i < n; i++) {
    const tag = file.toString('latin1', r.at, r.at + 4);
    r.at += 4;
    const from = r.u32(), packed = r.u32(), size = r.u32();
    r.u32();
    const raw = file.subarray(from, from + packed);
    tables.push([tag, packed < size ? zlib.inflateSync(raw) : raw]);
  }
  return sfnt(flavor, tables);
}

/** The outlines of all letters. Returns [glyf, loca with long places, the left edge of each letter]. */
function outlines(data) {
  const r = new Reader(data);
  r.u16();
  const flags = r.u16(), count = r.u16();
  r.u16();
  const sizes = Array.from({length: 7}, () => r.u32()), [contours, points, marks, coords, parts, boxes, codes] = sizes.map((n) => new Reader(r.part(n)));
  const overlaps = flags & 1 ? r.part((count + 7) >> 3) : null, boxed = boxes.part(((count + 31) >> 5) << 2);
  const loca = Buffer.alloc(4 * (count + 1)), left = new Int16Array(count), out = [];
  let size = 0, room = new Uint8Array(4096), n = 0;
  const need = (k) => {
    if (n + k > room.length) {
      const more = new Uint8Array(2 * (n + k));
      more.set(room);
      room = more;
    }
  };
  const u8 = (v) => void (room[n++] = v), u16 = (v) => void ((room[n++] = v >> 8), (room[n++] = v));
  const copy = (from, k) => {
    need(k);
    room.set(from.part(k), n);
    n += k;
  };
  let xs = new Int16Array(1024), ys = new Int16Array(1024), on = new Uint8Array(1024);
  for (let g = 0; g < count; g++) {
    loca.writeUInt32BE(size, 4 * g);
    const kind = contours.u16(), own = boxed[g >> 3] & (128 >> (g & 7));
    if (!kind) continue;
    n = 0;
    need(10);
    u16(kind);
    if (own) {
      left[g] = (boxes.b[boxes.at] << 8) | boxes.b[boxes.at + 1];
      copy(boxes, 8);
    } else n = 10;
    if (kind === 0xffff) {
      let more = true, hints = false;
      while (more) {
        const f = (parts.b[parts.at] << 8) | parts.b[parts.at + 1];
        copy(parts, 4 + (f & 1 ? 4 : 2) + (f & 8 ? 2 : f & 64 ? 4 : f & 128 ? 8 : 0));
        hints ||= !!(f & 256);
        more = !!(f & 32);
      }
      if (hints) {
        const k = coords.short();
        need(2 + k);
        u16(k);
        copy(codes, k);
      }
    } else {
      let all = 0;
      need(10 + 2 * kind + 2);
      for (let c = 0; c < kind; c++) {
        all += points.short();
        u16(all - 1);
      }
      if (all > xs.length) [xs, ys, on] = [new Int16Array(2 * all), new Int16Array(2 * all), new Uint8Array(2 * all)];
      let x = 0, y = 0, x0 = 32767, y0 = 32767, x1 = -32768, y1 = -32768;
      const sign = (f, v) => (f & 1 ? v : -v);
      for (let i = 0; i < all; i++) {
        const m = marks.u8(), f = m & 127;
        let dx = 0, dy = 0;
        if (f < 10) dy = sign(f, ((f & 14) << 7) + coords.u8());
        else if (f < 20) dx = sign(f, (((f - 10) & 14) << 7) + coords.u8());
        else if (f < 84) {
          const a = f - 20, b = coords.u8();
          dx = sign(f, 1 + (a & 48) + (b >> 4));
          dy = sign(f >> 1, 1 + ((a & 12) << 2) + (b & 15));
        } else if (f < 120) {
          const a = f - 84;
          dx = sign(f, 1 + (Math.floor(a / 12) << 8) + coords.u8());
          dy = sign(f >> 1, 1 + (((a % 12) >> 2) << 8) + coords.u8());
        } else if (f < 124) {
          const a = coords.u8(), b = coords.u8();
          dx = sign(f, (a << 4) + (b >> 4));
          dy = sign(f >> 1, ((b & 15) << 8) + coords.u8());
        } else {
          dx = sign(f, coords.u16());
          dy = sign(f >> 1, coords.u16());
        }
        xs[i] = dx;
        ys[i] = dy;
        on[i] = m & 128 ? 0 : 1;
        x += dx;
        y += dy;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
      const k = coords.short();
      need(2 + k + 5 * all + 4);
      u16(k);
      copy(codes, k);
      need(5 * all + 4);
      for (let i = 0; i < all; i++) u8(on[i] | (xs[i] ? 0 : 16) | (ys[i] ? 0 : 32) | (!i && overlaps && overlaps[g >> 3] & (128 >> (g & 7)) ? 64 : 0));
      for (let i = 0; i < all; i++) if (xs[i]) u16(xs[i]);
      for (let i = 0; i < all; i++) if (ys[i]) u16(ys[i]);
      if (!own) {
        const end = n;
        n = 2;
        [x0, y0, x1, y1].forEach(u16);
        n = end;
        left[g] = x0;
      }
    }
    if (n & 1) u8(0);
    while (n & 3) u8(0);
    out.push(room.slice(0, n));
    size += n;
  }
  loca.writeUInt32BE(size, 4 * count);
  return [Buffer.concat(out), loca, left];
}
/** The widths of the letters, whose left edges may be left out in the file. */
function widths(data, count, long, left) {
  const r = new Reader(data), flags = r.u8(), out = Buffer.alloc(4 * long + 2 * (count - long));
  for (let i = 0; i < long; i++) out.writeUInt16BE(r.u16(), 4 * i);
  for (let i = 0; i < count; i++) {
    const v = flags & (i < long ? 1 : 2) ? left[i] : (r.u16() << 16) >> 16;
    out.writeInt16BE(v, i < long ? 4 * i + 2 : 4 * long + 2 * (i - long));
  }
  return out;
}
function woff2(file) {
  const r = new Reader(file, 4), flavor = r.u32();
  if (flavor === 0x74746366) throw new Error('a WOFF2 file with several fonts is not read');
  r.u32();
  const n = r.u16();
  r.at = 20;
  const packed = r.u32();
  r.at = 48;
  const list = [];
  for (let i = 0; i < n; i++) {
    const f = r.u8(), tag = (f & 63) === 63 ? Buffer.from(r.part(4)).toString('latin1') : TAGS[f & 63], size = r.long(), own = tag === 'glyf' || tag === 'loca', changed = own ? f >> 6 !== 3 : f >> 6 !== 0;
    list.push({tag, changed, size: changed ? r.long() : size});
  }
  const all = zlib.brotliDecompressSync(file.subarray(r.at, r.at + packed)), of = {};
  let at = 0;
  for (const t of list) {
    t.data = all.subarray(at, (at += t.size));
    of[t.tag] = t;
  }
  let left = null;
  if (of.glyf?.changed) {
    [of.glyf.data, of.loca.data, left] = outlines(of.glyf.data);
    of.head.data = Buffer.from(of.head.data);
    of.head.data.writeInt16BE(1, 50); // long places in loca
  }
  if (of.hmtx?.changed) of.hmtx.data = widths(of.hmtx.data, new Reader(of.maxp.data, 4).u16(), new Reader(of.hhea.data, 34).u16(), left);
  return sfnt(flavor, list.map((t) => [t.tag, t.data]));
}
/** A font file of any kind as TrueType or OpenType. */
export function unpack(file) {
  const kind = file.toString('latin1', 0, 4);
  return kind === 'wOFF' ? woff(file) : kind === 'wOF2' ? woff2(file) : file;
}
