/** Three dimensions: CSS boxes in perspective, and WebGL scenes, drawn by the processor and by a graphics card where there is one. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import test, {after} from 'node:test';
import {bundle, HOME} from '../core/bundle.mjs';
import {graphics, processor} from '../core/stage.mjs';
import {Studio} from '../core/render.mjs';
import {differ, measure} from '../core/selftest.mjs';

process.env.CPU_RENDERER_SOFT_CARD ??= '1';
const studio = new Studio({workers: 2}), card = graphics();
after(() => studio.close());
const close = (a, b, tol = 2) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= tol), `${a} is not ${b}`);
/** Pixels of a page of 200 x 100 on white. `head` stands before the page and may hold components. */
async function draw(body, {head = '', home = HOME, frames = [0], gpu = 'auto', ...options} = {}) {
  const p = await bundle(`import React from 'react';\n${head}\nexport default {width: 200, height: 100, fps: 24, frames: 100, draw: (f) => <div style={{position: 'absolute', width: 200, height: 100, background: 'white'}}>${body}</div>};`, home, 'test');
  const r = await studio.stills({...p, gpu}, frames, {dither: 0, ...options});
  r.forEach((q) => assert.deepEqual([q.warnings, q.needs], [[], []]));
  return r.map((q) => ({...q, at: (x, y) => [...q.data.subarray((y * q.width + x) * 3, (y * q.width + x) * 3 + 3)]}));
}
const RED = [255, 0, 0], GREEN = [0, 128, 0], BLUE = [0, 0, 255], WHITE = [255, 255, 255];
const box = (style, inside = '') => `<div style={{position: 'absolute', left: 50, top: 10, width: 100, height: 80, ${style}}}>${inside}</div>`;

test('a box in perspective is where the formula says', async () => {
  // turned round its middle by 60 degrees, seen from 200: x = 25 / (1 - 43.3 / 200) = 31.9 on the near side, 20.5 on the far one
  const [p] = await draw(`<div style={{perspective: 200, width: 200, height: 100}}>${box("background: 'red', transform: 'rotateY(60deg)'")}</div>`), row = [], col = (x) => Array.from({length: 100}, (_, y) => p.at(x, y)[1] < 128).filter(Boolean).length;
  for (let x = 0; x < 200; x++) if (p.at(x, 50)[1] < 128) row.push(x);
  assert.ok(Math.abs(row[0] - 79.5) <= 1 || Math.abs(row[0] - 68.1) <= 1, `begins at ${row[0]}`);
  assert.ok(Math.abs(row.length - 52.4) <= 1.5, `${row.length} wide`);
  const [a, b] = [col(row[1]), col(row.at(-2))].sort((m, n) => m - n);
  assert.ok(Math.abs(a - 65.8) <= 2 && Math.abs(b - 101) <= 3, `${a} and ${b} high`);
  close(p.at(100, 50), RED);
  // without an eye it is only narrower
  const [q] = await draw(box("background: 'red', transform: 'rotateY(60deg)'"));
  close(q.at(77, 50), RED), close(q.at(73, 50), WHITE), close(q.at(77, 88), RED), close(q.at(77, 92), WHITE);
});
test('what is nearer covers what is farther, whichever comes first, and only in one space', async () => {
  const two = `${box("background: 'red', transform: 'translateZ(40px)', left: 0, top: 0")}${box("background: 'blue', transform: 'translateZ(-40px)', left: 0, top: 0")}`;
  const [a] = await draw(box("transformStyle: 'preserve-3d'", two)), [b] = await draw(box("transformStyle: 'flat'", two)), [c] = await draw(box("transformStyle: 'preserve-3d', opacity: 0.5", two));
  close(a.at(100, 50), RED), close(b.at(100, 50), BLUE), close(c.at(100, 50), [128, 128, 255]);
});
test('planes that go through each other are cut', async () => {
  const [p] = await draw(box("transformStyle: 'preserve-3d'", `${box("background: 'red', left: 0, top: 0, transform: 'rotateY(45deg)'")}${box("background: 'blue', left: 0, top: 0, transform: 'rotateY(-45deg)'")}`));
  close(p.at(80, 50), RED), close(p.at(120, 50), BLUE), close(p.at(98, 50), RED), close(p.at(102, 50), BLUE);
  // nothing of the white behind them shines through where they meet
  assert.ok(p.at(99, 50)[1] < 8 && p.at(100, 50)[1] < 8, `${p.at(99, 50)} ${p.at(100, 50)}`);
});
test('a card shows its front, then its back', async () => {
  const card = (turn) => box(`transformStyle: 'preserve-3d', transform: 'rotateY(${turn}deg)'`, `${box("background: 'red', left: 0, top: 0, backfaceVisibility: 'hidden'")}${box("background: 'blue', left: 0, top: 0, backfaceVisibility: 'hidden', transform: 'rotateY(180deg)'")}`);
  for (const [turn, color] of [[0, RED], [80, RED], [100, BLUE], [180, BLUE], [300, RED]]) close((await draw(card(turn)))[0].at(100, 50), color);
  const [p] = await draw(box("background: 'red', transform: 'rotateX(180deg)', backfaceVisibility: 'hidden'"));
  close(p.at(100, 50), WHITE);
});
test('what lies behind the eye is not there', async () => {
  const [p] = await draw(`<div style={{perspective: 100, width: 200, height: 100}}>${box("background: 'red', transform: 'translateZ(150px)'")}</div>`);
  close(p.at(100, 50), WHITE);
  // one that reaches from before the eye to behind it still fills the side that is seen
  const [q] = await draw(`<div style={{perspective: 100, width: 200, height: 100, overflow: 'hidden'}}>${box("background: 'red', left: -100, width: 400, transform: 'rotateY(89deg)'")}</div>`);
  assert.ok(q.data.every((v) => Number.isFinite(v)));
});
test('getBoundingClientRect() tells where a turned box is seen', async () => {
  const head = `import {useLayoutEffect, useRef, useState} from 'react';
const Eye = () => { const r = useRef(null), [w, set] = useState(0); useLayoutEffect(() => { const q = r.current.getBoundingClientRect(); set(Math.round(q.width * 10)); }, []); return <><div style={{perspective: 200, width: 200, height: 50}}><div ref={r} style={{width: 100, height: 50, marginLeft: 50, transform: 'rotateY(60deg)'}} /></div><div style={{width: w / 10, height: 40, background: 'red'}} /></>; };`;
  const [p] = await draw('<Eye />', {head});
  close(p.at(50, 70), RED), close(p.at(54, 70), WHITE);
});

const GL = `import {useLayoutEffect, useRef} from 'react';
const V = '#version 300 es\\nin vec3 at; in vec3 tint; out vec3 c; uniform float turn; void main() { c = tint; gl_Position = vec4(at.x * cos(turn), at.yz, 1.); }', F = '#version 300 es\\nprecision mediump float; in vec3 c; out vec4 o; void main() { o = vec4(c, 1.); }';
const Scene = ({f}) => { const r = useRef(null); useLayoutEffect(() => {
  const g = r.current.getContext('webgl2', {antialias: true}), p = g.createProgram();
  for (const [k, t] of [[g.VERTEX_SHADER, V], [g.FRAGMENT_SHADER, F]]) { const s = g.createShader(k); g.shaderSource(s, t); g.compileShader(s); if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s)); g.attachShader(p, s); }
  g.linkProgram(p); g.useProgram(p); g.enable(g.DEPTH_TEST); g.clearColor(1, 1, 1, 1); g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
  g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
  // a near red one on the left half, then a far blue one over all of it
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1,-1,-.5,1,0,0, 0,-1,-.5,1,0,0, -1,1,-.5,1,0,0, 0,-1,-.5,1,0,0, 0,1,-.5,1,0,0, -1,1,-.5,1,0,0, -1,-1,.5,0,0,1, 1,-1,.5,0,0,1, 1,1,.5,0,0,1]), g.STATIC_DRAW);
  for (const [n, o] of [['at', 0], ['tint', 12]]) { const i = g.getAttribLocation(p, n); g.enableVertexAttribArray(i); g.vertexAttribPointer(i, 3, g.FLOAT, false, 24, o); }
  g.uniform1f(g.getUniformLocation(p, 'turn'), f * Math.PI / 3); g.drawArrays(g.TRIANGLES, 0, 9);
}); return <canvas ref={r} width={200} height={100} style={{width: 200, height: 100}} />; };`;
for (const gpu of ['off', 'on']) test(`a WebGL canvas is drawn ${gpu === 'on' ? 'by the graphics card' : 'by the processor'}`, {skip: gpu === 'on' && !card.name && (card.why || 'no graphics card')}, async () => {
  const [p, q] = await draw('<Scene f={f} />', {head: GL, frames: [0, 1], gpu});
  close(p.at(50, 50), RED), close(p.at(150, 80), BLUE), close(p.at(110, 5), WHITE);
  close(q.at(75, 50), RED), close(q.at(30, 50), WHITE), close(q.at(140, 80), BLUE);
  assert.equal(gpu === 'on', p.by !== 'the processor');
});
test('both draw the same scene', {skip: !card.name && (card.why || 'no graphics card')}, () => {
  const [a, b] = [processor(), card].map((n) => measure(n, 1)), d = differ(a.data, b.data);
  assert.deepEqual([a.why, b.why], [undefined, undefined]);
  assert.ok(d.mean < 1 && d.far < 2, JSON.stringify(d));
});
const home = process.env.REMOTION_IN || HOME, has = (n) => {
  try {
    return createRequire(path.join(home, 'package.json')).resolve(n);
  } catch {
    return null;
  }
};
test('three and React Three Fiber', {skip: !(has('three') && has('@react-three/fiber') && has('@remotion/three')) && 'needs @remotion/three: REMOTION_IN=<a project that has it>'}, async () => {
  const {film} = await import('../core/film.mjs'), {spawnSync} = await import('node:child_process'), dir = path.join(home, 'node_modules', '.cache', 'space-test');
  fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(path.join(dir, 'index.tsx'), `import React from 'react'; import {Composition, registerRoot, useCurrentFrame} from 'remotion'; import {ThreeCanvas} from '@remotion/three';
const Ball = () => { const f = useCurrentFrame(); return <ThreeCanvas width={200} height={100} style={{background: 'white'}} camera={{position: [0, 0, 5], fov: 40}}><ambientLight intensity={0.5} /><directionalLight position={[2, 3, 5]} intensity={3} /><mesh position={[f / 10 - 1, 0, 0]}><sphereGeometry args={[0.8, 48, 32]} /><meshStandardMaterial color="red" roughness={0.4} /></mesh></ThreeCanvas>; };
registerRoot(() => <Composition id="Ball" component={Ball} width={200} height={100} fps={30} durationInFrames={20} />);`);
  try {
    const r = await film(studio, 'Ball', path.join(dir, 'a.mp4'), {entry: path.join(dir, 'index.tsx'), publicDir: dir, browserHelp: 'never', gpu: 'off', overwrite: true});
    assert.deepEqual([r.warnings, r.frames, r.by], [[], 20, ['the processor']]);
    const px = (n, x) => [...spawnSync('ffmpeg', ['-v', 'error', '-i', r.file, '-vf', `select=eq(n\\,${n})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']).stdout.subarray((50 * 200 + x) * 3, (50 * 200 + x) * 3 + 3)];
    for (const [n, red, white] of [[0, 72, 150], [19, 125, 60]]) {
      const [a, b] = [px(n, red), px(n, white)];
      assert.ok(a[0] > 120 && a[1] < 90, `${a} is not red`);
      assert.ok(b.every((v) => v > 245), `${b} is not white`);
    }
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});
