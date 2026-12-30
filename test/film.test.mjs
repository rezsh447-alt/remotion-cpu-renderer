import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test, {after} from 'node:test';
import {bundle, CACHE, composition, compositions, HOME} from '../core/bundle.mjs';
import {film} from '../core/film.mjs';
import {Studio} from '../core/render.mjs';

const dir = path.join(CACHE, 'film-test'), entry = 'example/index.tsx', heard = [];
fs.rmSync(dir, {recursive: true, force: true});
fs.mkdirSync(dir, {recursive: true});
const studio = new Studio({workers: 3, say: (t) => heard.push(t)});
after(async () => {
  await studio.close();
  fs.rmSync(dir, {recursive: true, force: true});
});
const frames = (file) => Number(spawnSync('ffprobe', ['-v', 'error', '-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', file], {encoding: 'utf8'}).stdout);
/** 96 small frames; `trouble` is run before each of them. */
const small = async (trouble = '') => ({...(await bundle(`import React from 'react';\nimport fs from 'node:fs';\nconst dir = ${JSON.stringify(dir)};
export default {width: 320, height: 192, fps: 24, frames: 96, draw: (f) => { ${trouble}; return <svg width={320} height={192} viewBox="0 0 320 192"><rect width={320} height={192} fill="#203040" /><circle cx={20 + f * 3} cy={96} r={15} fill="#f80" /></svg>; }};`, HOME, 'small')), frames: 96, fps: 24});

test('the example is found and becomes a film of the right length', async () => {
  assert.deepEqual((await compositions({entry})).map((c) => [c.id, c.width, c.height, c.fps, c.durationInFrames]), [['Example', 1280, 720, 30, 90], ['Space', 1280, 720, 30, 90]]);
  const out = path.join(dir, 'example.mp4'), r = await film(studio, 'Example', out, {entry});
  assert.deepEqual([frames(out), r.w, r.h, r.warnings], [90, 1280, 720, []]);
});
test('an unknown name says which ones there are', () => assert.rejects(composition('Other', {entry}), /No composition Other\. There are: Example/));
test('a thread that dies is replaced and its frames are drawn again', async () => {
  const file = path.join(dir, 'thread.mp4');
  await studio.video(await small("if (f === 30 && !fs.existsSync(dir + '/died')) { fs.writeFileSync(dir + '/died', ''); process.exit(3); }"), file);
  assert.ok(fs.existsSync(path.join(dir, 'died')));
  assert.equal(frames(file), 96);
});
test('a mistake in the film names its frame and leaves no half file', async () => {
  const file = path.join(dir, 'mistake.mp4');
  await assert.rejects(studio.video(await small("if (f === 40) throw new Error('no such drawing')"), file), /Frame 40: Error: no such drawing/);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('mistake')), []);
});
test('a stopped film goes on where it was', async () => {
  const p = await small(), piece = (a, b) => path.join(dir, `piece_${a}-${b}.mp4`), options = {cut: 24};
  await assert.rejects(studio.video(p, piece, {...options, progress: (n) => n === 60 && studio.stop('Stopped by the test')}), /Stopped by the test/);
  assert.equal(fs.readdirSync(dir).filter((f) => /^piece_.*\.mp4$/.test(f)).length, 2);
  assert.equal((await studio.video(p, piece, options)).drawn, 48);
});
test('a lost drawing process is started again', async () => {
  const file = path.join(dir, 'lost.mp4');
  let killed = false;
  await studio.video(await small('for (const t = Date.now(); Date.now() - t < 20; );'), file, {progress: (n) => n === 30 && !killed && (killed = studio._drawer.p.kill())});
  assert.ok(killed && heard.some((t) => /Trying again/.test(t)), heard.join('\n'));
  assert.equal(frames(file), 96);
});
