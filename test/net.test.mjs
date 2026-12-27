/** Files from the network are drawn and heard like those on the disk. The server is this test itself. */
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import {createRequire} from 'node:module';
import path from 'node:path';
import test, {after} from 'node:test';
import {CACHE, composition} from '../core/bundle.mjs';
import {film} from '../core/film.mjs';
import {Studio} from '../core/render.mjs';

const dir = path.join(CACHE, 'net-test'), publicDir = path.join(dir, 'public'), entry = path.join(dir, 'index.tsx'), studio = new Studio({workers: 2}), asked = [];
fs.rmSync(dir, {recursive: true, force: true});
fs.mkdirSync(publicDir, {recursive: true});
const ff = (...a) => assert.equal(spawnSync('ffmpeg', ['-y', '-v', 'error', ...a]).status, 0);
ff('-f', 'lavfi', '-i', 'testsrc2=s=80x60:r=24:d=1', '-f', 'lavfi', '-i', 'sine=440:d=1:r=48000', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(publicDir, 'clip.mp4'));
ff('-f', 'lavfi', '-i', 'testsrc=s=80x60', '-frames:v', '1', path.join(publicDir, 'pic.png'));
ff('-f', 'lavfi', '-i', 'sine=880:d=1:r=48000', path.join(publicDir, 'tone.wav'));
fs.copyFileSync(path.join(path.dirname(createRequire(import.meta.url).resolve('@fontsource/vazirmatn/package.json')), 'files/vazirmatn-latin-700-normal.woff2'), path.join(publicDir, 'letters.woff2'));
fs.writeFileSync(path.join(publicDir, 'look.css'), '@font-face { font-family: "Far"; src: url("letters.woff2") format("woff2") } .far { font: 30px Far; color: #00f }');
const server = http.createServer((q, r) => {
  const file = path.join(publicDir, path.basename(new URL(q.url, 'http://x').pathname));
  asked.push(q.url);
  if (!fs.existsSync(file)) return r.writeHead(404).end('no');
  r.writeHead(200, {'content-type': {'.mp4': 'video/mp4', '.png': 'image/png', '.wav': 'audio/wav', '.css': 'text/css', '.woff2': 'font/woff2'}[path.extname(file)], 'access-control-allow-origin': '*'});
  return fs.createReadStream(file).pipe(r);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const far = `http://127.0.0.1:${server.address().port}/`;
after(async () => {
  server.close();
  await studio.close();
  fs.rmSync(dir, {recursive: true, force: true});
});
fs.writeFileSync(entry, `import React from 'react';
import {Audio, Composition, Img, OffthreadVideo, registerRoot, staticFile, useDelayRender} from 'remotion';
const Page = ({far}) => {
  const at = (f) => (far ? far + f : staticFile(f)), {delayRender, continueRender} = useDelayRender(), [h] = React.useState(() => delayRender('the font'));
  React.useEffect(() => { const f = new FontFace('Mine', \`url(\${at('letters.woff2')})\`); f.load().then(() => { document.fonts.add(f); continueRender(h); }); }, []);
  return <div style={{position: 'absolute', inset: 0, background: '#fff'}}><Img src={at('pic.png')} /><OffthreadVideo src={at('clip.mp4')} volume={0.5} /><Audio src={at('tone.wav')} />
    <div style={{position: 'absolute', left: 0, top: 60, width: 60, height: 40, background: \`url(\${at('pic.png')}) center / cover\`}} /><div style={{position: 'absolute', left: 70, top: 60, font: '30px Mine'}}>abc</div></div>;
};
const Lost = ({far}) => <Img src={far + 'lost.png'} />;
const Sheet = ({far}) => <div style={{position: 'absolute', inset: 0, background: '#fff'}}><style>{\`@import url("\${far}look.css");\`}</style><div className="far">letters</div></div>;
registerRoot(() => <>{Object.entries({Page, Lost, Sheet}).map(([id, c]) => <Composition key={id} id={id} component={c} width={200} height={100} fps={24} durationInFrames={24} defaultProps={{far: ''}} />)}</>);`);
const picture = async (id, props, frame = 12) => {
  const [s] = await studio.stills(await composition(id, {entry, publicDir, props}), [frame], {dither: 0});
  assert.deepEqual(s.warnings, []);
  return s.data;
};

test('pictures, videos and fonts look the same from afar', async () => {
  const [a, b] = [await picture('Page', {}), await picture('Page', {far})];
  assert.ok(new Set(a).size > 50);
  assert.ok(a.equals(b));
  assert.ok(['pic.png', 'clip.mp4', 'letters.woff2'].every((f) => asked.includes(`/${f}`)));
});
test('the sound comes along', async () => {
  const level = (f) => Number(spawnSync('ffmpeg', ['-i', f, '-af', 'volumedetect', '-f', 'null', '-'], {encoding: 'utf8'}).stderr.match(/mean_volume: (\S+)/)[1]);
  const [a, b] = [await film(studio, 'Page', path.join(dir, 'a.mp4'), {entry, publicDir}), await film(studio, 'Page', path.join(dir, 'b.mp4'), {entry, publicDir, props: {far}})];
  assert.ok(level(b.file) > -40);
  assert.equal(level(a.file), level(b.file));
});
test('a style sheet from the network with a font beside it', async () => {
  const s = await picture('Sheet', {far});
  let blue = 0;
  for (let i = 0; i < s.length; i += 3) blue += s[i] < 80 && s[i + 2] > 200;
  assert.ok(blue > 150, `${blue} blue pixels`);
  assert.ok(asked.includes('/look.css'));
});
test('what the server does not have is said', async () => assert.rejects(picture('Lost', {far}), /lost\.png cannot be loaded: the server answers 404/));
