/** The command line, remotion.config.ts and the functions with Remotion's names. */
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test, {after} from 'node:test';
import {fileURLToPath} from 'node:url';
import * as R from '../core/index.mjs';
import {CACHE, HOME, ROOT} from '../core/bundle.mjs';

const dir = path.join(CACHE, 'cli-test'), entry = path.join(dir, 'root.tsx'), at = (f) => path.join(dir, f), rel = (f) => path.relative(HOME, at(f));
fs.rmSync(dir, {recursive: true, force: true});
fs.mkdirSync(at('public'), {recursive: true});
after(() => fs.rmSync(dir, {recursive: true, force: true}));
// the colour comes from the props, after calculateMetadata() has added its part, or from the environment
fs.writeFileSync(entry, `import React from 'react';
import {AbsoluteFill, Composition, getInputProps, registerRoot, useVideoConfig} from 'remotion';
const Plain = ({colour}) => <AbsoluteFill style={{background: process.env.COLOUR_OF_TEST || '#' + colour}} />;
const Named = () => <AbsoluteFill style={{background: getInputProps().colour || '#fff', width: useVideoConfig().id === 'Two' ? '100%' : 0}} />;
registerRoot(() => <><Composition id="One" component={Plain} width={64} height={48} fps={25} durationInFrames={10} defaultProps={{colour: '00'}} calculateMetadata={({props}) => ({props: {colour: props.colour + 'ff00'}, durationInFrames: 12})} />
  <Composition id="Two" component={Named} width={32} height={32} fps={30} durationInFrames={1} /></>);`);
fs.writeFileSync(at('remotion.config.ts'), `import {Config} from '@remotion/cli/config';
Config.setCodec('gif'); Config.setScale(0.5); Config.setStillImageFormat('jpeg'); Config.Output.setOverwriteOutput(true); Config.overrideFfmpegCommand(({args}) => args);`);
fs.writeFileSync(at('test.env'), 'COLOUR_OF_TEST="#0000ff"\n');
fs.writeFileSync(at('props.json'), '\uFEFF{"colour": "ff"}');
fs.writeFileSync(at('none.config.ts'), '');
const cli = (...args) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin/cli.mjs'), ...args, `--public-dir=${rel('public')}`, ...(args.some((a) => a.startsWith('--config')) ? [] : [`--config=${rel('none.config.ts')}`]), '--browser-help=never'], {encoding: 'utf8'});
  return {code: r.status, out: r.stdout.trim(), err: r.stderr.trim()};
};
const colour = (file) => [...spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']).stdout.subarray(0, 3)].map((v) => Math.round(v / 51));
const facts = (file) => String(spawnSync('ffprobe', ['-v', 'error', '-count_packets', '-show_entries', 'stream=codec_name,width,height,nb_read_packets', '-of', 'csv=p=0', file]).stdout).trim();

test('compositions', () => {
  assert.deepEqual(cli('compositions', rel('root.tsx')), {code: 0, out: 'One                 25      64x48       12 (0.48 sec)\nTwo                 30      32x32       Still', err: ''});
  assert.equal(cli('compositions', rel('root.tsx'), '-q').out, 'One Two');
});
test('render: names, props, frames and what is refused', () => {
  const a = cli('render', rel('root.tsx'), 'One', rel('a.mp4'), '--frames=2-6', `--props=${rel('props.json')}`);
  assert.deepEqual([a.code, a.err, facts(at('a.mp4')), colour(at('a.mp4'))], [0, '', 'h264,64,48,5', [5, 5, 0]]);
  assert.match(a.out, /a\.mp4: 64x48, 5 frames, 0\.20 s, .* sound: none; made in 0:0\d$/);
  const b = cli('render', rel('root.tsx'), rel('a.mp4'));
  assert.match(b.err, /No composition .*There are: One, Two/);
  assert.match(cli('render', rel('root.tsx')).err, /Which composition\? There are: One, Two/);
  assert.match(cli('render', rel('root.tsx'), 'One', rel('a.mp4'), '--no-overwrite').err, /exists already/);
  assert.match(cli('render', rel('root.tsx'), 'One', rel('b.mp4'), '--output=c.mp4').err, /Two places/);
  assert.match(cli('paint').err, /There is no command "paint"/);
  assert.equal(cli('--help').code, 0);
});
test('render: pictures in a row, sound alone, the environment', () => {
  assert.equal(cli('render', rel('root.tsx'), 'One', rel('row'), '--sequence', '--every-nth-frame=5', '--image-format=png').code, 0);
  assert.deepEqual(fs.readdirSync(at('row')), ['element-00.png', 'element-05.png', 'element-10.png']);
  const r = cli('render', `--entry=${rel('root.tsx')}`, 'One', rel('b.mp4'), `--env-file=${rel('test.env')}`, '--quiet');
  assert.deepEqual([r, colour(at('b.mp4'))], [{code: 0, out: '', err: ''}, [0, 0, 5]]);
  assert.equal(cli('render', rel('root.tsx'), 'One', rel('c.wav')).code, 0);
  assert.equal(facts(at('c.wav')).split(',')[0], 'pcm_s16le');
});
test('remotion.config.ts is followed, and flags go before it', () => {
  const config = `--config=${rel('remotion.config.ts')}`;
  assert.equal(cli('render', rel('root.tsx'), 'One', rel('d'), config).code, 0);
  assert.equal(facts(at('d.gif')), 'gif,32,24,12');
  assert.equal(cli('render', rel('root.tsx'), 'One', rel('e.mp4'), config, '--scale=1').code, 0);
  assert.equal(facts(at('e.mp4')), 'h264,64,48,12');
  assert.equal(cli('still', rel('root.tsx'), 'Two', rel('f'), config, "--props={\"colour\":\"red\"}").code, 0);
});
test('still', () => {
  const r = cli('still', rel('root.tsx'), 'One', rel('g.png'), '--frame=-1', '--scale=2');
  assert.deepEqual([r.err, facts(at('g.png')), colour(at('g.png'))], ['', 'png,128,96,1', [0, 5, 0]]);
  assert.match(cli('still', rel('root.tsx'), 'One', rel('h.png'), '--image-format=jpeg').err, /is no jpeg file/);
});

test('the functions with the names of Remotion', async () => {
  const serveUrl = await R.bundle({entryPoint: entry, publicDir: at('public')}), more = {browserHelp: 'never', logLevel: 'error'};
  assert.deepEqual((await R.getCompositions(serveUrl, more)).map((c) => [c.id, c.durationInFrames]), [['One', 12], ['Two', 1]]);
  const composition = await R.selectComposition({serveUrl, id: 'One', inputProps: {colour: 'ff'}, ...more}), seen = [], started = [];
  assert.deepEqual([composition.props, composition.width], [{colour: 'ffff00'}, 64]);
  // calculateMetadata() is not asked a second time: its part would come twice
  const a = await R.renderMedia({composition, serveUrl, codec: 'h264', outputLocation: at('m.mp4'), inputProps: {colour: 'ff'}, onProgress: (p) => seen.push(p), onStart: (s) => started.push(s.frameCount), ...more});
  assert.deepEqual([a.buffer, a.contentType, facts(at('m.mp4')), colour(at('m.mp4')), started, seen.at(-1).progress, seen.at(-1).renderedFrames], [null, 'video/mp4', 'h264,64,48,12', [5, 5, 0], [12], 1, 12]);
  const b = await R.renderMedia({composition: {...composition, width: 32, durationInFrames: 4}, serveUrl, codec: 'vp8', ...more});
  fs.writeFileSync(at('n.webm'), b.buffer);
  assert.deepEqual([facts(at('n.webm')), b.contentType], ['vp8,32,48,4', 'video/webm']);
  const c = await R.renderStill({composition, serveUrl, frame: 3, imageFormat: 'jpeg', ...more}), d = await R.renderStill({composition, serveUrl, output: at('o.png'), envVariables: {COLOUR_OF_TEST: '#f0f'}, ...more});
  delete process.env.COLOUR_OF_TEST;
  assert.deepEqual([c.buffer.subarray(0, 2).toString('hex'), c.contentType, d.buffer, colour(at('o.png'))], ['ffd8', 'image/jpeg', null, [5, 0, 5]]);
  const got = [], e = await R.renderFrames({composition, serveUrl, outputDir: null, imageFormat: 'png', frameRange: [1, 3], inputProps: {}, onStart: () => {}, onFrameUpdate: (n, f) => got.push([n, f]), onFrameBuffer: (bytes, f) => got.push(bytes.length > 50 ? f : 'empty'), ...more});
  assert.deepEqual([e.frameCount, got.filter((q) => !Array.isArray(q)).sort(), got.filter(Array.isArray).map((q) => q[0])], [3, [1, 2, 3], [1, 2, 3]]);
});
test('a render that is called off', async () => {
  const {cancelSignal, cancel} = R.makeCancelSignal(), o = {serveUrl: entry, browserHelp: 'never', logLevel: 'error', publicDir: at('public')}, composition = {...(await R.selectComposition({...o, id: 'One'})), durationInFrames: 3000};
  const stopped = R.renderMedia({...o, composition, codec: 'h264', outputLocation: at('p.mp4'), cancelSignal, onProgress: ({renderedFrames}) => renderedFrames > 20 && cancel()}), next = R.renderStill({...o, composition, output: at('q.png')});
  await assert.rejects(stopped, (e) => R.isUserCancelledRender(e) && /renderMedia\(\) got cancelled/.test(e.message));
  await next;
  assert.deepEqual([fs.existsSync(at('p.mp4')), colour(at('q.png'))], [false, [0, 5, 0]]);
  await assert.rejects(R.renderMedia({...o, composition, codec: 'h264', serveUrl: 'https://example.com'}), /made by Remotion's own bundle/);
});
