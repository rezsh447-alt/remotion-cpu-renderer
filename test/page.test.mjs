import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import test, {after} from 'node:test';
import {bundle, CACHE, HOME} from '../core/bundle.mjs';
import {Sheet} from '../core/css.mjs';
import {Studio} from '../core/render.mjs';

const studio = new Studio({workers: 2}), dir = path.join(CACHE, 'page-test');
fs.rmSync(dir, {recursive: true, force: true});
fs.mkdirSync(dir, {recursive: true});
after(async () => {
  await studio.close();
  fs.rmSync(dir, {recursive: true, force: true});
});
/** A picture of 200 x 100; the result reads its colours as "#rrggbb" and carries what was said. */
const draw = async (body, head = '', from = HOME) => {
  const p = await bundle(`import React from 'react';\nimport '@fontsource/vazirmatn/400.css';\n${head}\nexport default {width: 200, height: 100, fps: 24, frames: 1, draw: () => <>${body}</>};`, from, 'page');
  const [s] = await studio.stills(p, [0], {dither: 0, background: '#ffffff'}), at = (x, y) => `#${s.data.subarray((y * 200 + x) * 3, (y * 200 + x) * 3 + 3).toString('hex')}`;
  return Object.assign(at, {said: s.warnings});
};
const box = (c, more = '') => `<div style={{background: '${c}', ${more}}} />`, R = '#ff0000', G = '#00ff00', B = '#0000ff', W = '#ffffff';

test('flex shares out the room, wraps and lines up', async () => {
  const a = await draw(`<div style={{display: 'flex', width: 200, height: 100, gap: 10}}>${box(R, 'flex: 1')}${box(G, 'flex: 2')}${box(B, 'width: 30')}</div>`);
  // 150 are left for three parts
  assert.deepEqual([a(49, 50), a(55, 50), a(61, 50), a(159, 99), a(165, 50), a(171, 0), a(199, 99)], [R, W, G, G, W, B, B]);
  const b = await draw(`<div style={{display: 'flex', flexWrap: 'wrap', width: 200, height: 100, alignContent: 'flex-start', justifyContent: 'space-between'}}>${[R, G, B].map((c) => box(c, 'width: 90, height: 20')).join('')}</div>`);
  assert.deepEqual([b(89, 10), b(100, 10), b(110, 10), b(10, 30), b(100, 30), b(10, 41)], [R, W, G, B, W, W]);
  const c = await draw(`<div style={{display: 'flex', flexDirection: 'column', width: 200, height: 100, alignItems: 'center', justifyContent: 'flex-end'}}>${box(R, 'width: 40, height: 20')}</div>`);
  assert.deepEqual([c(100, 79), c(100, 81), c(79, 90), c(81, 90), c(119, 90), c(121, 90)], [W, R, W, R, R, W]);
});
test('grid places by tracks, spans and areas', async () => {
  const a = await draw(`<div style={{display: 'grid', gridTemplateColumns: '50px 1fr 2fr', gridTemplateRows: '1fr 1fr', width: 200, height: 100}}>${box(R, "gridRow: '1 / 3'")}${box(G, "gridColumn: 'span 2'")}${box(B)}</div>`);
  assert.deepEqual([a(25, 10), a(25, 90), a(51, 10), a(199, 49), a(51, 60), a(99, 60), a(101, 60)], [R, R, G, G, B, B, W]);
  const b = await draw(`<div style={{display: 'grid', gridTemplateAreas: "'a b' 'a c'", gap: 10, width: 200, height: 100}}>${box(R, "gridArea: 'c'")}${box(G, "gridArea: 'a'")}${box(B, "gridArea: 'b'")}</div>`);
  assert.deepEqual([b(10, 10), b(94, 99), b(100, 50), b(106, 10), b(106, 50), b(106, 60)], [G, G, W, B, W, R]);
});
test('style sheets: which rule wins', async () => {
  const css = `@layer low, high; @layer high { .a { background: blue } } @layer low { #x.a { background: red } }
    .b { background: red } p.b { background: lime } .b { background: red } .c { background: red !important } .d { --c: lime; & > i { display: block; height: 20px; background: var(--c, red) } }
    @media (max-width: 100px) { .a { background: red } }`;
  const a = await draw(`<style>{${JSON.stringify(css)}}</style><div className="a" id="x" style={{height: 20}} /><p className="b" style={{height: 20, margin: 0}} /><div className="c" style={{height: 20, background: 'blue'}} /><div className="d"><i /></div>`);
  assert.deepEqual([a(10, 10), a(10, 30), a(10, 50), a(10, 70), a(10, 90), a.said], [B, G, R, G, W, []]);
});
test('selectors', () => {
  const css = (sel) => new Sheet(`${sel} { color: red }`, 1920, 1080), li = (...cls) => cls.map((c) => ({t: 'li', p: {className: c, 'data-n': c}, c: []}));
  const hits = (sel) => css(sel).apply([{t: 'ul', p: {id: 'u'}, c: li('a', 'b', 'c d', 'e')}]).nodes[0].c.map((n) => (n.p.style ? 1 : 0)).join('');
  for (const [sel, want] of [['li', '1111'], ['.b', '0100'], ['.c.d', '0010'], ['#u > li:first-child', '1000'], ['li + li', '0111'], ['.b ~ li', '0011'], ['li:nth-child(2n)', '0101'], ['li:not(.a, .e)', '0110'], [':is(.a, .e)', '1001'], ['li:last-child', '0001'],
    ['[data-n^="c"]', '0010'], ['[data-n~="d"]', '0010'], ['ol li', '0000'], ['li:hover', '0000'], ['ul:has(.e) .a', '1000'], ['body li:nth-last-child(1)', '0001']]) assert.equal(hits(sel), want, sel);
});
test('an imported style sheet and a picture are taken from their files', async () => {
  fs.writeFileSync(path.join(dir, 'base.css'), '.k { height: 100px }');
  fs.writeFileSync(path.join(dir, 'look.css'), '@import "./base.css";\n.k { background: lime }\n.k::before { content: "x"; display: block; width: 50px; background: blue; color: blue }');
  const a = await draw('<div className="k" />', "import './look.css';", dir);
  assert.deepEqual([a(20, 5), a(100, 50)], [B, G]);
});
const need = createRequire(path.join(HOME, 'package.json'));
let wind = null;
try {
  wind = need('tailwindcss/package.json').version;
} catch { /* not here */ }
test('Tailwind classes', {skip: !wind && 'tailwindcss is not installed'}, async () => {
  fs.writeFileSync(path.join(dir, 'wind.css'), parseInt(wind, 10) >= 4 ? '@import "tailwindcss";' : '@tailwind base; @tailwind components; @tailwind utilities;');
  const a = await draw('<div className="flex h-[100px] items-end justify-between"><div className="size-10 bg-[#ff0000]" /><div className="h-1/2 w-[60px] bg-[#0000ff]" /></div>', "import './wind.css';", dir);
  assert.deepEqual([a(39, 61), a(39, 59), a(41, 99), a(141, 51), a(141, 49)], [R, W, W, B, W]);
});
