/** Canvases that a film paints on: on the page, as pictures, and read again as numbers. */
import assert from 'node:assert/strict';
import test, {after} from 'node:test';
import {bundle} from '../core/bundle.mjs';
import {Studio} from '../core/render.mjs';

const studio = new Studio({workers: 2});
after(() => studio.close());
const close = (a, b, tol = 2) => assert.ok(a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= tol), `${a} is not ${b}`);
/** Pixels of a white page of 200 x 100 with one canvas on it. `paint`: the code that has its context `g`, and `done` to call when it needs time. */
async function draw(paint, {frames = [0], late = false} = {}) {
  const p = await bundle(`import React, {useLayoutEffect, useRef, useState} from 'react';
import {useCurrentFrame, delayRender, continueRender, Root} from 'remotion';
const Sheet = () => {
  const ref = useRef(null), frame = useCurrentFrame(), [wait] = useState(() => (${late} ? delayRender('paint') : 0));
  useLayoutEffect(() => { const c = ref.current, g = c.getContext('2d'), done = () => continueRender(wait); (${late ? 'async ' : ''}() => { ${paint} })(); }, [frame]);
  return <div style={{position: 'absolute', width: 200, height: 100, background: 'white'}}><canvas ref={ref} width={200} height={100} style={{position: 'absolute'}} /></div>;
};
const config = {id: 'x', width: 200, height: 100, fps: 24, durationInFrames: 100, props: {}, defaultProps: {}};
import {loaded} from 'remotion';
export default {width: 200, height: 100, fps: 24, frames: 100, loaded, draw: (f) => <Root frame={f} config={config}><Sheet /></Root>};`);
  const r = await studio.stills(p, frames, {dither: 0});
  r.forEach((q) => assert.deepEqual([q.warnings, q.needs], [[], []]));
  return r.map((q) => (x, y) => [...q.data.subarray((y * q.width + x) * 3, (y * q.width + x) * 3 + 3)]);
}
const RED = [255, 0, 0], GREEN = [0, 128, 0], BLUE = [0, 0, 255], WHITE = [255, 255, 255];

test('boxes, lines and curves, under a matrix and inside a clip', async () => {
  const [at] = await draw(`g.fillStyle = 'red'; g.fillRect(0, 0, 50, 50); g.clearRect(10, 10, 10, 10);
    g.save(); g.translate(100, 50); g.rotate(Math.PI / 2); g.fillStyle = 'green'; g.fillRect(0, 0, 20, 40); g.restore();
    g.strokeStyle = 'blue'; g.lineWidth = 10; g.beginPath(); g.moveTo(110, 20); g.lineTo(190, 20); g.stroke();
    g.beginPath(); g.arc(150, 70, 20, 0, 2 * Math.PI); g.clip(); g.fillStyle = 'red'; g.fillRect(100, 40, 100, 30);`);
  close(at(5, 5), RED), close(at(15, 15), WHITE), close(at(70, 60), GREEN), close(at(105, 60), WHITE), close(at(150, 22), BLUE), close(at(150, 26), WHITE);
  close(at(150, 60), RED), close(at(150, 80), WHITE), close(at(125, 55), WHITE);
});
test('gradients, patterns, shadows and ways to mix', async () => {
  const [at] = await draw(`const l = g.createLinearGradient(0, 0, 100, 0); l.addColorStop(0, '#000'); l.addColorStop(1, '#fff'); g.fillStyle = l; g.fillRect(0, 0, 100, 20);
    const c = document.createElement('canvas'); c.width = c.height = 10; const q = c.getContext('2d'); q.fillStyle = 'red'; q.fillRect(0, 0, 5, 10); g.fillStyle = g.createPattern(c, 'repeat'); g.fillRect(0, 30, 50, 20);
    g.shadowColor = 'blue'; g.shadowOffsetX = 30; g.fillStyle = 'red'; g.fillRect(0, 60, 20, 20); g.shadowColor = 'transparent';
    g.fillStyle = 'rgb(200, 100, 0)'; g.fillRect(120, 0, 60, 60); g.globalCompositeOperation = 'multiply'; g.fillStyle = 'rgb(128, 128, 128)'; g.fillRect(120, 0, 30, 30); g.globalCompositeOperation = 'destination-out'; g.fillRect(150, 30, 30, 30);`);
  close(at(50, 10), [128, 128, 128], 3), close(at(22, 40), RED), close(at(27, 40), WHITE), close(at(40, 70), BLUE), close(at(10, 70), RED);
  close(at(130, 10), [100, 50, 0]), close(at(130, 50), [200, 100, 0]), close(at(160, 50), WHITE);
});
test('what was painted can be read, changed and written again', async () => {
  const [at] = await draw(`g.fillStyle = 'rgba(255, 0, 0, 0.5)'; g.fillRect(0, 0, 20, 20); const d = g.getImageData(0, 0, 20, 20);
    if (Math.abs(d.data[0] - 255) > 1 || Math.abs(d.data[3] - 128) > 1 || d.data.length !== 1600) throw new Error(\`read \${d.data.slice(0, 4)}\`);
    for (let i = 0; i < d.data.length; i += 4) [d.data[i], d.data[i + 2], d.data[i + 3]] = [0, 255, 255]; g.putImageData(d, 100, 50); g.drawImage(c, 100, 50, 20, 20, 0, 60, 40, 40);
    if (!g.isPointInPath(new Path2D('M0 0H10V10H0Z'), 5, 5) || g.isPointInPath(new Path2D('M0 0H10V10H0Z'), 15, 5)) throw new Error('a point is not where it is');
    g.font = '20px sans-serif'; if (!(g.measureText('Hello').width > g.measureText('Hell').width)) throw new Error('nothing measured');`);
  close(at(10, 10), [255, 128, 128]), close(at(110, 60), BLUE), close(at(20, 80), BLUE), close(at(60, 80), WHITE);
});
test('pictures: SVG files, addresses made of a canvas, and what a parser makes of a text', async () => {
  const [at] = await draw(`const load = (src) => new Promise((yes, no) => { const i = new Image(); i.onload = () => yes(i); i.onerror = no; i.src = src; });
    const text = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="10" height="20" fill="#ff0000"/><rect x="10" width="10" height="20" fill="#0000ff"/></svg>';
    g.drawImage(await load(URL.createObjectURL(new Blob([text], {type: 'image/svg+xml'}))), 0, 0, 80, 40); g.drawImage(await load('data:image/svg+xml,' + encodeURIComponent(text)), 10, 0, 10, 20, 100, 0, 40, 40);
    const o = new OffscreenCanvas(10, 10), q = o.getContext('2d'); q.fillStyle = 'green'; q.fillRect(0, 0, 10, 10); g.drawImage(await load(URL.createObjectURL(await o.convertToBlob())), 0, 50, 40, 40); g.drawImage(await load(c.toDataURL()), 0, 50, 40, 40, 50, 50, 40, 40);
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml'); if (doc.documentElement.nodeName !== 'svg' || doc.querySelectorAll('rect')[1].getAttribute('fill') !== '#0000ff') throw new Error('not parsed'); done();`, {late: true});
  close(at(20, 20), RED), close(at(60, 20), BLUE), close(at(120, 20), BLUE), close(at(20, 70), GREEN), close(at(70, 70), GREEN);
});
test('a canvas keeps what is on it until it gets a size', async () => {
  const [a, b] = await draw(`if (frame === 0) { g.fillStyle = 'red'; g.fillRect(0, 0, 50, 50); } else { g.fillStyle = 'red'; g.fillRect(0, 0, 50, 50); c.width = 200; g.fillRect(100, 0, 50, 50); }`, {frames: [0, 1]});
  close(a(20, 20), RED), close(b(20, 20), WHITE), close(b(120, 20), [0, 0, 0]);
});
