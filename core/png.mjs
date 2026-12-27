/** A small PNG writer: 8-bit RGB, enough for stills. */
import zlib from 'node:zlib';

const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(zlib.crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};
export function png(rgb, w, h) {
  const head = Buffer.alloc(13), raw = Buffer.alloc((3 * w + 1) * h);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  for (let y = 0; y < h; y++) {
    // every row stores the difference to the pixel on its left, which packs drawings well
    const o = y * (3 * w + 1), s = y * 3 * w;
    raw[o] = 1;
    for (let i = 0; i < 3 * w; i++) raw[o + 1 + i] = rgb[s + i] - (i < 3 ? 0 : rgb[s + i - 3]);
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, {level: 3})), chunk('IEND', Buffer.alloc(0))]);
}
