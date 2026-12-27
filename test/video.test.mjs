import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test, {after} from 'node:test';
import {CACHE, composition} from '../core/bundle.mjs';
import {film} from '../core/film.mjs';
import {Studio} from '../core/render.mjs';
import {pieces} from '../core/sound.mjs';

const dir = path.join(CACHE, 'video-test'), publicDir = path.join(dir, 'public'), entry = path.join(dir, 'index.tsx'), studio = new Studio({workers: 2});
fs.rmSync(dir, {recursive: true, force: true});
fs.mkdirSync(publicDir, {recursive: true});
after(async () => {
  await studio.close();
  fs.rmSync(dir, {recursive: true, force: true});
});
const ffmpeg = (args, input) => {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], {input, maxBuffer: 1 << 28});
  assert.equal(r.status, 0, String(r.stderr));
  return r.stdout;
};
// frame n of 60 (30 per second) has the brightness 16 + 3 n; a tone in its second second only
ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-s', '64x64', '-r', '30', '-i', '-', '-f', 'lavfi', '-i', 'aevalsrc=0.5*sin(2*PI*1000*t)*gte(t\\,1):s=48000:d=2',
  '-c:v', 'libx264', '-qp', '0', '-g', '15', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:a', 'aac', '-b:a', '256k', path.join(publicDir, 'grey.mp4')],
  Buffer.concat(Array.from({length: 60}, (_, n) => Buffer.concat([Buffer.alloc(4096, 16 + 3 * n), Buffer.alloc(2048, 128)]))));
ffmpeg(['-f', 'lavfi', '-i', 'aevalsrc=0.5*sin(2*PI*500*t):s=44100:d=3', path.join(publicDir, 'tone.wav')]);
fs.writeFileSync(entry, `import React from 'react';
import {Audio, Composition, Loop, OffthreadVideo, registerRoot, Sequence, staticFile} from 'remotion';
import {Audio as Sound, Video} from '@remotion/media';
import {getVideoMetadata} from '@remotion/media-utils';
const grey = staticFile('grey.mp4'), tone = staticFile('tone.wav'), size = {position: 'absolute', width: 64, height: 64};
const cases = {
  Plain: <OffthreadVideo src={grey} style={size} />,
  Trim: <Sequence from={10}><OffthreadVideo src={grey} trimBefore={12} trimAfter={24} style={size} /></Sequence>,
  Fast: <OffthreadVideo src={grey} playbackRate={2} style={size} />,
  Twice: <><OffthreadVideo src={grey} style={size} /><Sequence from={-6}><OffthreadVideo muted src={grey} style={{...size, left: 64}} /></Sequence></>,
  Loop: <Video loop src={grey} trimBefore={6} trimAfter={12} style={size} />,
  Sounds: <><Audio src={tone} volume={(f) => f / 48} /><Sequence from={24} durationInFrames={12}><Sound src={tone} playbackRate={2} /></Sequence></>,
};
registerRoot(() => <>{Object.entries(cases).map(([id, it]) => <Composition key={id} id={id} component={() => it} width={128} height={64} fps={24} durationInFrames={48} />)}
  <Composition id="Meta" component={() => null} width={64} height={64} fps={24} durationInFrames={1} calculateMetadata={async () => { const m = await getVideoMetadata(grey); return {width: 2 * m.width, durationInFrames: Math.round(m.durationInSeconds * 24)}; }} /></>);`);
/** The grey of a place in some frames, as the number of the video's frame; -1 where there is nothing. */
const seen = async (id, frames, x = 32) => (await studio.stills(await composition(id, {entry, publicDir}), frames, {dither: 0, background: '#ff0000'})).map((s) => {
  const [r, g] = s.data.subarray((32 * 128 + x) * 3);
  return r - g > 40 ? -1 : Math.round((g * 219) / 255 / 3);
});
const own = (f) => Math.floor((f / 24) * 30 + 1e-6);

test('a video shows the frame of its time', async () => {
  const list = [0, 1, 2, 3, 4, 20, 40, 47];
  assert.deepEqual(await seen('Plain', list), list.map(own));
});
test('going back, and the same file twice in one picture', async () => {
  assert.deepEqual(await seen('Plain', [40, 3, 41, 4]), [40, 3, 41, 4].map(own));
  const list = [0, 1, 2, 3, 30, 31];
  assert.deepEqual([await seen('Twice', list), await seen('Twice', list, 96)], [list.map(own), list.map((f) => own(f + 6))]);
});
test('cut, faster and in a loop', async () => {
  assert.deepEqual(await seen('Trim', [9, 10, 15, 21, 22]), [-1, own(12), own(17), own(23), -1]);
  assert.deepEqual(await seen('Fast', [0, 5, 20]), [0, own(10), own(40)]);
  assert.deepEqual(await seen('Loop', [0, 5, 6, 13]), [own(6), own(11), own(6), own(7)]);
});
test('calculateMetadata may ask for the size and length of a video', async () => {
  const c = await composition('Meta', {entry, publicDir});
  assert.deepEqual([c.width, c.height, c.frames], [128, 64, 48]);
});
/** Loudness in parts of 1/8 s. */
const loud = (file) => {
  const b = ffmpeg(['-i', file, '-ac', '1', '-ar', '8000', '-f', 's16le', '-']), v = new Int16Array(b.buffer, b.byteOffset, b.length >> 1);
  return Array.from({length: Math.floor(v.length / 1000)}, (_, i) => Math.sqrt(v.subarray(1000 * i, 1000 * i + 1000).reduce((s, q) => s + (q / 32768) ** 2, 0) / 1000));
};
test('the sound of a video and of its cut goes into the film', async () => {
  const a = await film(studio, 'Plain', path.join(dir, 'plain.mp4'), {entry, publicDir}), v = loud(a.file);
  assert.deepEqual([a.sound.map((f) => path.basename(f)), a.warnings], [['grey.mp4'], []]);
  assert.ok(v.slice(0, 7).every((q) => q < 0.01) && v.slice(9, 15).every((q) => Math.abs(q - 0.25) < 0.02), v.map((q) => q.toFixed(2)).join(' '));
  const b = await film(studio, 'Plain', path.join(dir, 'part.mp4'), {entry, publicDir, frameRange: [18, 35]}), w = loud(b.file);
  assert.ok(w[0] < 0.01 && w[4] > 0.24, w.map((q) => q.toFixed(2)).join(' '));
});
test('several sounds with their own volume and speed', async () => {
  const r = await film(studio, 'Sounds', path.join(dir, 'sounds.mp4'), {entry, publicDir, piece: 20}), v = loud(r.file);
  // a sound of one channel comes out of both at 0.707, as in Remotion. The volume rises evenly from 0 to 1; between 1 and 1.5 s another one is
  // added, an octave higher because it is played twice as fast, with both sides whole
  for (const i of [2, 6, 13, 15]) assert.ok(Math.abs(v[i] - (0.25 * (i + 0.5)) / 16) < 0.02, `${i}: ${v[i]}`);
  for (const i of [9, 10]) assert.ok(Math.abs(v[i] - Math.hypot((0.25 * (i + 0.5)) / 16, 0.354)) < 0.05, `${i}: ${v[i]}`);
});
test('a sound that stops, jumps or stands still ends there', () => {
  const s = (t, id = 'a') => ({id, src: 'x', t, rate: 1, pitch: 1, volume: 1});
  assert.deepEqual(pieces([[s(0)], [s(0.1)], [], [s(0.3)], [s(0.9)], [s(1), s(0, 'b')]], 10).map((p) => [p.from, p.t, p.volumes.length]), [[0, 0, 2], [3, 0.3, 1], [4, 0.9, 2], [5, 0, 1]]);
});
