/** Single pictures as files: PNG, JPEG, WebP and PDF. */
import {spawn} from 'node:child_process';
import {promisify} from 'node:util';
import zlib from 'node:zlib';

const deflate = promisify(zlib.deflate);
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(zlib.crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};
/** `rows`: every row with the number of its filter in front, `depth` bytes per pixel. */
const png = async (p) => wrapped(p, await deflate(p.data, {level: 4}));
function wrapped({depth, width, height}, packed) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, depth === 4 ? 6 : 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', packed), chunk('IEND', Buffer.alloc(0))]);
}
/** A small picture as a PNG at once: four bytes for each pixel, colours not multiplied. */
export function still({data, width, height}) {
  const rows = Buffer.alloc((4 * width + 1) * height);
  for (let y = 0; y < height; y++) rows.set(data.subarray(4 * y * width, 4 * (y + 1) * width), (4 * width + 1) * y + 1);
  return wrapped({depth: 4, width, height}, zlib.deflateSync(rows, {level: 1}));
}
const webp = ({data, width, height}, quality) => new Promise((resolve, reject) => {
  const p = spawn('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'bgra', '-s', `${width}x${height}`, '-i', '-', '-frames:v', '1', '-c:v', 'libwebp', '-quality', String(quality), '-f', 'image2pipe', '-'], {windowsHide: true}), out = [];
  let log = '';
  p.stdout.on('data', (d) => out.push(d));
  p.stderr.on('data', (d) => (log += d));
  p.stdin.on('error', () => {});
  p.on('error', reject);
  p.on('close', (code) => (code ? reject(new Error(`FFmpeg could not write a WebP: ${log.trim()}`)) : resolve(Buffer.concat(out))));
  p.stdin.end(data);
});
/** One page that holds the picture; a pixel is 1/96 inch, whatever the picture's `scale`. */
async function pdf({data, width, height}, scale) {
  const n = width * height, rgb = Buffer.alloc(3 * n), clear = Buffer.alloc(n), size = [width, height].map((v) => +((v / scale) * 0.75).toFixed(3));
  for (let i = 0; i < n; i++) {
    rgb[3 * i] = data[4 * i];
    rgb[3 * i + 1] = data[4 * i + 1];
    rgb[3 * i + 2] = data[4 * i + 2];
    clear[i] = data[4 * i + 3];
  }
  const through = clear.some((v) => v < 255), image = (space) => `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /BitsPerComponent 8 /ColorSpace /${space} /Filter /FlateDecode`;
  const draw = Buffer.from(`${size[0]} 0 0 ${size[1]} 0 0 cm /P Do`), parts = [['/Type /Catalog /Pages 2 0 R'], ['/Type /Pages /Kids [3 0 R] /Count 1'], [`/Type /Page /Parent 2 0 R /MediaBox [0 0 ${size.join(' ')}] /Contents 4 0 R /Resources << /XObject << /P 5 0 R >> >>`], ['', draw],
    [`${image('DeviceRGB')}${through ? ' /SMask 6 0 R' : ''}`, await deflate(rgb)], ...(through ? [[image('DeviceGray'), await deflate(clear)]] : [])];
  const out = [Buffer.from('%PDF-1.5\n%\xe2\xe3\xcf\xd3\n', 'latin1')], at = [];
  let length = out[0].length;
  const add = (b) => {
    out.push(Buffer.from(b));
    length += out[out.length - 1].length;
  };
  parts.forEach(([dict, stream], i) => {
    at.push(length);
    add(`${i + 1} 0 obj\n<< ${dict}${stream ? ` /Length ${stream.length}` : ''} >>\n`);
    if (stream) add('stream\n'), add(stream), add('\nendstream\n');
    add('endobj\n');
  });
  const start = length;
  add(`xref\n0 ${parts.length + 1}\n0000000000 65535 f \n${at.map((v) => `${String(v).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${parts.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return Buffer.concat(out);
}
/** In which form the drawing process has to return a picture that becomes such a file. */
export const SINK = {png: 'png', jpeg: 'jpeg', webp: 'bgra', pdf: 'rgba'};
/** The bytes of a file. `picture`: {data, depth, width, height} as the drawing process returned it. */
export const encode = async (format, picture, {quality = 80, scale = 1} = {}) => (format === 'jpeg' ? picture.data : format === 'png' ? png(picture) : format === 'webp' ? webp(picture, quality) : pdf(picture, scale));
