import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test, {after} from 'node:test';
import {bundle, HOME} from '../core/bundle.mjs';
import {Studio} from '../core/render.mjs';

const studio = new Studio({workers: 2});
after(() => studio.close());
/** Pixels of an SVG drawing on white, 200 x 100, one unit per pixel. */
async function draw(body, frames = [0], options = {}) {
  const p = await bundle(`import React from 'react';\nimport '@fontsource/vazirmatn/400.css';\nexport default {width: 200, height: 100, fps: 24, frames: 100, draw: (f) => <svg width={200} height={100} viewBox="0 0 200 100"><rect width={200} height={100} fill="#fff" />${body}</svg>};`, HOME, 'test');
  const r = await studio.stills(p, frames, {dither: 0, ...options});
  r.forEach((q) => assert.deepEqual(q.warnings, []));
  return r.map((q) => ({...q, at: (x, y) => [...q.rgb.subarray((y * q.width + x) * 3, (y * q.width + x) * 3 + 3)]}));
}
const close = (a, b, tol = 2) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= tol), `${a} is not ${b}`);

test('coverage is exact: a black shape darkens by its area', async () => {
  for (const [body, area] of [['<circle cx={60.3} cy={50.7} r={31.4} />', Math.PI * 31.4 ** 2], ['<rect x={10.25} y={20.5} width={80.5} height={40.25} />', 80.5 * 40.25], ['<path d="M20 90L100.5 10.2L170.3 80.8Z" />', Math.abs((80.5 * -9.2 - 150.3 * -79.8) / 2)]]) {
    const [p] = await draw(body);
    let sum = 0;
    for (const v of p.rgb) sum += (255 - v) / 255 / 3;
    assert.ok(Math.abs(sum - area) < area * 0.003, `${sum} is not ${area}`);
  }
});
test('half-covered pixels are half dark', async () => {
  const [p] = await draw('<rect x={10.5} y={10} width={20} height={20} />');
  close(p.at(10, 20), [128, 128, 128]);
  close(p.at(20, 20), [0, 0, 0]);
});
test('fill rules, clips, masks and group opacity', async () => {
  const star = 'M50 5L79 95L4 39H96L21 95Z';
  const [a] = await draw(`<path d="${star}" /><path d="${star}" transform="translate(100 0)" fillRule="evenodd" />`);
  close(a.at(50, 50), [0, 0, 0]);
  close(a.at(150, 50), [255, 255, 255]);
  const [b] = await draw('<clipPath id="c"><rect x={0} y={0} width={50} height={100} /></clipPath><g clipPath="url(#c)" opacity={0.5}><rect width={200} height={100} fill="#f00" /><rect width={200} height={50} fill="#f00" /></g>');
  close(b.at(20, 20), [255, 128, 128]);
  close(b.at(20, 80), [255, 128, 128]);
  close(b.at(80, 20), [255, 255, 255]);
  const [c] = await draw('<mask id="m"><rect width={100} height={100} fill="#fff" /><rect x={100} width={100} height={100} fill="#fff" opacity={0.25} /></mask><rect width={200} height={100} mask="url(#m)" />');
  close(c.at(50, 50), [0, 0, 0]);
  close(c.at(150, 50), [191, 191, 191]);
});
test('gradients and blend modes', async () => {
  const [p] = await draw('<linearGradient id="g"><stop offset={0} stopColor="#000" /><stop offset={1} stopColor="#fff" /></linearGradient><rect width={200} height={100} fill="url(#g)" />');
  close(p.at(50, 50), [64, 64, 64]);
  close(p.at(150, 50), [192, 192, 192]);
  const [q] = await draw('<rect width={200} height={100} fill="#808080" /><g style={{mixBlendMode: "multiply"}}><rect width={200} height={100} fill="#ff8000" /></g>');
  close(q.at(100, 50), [128, 64, 0]);
});
test('a blur keeps the amount of ink', async () => {
  const [p] = await draw('<g style={{filter: "blur(6px)"}}><rect x={80} y={30} width={40} height={40} /></g>');
  let sum = 0;
  for (const v of p.rgb) sum += (255 - v) / 255 / 3;
  assert.ok(Math.abs(sum - 1600) < 12, `${sum} is not 1600`);
});
test('Persian text joins its letters and runs right to left', async () => {
  const [p] = await draw('<text x={190} y={65} fontSize={48} fontFamily="Vazirmatn" direction="rtl">سلام</text>');
  const ink = (x0, x1) => {
    let n = 0;
    for (let x = x0; x < x1; x++) for (let y = 0; y < 100; y++) n += p.at(x, y)[0] < 128;
    return n;
  };
  assert.ok(ink(100, 200) > 300 && ink(0, 80) === 0);
});
test('a label that grows to its own size comes to rest on whole pixels without a jump', async () => {
  const frames = [0, 1, 2, 3, 4, 5, 6], all = await draw('<text transform={`translate(190 60.4) scale(${0.994 + f / 1000})`} fontSize={40} fontFamily="Vazirmatn" direction="rtl">آرام</text>', frames);
  const middle = all.map((p) => {
    let n = 0, sum = 0;
    for (let y = 0; y < 100; y++) for (let x = 0; x < 200; x++) (n += 255 - p.at(x, y)[0]), (sum += y * (255 - p.at(x, y)[0]));
    return sum / n;
  });
  for (const f of frames.slice(1)) assert.ok(Math.abs(middle[f] - middle[f - 1]) < 0.16, `${middle}`);
  assert.ok(Math.abs(middle[6] - middle[0] + 0.4) < 0.1, `${middle}`);
});
test('the same frame twice is the same bytes, whatever was drawn between', async () => {
  const body = '<g style={{filter: "drop-shadow(0 0 4px #00f)"}}><circle cx={f} cy={50} r={20} fill="#f80" opacity={0.7} /></g>';
  const hash = (q) => crypto.createHash('md5').update(q.rgb).digest('hex'), r = await draw(body, [40, 90, 40, 10, 40]);
  assert.equal(new Set([0, 2, 4].map((i) => hash(r[i]))).size, 1);
  assert.notEqual(hash(r[0]), hash(r[1]));
});
test('whatever is not read is said', async () => {
  const say = async (body) => (await studio.stills(await bundle(`import React from 'react';\nimport '@fontsource/vazirmatn/400.css';\nexport default {width: 200, height: 100, fps: 24, frames: 1, draw: () => <div style={{position: 'absolute', width: 200, height: 100}}>${body}</div>};`, HOME, 'test'), [0], {dither: 0}))[0].warnings.join('; ');
  const svg = (body) => say(`<svg width={200} height={100}>${body}</svg>`);
  for (const [text, it] of [
    [await say('<div style={{display: "flex"}}><div>a</div></div>'), /display: flex/], [await say('<div className="a" />'), /className/], [await say('<style>{".a { color: red }"}</style>'), /<style>/],
    [await say('<div style={{width: "10vw", height: 5, border: "2px dashed red"}} />'), /border dashed.*the length 10vw is read as 10/], [await svg('<g style={{mixBlendMode: "plus-darker"}}><rect width={9} height={9} /></g>'), /mixBlendMode plus-darker/],
    [await svg('<radialGradient id="a" fr="0.2"><stop stopColor="red" /></radialGradient><rect width={9} height={9} fill="url(#a)" />'), /fr of <radialGradient>/],
    [await svg('<filter id="a"><feFlood floodColor="red" x={0} width={5} /></filter><rect width={9} height={9} filter="url(#a)" />'), /x of <feFlood>.*width of <feFlood>/],
    [await svg('<text y={50} fontStyle="italic">a</text>'), /fontStyle/], [await svg('<video />'), /<video>/],
  ]) assert.match(text, it);
  assert.equal(await svg('<filter id="a" primitiveUnits="userSpaceOnUse"><feTurbulence baseFrequency="0.1" stitchTiles="noStitch" /></filter><rect width={9} height={9} filter="url(#a)" /><text y={50} letterSpacing="0.1em">a</text>'), '');
});
