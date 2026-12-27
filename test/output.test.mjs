import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test, {after} from 'node:test';
import {CACHE} from '../core/bundle.mjs';
import {film, sequence, still} from '../core/film.mjs';
import {framesFrom, parse} from '../core/options.mjs';
import {codecOf, soundOf} from '../core/output.mjs';
import {Studio} from '../core/render.mjs';

const dir = path.join(CACHE, 'output-test'), publicDir = path.join(dir, 'public'), entry = path.join(dir, 'index.tsx'), studio = new Studio({workers: 3, say: () => {}});
fs.rmSync(dir, {recursive: true, force: true});
fs.mkdirSync(publicDir, {recursive: true});
after(async () => {
  await studio.close();
  fs.rmSync(dir, {recursive: true, force: true});
});
const run = (cmd, args) => {
  const r = spawnSync(cmd, ['-v', 'error', ...args], {maxBuffer: 1 << 28});
  assert.equal(r.status, 0, String(r.stderr));
  return r.stdout;
};
run('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'aevalsrc=0.5*sin(2*PI*500*t)|0.5*sin(2*PI*500*t):s=48000:d=2', path.join(publicDir, 'tone.wav')]);
// four fields: red, green, half transparent blue, nothing; and a white bar that moves by 4 pixels a frame
fs.writeFileSync(entry, `import React from 'react';
import {Audio, Composition, registerRoot, staticFile, useCurrentFrame} from 'remotion';
const box = (left, background) => ({position: 'absolute', left, top: 0, width: 32, height: 64, background});
const Fields = ({loud}) => <><div style={box(0, '#c81e1e')} /><div style={box(32, '#14a03c')} /><div style={box(64, 'rgba(30, 60, 220, 0.5)')} /><div style={{...box(useCurrentFrame() * 4, 'white'), top: 64, width: 4}} />{loud ? <Audio src={staticFile('tone.wav')} /> : null}</>;
registerRoot(() => <><Composition id="Fields" component={Fields} width={128} height={96} fps={30} durationInFrames={24} defaultProps={{loud: true}} />
  <Composition id="Clear" component={Fields} width={128} height={96} fps={30} durationInFrames={24} defaultProps={{loud: false}} calculateMetadata={() => ({defaultCodec: 'prores', defaultPixelFormat: 'yuva444p10le', defaultProResProfile: '4444', defaultOutName: 'clear'})} /></>);`);
const about = (file) => JSON.parse(String(run('ffprobe', ['-count_packets', '-show_streams', '-show_format', '-of', 'json', file])));
/** Colour and transparency of a place in frame n. */
const at = (file, n, x, y, more = []) => {
  const all = run('ffmpeg', [...more, '-i', file, '-vf', `select=eq(n\\,${n}),scale=in_color_matrix=auto:flags=accurate_rnd+full_chroma_int`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
  return [...all.subarray((y * 128 + x) * 4, (y * 128 + x) * 4 + 4)];
};
const near = (a, b, by, what) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= by), `${what}: ${a} instead of ${b}`);
const make = (name, o = {}, id = 'Fields') => film(studio, id, path.join(dir, name), {entry, publicDir, ...o});

for (const [name, o, video, sound, by = 5] of [
  ['a.mp4', {}, 'h264 High yuv420p', 'aac'],
  ['b.mov', {codec: 'h264', audioCodec: 'pcm-16', pixelFormat: 'yuv444p'}, 'h264 High 4:4:4 Predictive yuv444p', 'pcm_s16le'],
  ['c.mkv', {}, 'h264 High yuv420p', 'pcm_s16le'],
  ['d.ts', {}, 'h264 High yuv420p', 'aac'],
  ['e.mp4', {codec: 'h265', crf: 12}, 'hevc Main yuv420p', 'aac', 7],
  ['f.webm', {}, 'vp8 0 yuv420p', 'opus'],
  ['g.webm', {codec: 'vp9'}, 'vp9 Profile 0 yuv420p', 'opus', 7],
  ['h.mp4', {codec: 'av1', frameRange: [0, 5]}, 'av1 Main yuv420p', 'aac', 8],
  ['i.mov', {}, 'prores HQ yuv422p10le', 'pcm_s16le'],
  ['i.mxf', {codec: 'prores', proResProfile: 'standard'}, 'prores Standard yuv422p10le', 'pcm_s16le'],
  ['j.mp4', {codec: 'h264', pixelFormat: 'yuv422p10le', x264Preset: 'veryfast', gopSize: 5}, 'h264 High 4:2:2 yuv422p10le', 'aac'],
]) test(`${name}: ${video} with ${sound}`, async () => {
  const r = await make(name, o), {streams: [v, a], format} = about(r.file), n = o.frameRange ? 6 : 24;
  assert.deepEqual([`${v.codec_name} ${v.profile} ${v.pix_fmt}`, a.codec_name, Number(v.nb_read_packets), r.warnings], [video, sound, n, []]);
  assert.deepEqual([v.width, v.height, v.color_space, v.color_range], [128, 96, v.codec_name === 'vp8' ? 'smpte170m' : 'bt709', 'tv']);
  assert.ok(Math.abs(Number(format.duration) - n / 30) < 0.05, format.duration);
  near(at(r.file, 5, 16, 32), [200, 30, 30, 255], by, 'red');
  near(at(r.file, 5, 48, 32), [20, 160, 60, 255], by, 'green');
  near(at(r.file, 5, 80, 32), [15, 30, 110, 255], by, 'blue on black');
  near(at(r.file, 5, 112, 32), [0, 0, 0, 255], by, 'nothing');
});
for (const [name, o, more] of [['k.webm', {codec: 'vp8', pixelFormat: 'yuva420p'}, ['-c:v', 'libvpx']], ['l.webm', {codec: 'vp9', pixelFormat: 'yuva420p', crf: 10}, ['-c:v', 'libvpx-vp9']], ['m.mov', {}, []]]) test(`${name} keeps what is transparent`, async () => {
  const {file} = await make(name, o, 'Clear');
  near(at(file, 5, 16, 32, more), [200, 30, 30, 255], 6, 'red');
  near(at(file, 5, 80, 32, more), [30, 60, 220, 128], 6, 'half transparent blue');
  assert.ok(at(file, 5, 112, 32, more)[3] < 3);
});
test('other colour spaces are named and calculated', async () => {
  for (const [colorSpace, tag] of [['bt601', 'smpte170m'], ['bt2020-ncl', 'bt2020nc']]) {
    const {file} = await make(`${colorSpace}.mp4`, {colorSpace, pixelFormat: 'yuv444p'}), [v] = about(file).streams;
    assert.equal(v.color_space, tag);
    near(at(file, 5, 16, 32), [200, 30, 30, 255], 6, colorSpace);
  }
});
test('a GIF: colours, speed and repetitions', async () => {
  const a = await make('n.gif', {everyNthFrame: 3, numberOfGifLoops: 2}), [v] = about(a.file).streams, bytes = fs.readFileSync(a.file), loop = bytes.indexOf('NETSCAPE2.0');
  assert.deepEqual([v.codec_name, Number(v.nb_read_packets), v.r_frame_rate, bytes.readUInt16LE(loop + 13)], ['gif', 8, '10/1', 2]);
  near(at(a.file, 5, 16, 32), [200, 30, 30, 255], 4, 'red');
  const b = await make('o.gif', {imageFormat: 'png', muted: true}, 'Fields');
  assert.equal(at(b.file, 5, 112, 32)[3], 0);
});
test('sound alone', async () => {
  for (const [name, codec, o = {}] of [['p.mp3', 'mp3'], ['p.wav', 'pcm_s16le', {sampleRate: 44100}], ['p.aac', 'aac'], ['p.m4a', 'aac']]) {
    const r = await make(name, {codec: undefined, ...o}), {streams, format} = about(r.file);
    assert.deepEqual([streams.length, streams[0].codec_name, streams[0].channels, streams[0].sample_rate], [1, codec, 2, String(o.sampleRate || 48000)]);
    assert.ok(Math.abs(Number(format.duration) - 0.8) < 0.06, `${name}: ${format.duration}`);
  }
});
test('the sound in a file of its own, no sound, and a silent track', async () => {
  const r = await make('q.mp4', {separateAudioTo: path.join(dir, 'apart.mp3')});
  assert.deepEqual([about(r.file).streams.length, about(r.separate).streams[0].codec_name], [1, 'mp3']);
  assert.equal(about((await make('r.mp4', {muted: true})).file).streams.length, 1);
  assert.equal(about((await make('s.mp4', {codec: 'h264', enforceAudioTrack: true, pixelFormat: 'yuv420p', imageFormat: 'jpeg'}, 'Clear')).file).streams.length, 2);
});
test('parts of a film, another size, title and length', async () => {
  const r = await make('t.mp4', {frameRange: [[0, 4], [20, null]], scale: 0.55, metadata: {title: 'One=two'}}), {streams: [v], format} = about(r.file);
  assert.deepEqual([Number(v.nb_read_packets), v.width, v.height, format.tags.title], [9, 70, 52, 'One=two']);
  assert.deepEqual((({w, h, frames, rate}) => [w, h, frames, rate])(await make('u.mp4', {width: 101, height: 77, fps: 10, durationInFrames: 7})), [100, 76, 7, 10]);
});
test('what does not go together is said', async () => {
  for (const [name, o, why] of [['x.gif', {codec: 'h264'}, /cannot be a \.gif/], ['x.mp4', {crf: 60}, /from 1 to 51/], ['x.mp4', {crf: 20, videoBitrate: '2M'}, /not both/], ['x.mp4', {encodingMaxRate: '2M'}, /needs "encodingBufferSize"/], ['x.mp4', {pixelFormat: 'yuva420p'}, /goes with vp8 and vp9/],
    ['x.mp4', {audioCodec: 'opus'}, /cannot have opus/], ['x.mp4', {proResProfile: 'hq'}, /goes with the codec prores/], ['x.mp4', {frameRange: [0, 24]}, /no frames 0-24/], ['x.mp4', {codec: 'mpeg2'}, /no codec "mpeg2"/], ['a.mp4', {overwrite: false}, /exists already/]]) await assert.rejects(make(name, o), why);
});
test('codecs and sounds follow the names of the files', () => {
  assert.deepEqual(['a.mp4', 'a.mov', 'a.mkv', 'a.webm', 'a.ts', 'a.hevc', 'a.gif', 'a.mp3', 'a.m4a', 'a'].map((out) => codecOf({out})), ['h264', 'prores', 'h264-mkv', 'vp8', 'h264-ts', 'h265', 'gif', 'mp3', 'aac', 'h264']);
  assert.deepEqual([codecOf({out: 'a.webm', config: 'vp9'}), codecOf({out: 'a.mov', composition: 'h264', config: 'prores'}), codecOf({composition: 'gif', config: 'h264'}), codecOf({out: 'a.mp4', config: 'gif'})], ['vp9', 'h264', 'gif', 'h264']);
  assert.deepEqual([soundOf('h264', {preferLossless: true}), soundOf('vp9', {}, 'mkv'), soundOf('av1', {}, 'webm'), soundOf('h264', {separateAudioTo: 'x.wav'}), soundOf('gif', {})], ['pcm-16', 'pcm-16', 'opus', 'pcm-16', null]);
});
test('single pictures', async () => {
  const options = {entry, publicDir, frame: 5}, open = (file) => at(file, 0, 16, 32).concat(at(file, 0, 80, 32));
  for (const [name, by, clear] of [['1.png', 0, true], ['1.webp', 6, true], ['1.jpg', 4, false]]) {
    const r = await still(studio, 'Fields', path.join(dir, name), options);
    near(open(r.file), clear ? [200, 30, 30, 255, 30, 60, 220, 128] : [200, 30, 30, 255, 15, 30, 110, 255], by || 1, name);
  }
  const a = await still(studio, 'Fields', null, {...options, imageFormat: 'jpeg', jpegQuality: 100}), b = await still(studio, 'Fields', null, {...options, imageFormat: 'jpeg', jpegQuality: 10, frame: -19});
  // the first number of the table by which brightness is divided
  assert.deepEqual([a, b].map((q) => q.buffer[q.buffer.indexOf('ffdb', 0, 'hex') + 5]).concat(b.frame), [1, 80, 5]);
  const {buffer} = await still(studio, 'Fields', path.join(dir, '1.pdf'), {...options, scale: 2, browserHelp: 'never'});
  assert.match(buffer.toString('latin1'), /^%PDF[\s\S]*\/MediaBox \[0 0 96 72\][\s\S]*\/Width 256 \/Height 192[\s\S]*%%EOF\s*$/);
  await assert.rejects(still(studio, 'Fields', path.join(dir, '2.png'), {...options, frame: 24}), /no frame 24/);
});
test('pictures in a row', async () => {
  const r = await sequence(studio, 'Fields', path.join(dir, 'row'), {entry, publicDir, imageFormat: 'png', frames: [0, 7, 12]});
  assert.deepEqual([r.names, fs.readdirSync(r.dir).sort()], [['element-00.png', 'element-07.png', 'element-12.png'], ['element-00.png', 'element-07.png', 'element-12.png']]);
  assert.deepEqual([at(path.join(r.dir, 'element-07.png'), 0, 30, 80), at(path.join(r.dir, 'element-07.png'), 0, 40, 80)], [[255, 255, 255, 255], [0, 0, 0, 0]]);
  const q = await sequence(studio, 'Fields', path.join(dir, 'row2'), {entry, publicDir, frameRange: [0, 9], everyNthFrame: 4, imageSequencePattern: 'f_[frame].[ext]'});
  assert.deepEqual(q.names, ['f_0.jpeg', 'f_4.jpeg', 'f_8.jpeg']);
});
test('flags as Remotion reads them', () => {
  assert.deepEqual(parse(['render', 'A', '--codec', 'gif', '--scale=0.5', '--no-overwrite', '--metadata=a=b=c', '--muted', 'x.gif', '--typo']), {words: ['render', 'A', 'x.gif'], given: {codec: 'gif', scale: 0.5, overwrite: false, metadata: ['a=b=c'], muted: true}, unknown: ['typo']});
  assert.throws(() => parse(['--crf=high']), /needs a number/);
  assert.deepEqual(['5', '0-9', '100-', '0,30', '0-9,30-'].map(framesFrom), [{range: 5}, {range: [0, 9]}, {range: [100, null]}, {frames: [0, 30]}, {range: [[0, 9], [30, null]]}]);
  assert.throws(() => framesFrom('a-b'), /--frames is/);
});
