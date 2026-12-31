/** What this renderer cannot draw comes from Remotion itself. These tests need its packages and browser: REMOTION_IN=<a project that has them>. */
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test, {after} from 'node:test';
import {helpless} from '../core/browser.mjs';
import {CACHE} from '../core/bundle.mjs';
import {film, sequence, still} from '../core/film.mjs';
import {Studio} from '../core/render.mjs';

const dir = path.join(CACHE, 'browser-test'), entry = path.join(dir, 'index.tsx'), publicDir = path.join(dir, 'public'), said = [], studio = new Studio({workers: 3, say: (t) => said.push(t)}), skip = (await helpless({})) || false;
fs.rmSync(dir, {recursive: true, force: true});
fs.mkdirSync(publicDir, {recursive: true});
after(async () => {
  await studio.close();
  fs.rmSync(dir, {recursive: true, force: true});
});
// a video element of its own; columns over some frames only; a mistake
fs.writeFileSync(entry, `import React from 'react';
import {AbsoluteFill, Composition, registerRoot, useCurrentFrame} from 'remotion';
const Later = () => { const r = React.useRef(null); React.useLayoutEffect(() => { const c = r.current.getContext('2d'); c.fillStyle = document.createElement('video').canPlayType ? '#0000ff' : '#00ff00'; c.fillRect(0, 0, 64, 64); }, []); return <AbsoluteFill style={{background: '#ff0000'}}><canvas ref={r} width={64} height={64} /></AbsoluteFill>; };
const Some = () => { const f = useCurrentFrame(); return <AbsoluteFill style={{background: '#008000'}}>{f >= 10 && f < 13 ? <div style={{width: 50, height: 50, background: 'white', columnCount: 2}} /> : null}</AbsoluteFill>; };
const Wrong = () => { throw new Error('a mistake of mine'); };
registerRoot(() => <>{Object.entries({Later, Some, Wrong}).map(([id, c]) => <Composition key={id} id={id} component={c} width={64} height={64} fps={30} durationInFrames={24} />)}</>);`);
const seen = (file, n, x = 32, y = 32) => {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `select=eq(n\\,${n})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return [...r.stdout.subarray((y * 64 + x) * 3, (y * 64 + x) * 3 + 3)].map((v) => Math.round(v / 32));
};
const o = {entry, publicDir};

test('without help the film is made and says what is missing', async () => {
  const r = await film(studio, 'Some', path.join(dir, 'a.mp4'), {...o, browserHelp: 'never'});
  assert.deepEqual([seen(r.file, 5), r.warnings.length], [[0, 4, 0], 1]);
  assert.match(r.warnings[0], /columns are not read/);
  await assert.rejects(film(studio, 'Later', path.join(dir, 'a2.mp4'), {...o, browserHelp: 'never'}), /createElement\('video'\)/);
});
test('a film that makes a video element is made by Remotion', {skip}, async () => {
  const r = await film(studio, 'Later', path.join(dir, 'b.mp4'), o);
  assert.deepEqual([seen(r.file, 5), r.helped.frames, r.warnings], [[0, 0, 8], 24, []]);
  assert.match(said.join('\n'), /Remotion draws this film.*video/);
});
test('only the frames in which something is missing are drawn by Remotion', {skip}, async () => {
  const r = await film(studio, 'Some', path.join(dir, 'c.mp4'), {...o, piece: 8});
  assert.deepEqual([r.helped.frames, r.frames, r.warnings, seen(r.file, 9), seen(r.file, 11, 25, 25), seen(r.file, 13, 25, 25)], [3, 24, [], [0, 4, 0], [8, 8, 8], [0, 4, 0]]);
});
test('single pictures and pictures in a row', {skip}, async () => {
  const a = await still(studio, 'Later', path.join(dir, 'd.png'), o), b = await sequence(studio, 'Some', path.join(dir, 'row'), {...o, frames: [0, 11], imageFormat: 'png'});
  assert.deepEqual([seen(a.file, 0), a.helped.frames, b.names, seen(path.join(b.dir, b.names[1]), 0, 25, 25), b.helped.frames], [[0, 0, 8], 1, ['element-00.png', 'element-11.png'], [8, 8, 8], 1]);
});
test('a mistake of the film is still a mistake', async () => assert.rejects(film(studio, 'Wrong', path.join(dir, 'e.mp4'), o), /a mistake of mine/));
