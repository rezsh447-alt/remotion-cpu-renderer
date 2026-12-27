/** Draws the sheets of this folder with Remotion (Chrome) and with this renderer and compares them cell by cell:
 *    node test/chrome/check.mjs [sheet.tsx] [cell name ...]
 *  It needs @remotion/bundler, @remotion/renderer and the browser that Remotion has fetched before, looked for here and in the
 *  folder named by REMOTION_IN. Nothing is downloaded. */
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {bundle, CACHE, composition, HOME} from '../../core/bundle.mjs';
import {encode} from '../../core/image.mjs';
import {Studio} from '../../core/render.mjs';
import {clips} from '../clips.mjs';

const args = process.argv.slice(2), name = args[0]?.endsWith('.tsx') ? args.shift() : 'sheet.tsx', only = args;
const entry = path.join(HOME, 'test/chrome', name), dir = path.join(CACHE, 'chrome', name.replace('.tsx', '')), publicDir = path.join(HOME, 'test/public'), need = createRequire(path.join(process.env.REMOTION_IN || HOME, 'package.json'));
fs.mkdirSync(dir, {recursive: true});
if (name === 'video.tsx') clips();
const program = await composition('Sheet', {entry, publicDir});
const {cells, PER, COLS, W, H} = await import((await bundle(`export {cells, PER, COLS, W, H} from ${JSON.stringify(entry.replace(/\\/g, '/'))}; export default {};`, HOME, 'cells')).url), pages = Array.from({length: Math.ceil(cells.length / PER)}, (_, i) => i);
const css = fs.readdirSync(path.join(HOME, 'test/chrome')).filter((f) => /\.css$/.test(f)).map((f) => fs.readFileSync(path.join(HOME, 'test/chrome', f), 'utf8')).join(''), key = fs.readFileSync(entry, 'utf8') + css, stamp = path.join(dir, 'stamp.txt');
if (!(fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === key)) {
  const {bundle: pack} = await import(pathToFileURL(need.resolve('@remotion/bundler'))), {renderFrames} = await import(pathToFileURL(need.resolve('@remotion/renderer')));
  const serveUrl = await pack({entryPoint: entry, publicDir, outDir: path.join(dir, 'bundle'), webpackOverride: (c) => ({...c, resolve: {...c.resolve, modules: [path.join(HOME, 'node_modules'), 'node_modules', path.join(process.env.REMOTION_IN || HOME, 'node_modules')]}})});
  const home = path.join(process.env.REMOTION_IN || HOME, 'node_modules/.remotion'), browser = fs.existsSync(home) && fs.readdirSync(home, {recursive: true}).map((f) => path.join(home, f)).find((f) => /chrome-headless-shell(\.exe)?$/.test(f) && fs.statSync(f).isFile());
  if (!browser) throw new Error('Remotion has no browser here yet: run `npx remotion browser ensure` first');
  const c = {id: 'Sheet', width: 1920, height: 1080, fps: 24, durationInFrames: program.frames, defaultProps: {}, props: {}, defaultCodec: null, defaultOutName: null, defaultVideoImageFormat: null, defaultPixelFormat: null, defaultProResProfile: null, defaultSampleRate: null};
  await renderFrames({composition: c, serveUrl, browserExecutable: browser, inputProps: {}, outputDir: null, imageFormat: 'png', frameRange: [0, pages.length - 1], concurrency: Math.min(4, pages.length), muted: true, onStart: () => {}, onFrameUpdate: () => {}, onFrameBuffer: (b, i) => fs.writeFileSync(path.join(dir, `chrome_${i}.png`), b)});
  fs.writeFileSync(stamp, key);
  fs.rmSync(path.join(dir, 'bundle'), {recursive: true, force: true});
}
const {spawnSync} = await import('node:child_process'), studio = new Studio({workers: 3});
const raw = (f) => spawnSync('ffmpeg', ['-v', 'error', '-i', f, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], {maxBuffer: 1 << 28}).stdout;
const rows = [];
for (const r of await studio.stills(program, pages, {dither: 0})) {
  fs.writeFileSync(path.join(dir, `ours_${r.frame}.png`), await encode('png', {data: Buffer.concat(Array.from({length: r.height}, (_, y) => [Buffer.alloc(1), r.data.subarray(3 * r.width * y, 3 * r.width * (y + 1))]).flat()), depth: 3, width: r.width, height: r.height}));
  for (const w of r.warnings) console.log(`page ${r.frame}: ${w}`);
  const them = raw(path.join(dir, `chrome_${r.frame}.png`));
  cells.slice(r.frame * PER, (r.frame + 1) * PER).forEach(([cell], i) => {
    const x0 = (i % COLS) * W, y0 = Math.floor(i / COLS) * H;
    // Chrome may draw letters with coloured edges: brightness is compared pixel by pixel, colour in blocks of 4 x 4
    let sum = 0, far = 0;
    const x1 = Math.min(1920, x0 + W), y1 = Math.min(1080, y0 + H), at = (p, x, y, c) => p[(y * 1920 + x) * 3 + c], light = (p, x, y) => (at(p, x, y, 0) + at(p, x, y, 1) + at(p, x, y, 2)) / 3;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const d = Math.abs(light(r.data, x, y) - light(them, x, y));
      sum += d;
      if (d > 64) far++;
    }
    for (let y = y0; y + 4 <= y1; y += 4) for (let x = x0; x + 4 <= x1; x += 4) for (let c = 0; c < 3; c++) {
      let d = 0;
      for (let v = 0; v < 4; v++) for (let u = 0; u < 4; u++) d += at(r.data, x + u, y + v, c) - at(them, x + u, y + v, c);
      if (Math.abs(d) > 16 * 28) {
        far += 16;
        break;
      }
    }
    rows.push({cell, mean: sum / (W * H), far, page: r.frame, x: x0, y: y0});
  });
}
await studio.close();
rows.sort((a, b) => b.far - a.far);
for (const r of rows) if (only.length ? only.includes(r.cell) : r.far > 30) console.log(`${r.cell.padEnd(22)} mean ${r.mean.toFixed(2)}  pixels far off ${r.far}  (page ${r.page}, ${r.x} ${r.y})`);
const bad = rows.filter((r) => r.far > 150);
console.log(`${rows.length - bad.length} of ${rows.length} cells are as in Chrome`);
if (only.length) for (const r of rows.filter((q) => only.includes(q.cell))) spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', path.join(dir, `chrome_${r.page}.png`), '-i', path.join(dir, `ours_${r.page}.png`), '-filter_complex', `[0]crop=${W}:${Math.min(H, 1080 - r.y)}:${r.x}:${r.y}[a];[1]crop=${W}:${Math.min(H, 1080 - r.y)}:${r.x}:${r.y}[b];[a][b]hstack,scale=iw*2:-1:flags=neighbor`, path.join(dir, `cell_${r.cell}.png`)]);
process.exit(bad.length ? 1 : 0);
