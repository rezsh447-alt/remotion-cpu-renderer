#!/usr/bin/env node
// Renders Remotion compositions on the processor, without a browser. Run it in the folder of your project:
//   remotion-cpu-renderer list                                    the compositions and their lengths
//   remotion-cpu-renderer film <Composition> <out.mp4>            the whole film, with the sound it plays
//   remotion-cpu-renderer stills <Composition> <outDir> <frames>  PNG files; <frames>: 4,7,100-140 or 0-500:48 or all:48
// Options:
//   --entry=<file>      the file that calls registerRoot() (default: src/index.ts and the like)
//   --props='{"a":1}'   added to the composition's default props
//   --scale=2           twice the width and height
//   --frames=0-479      film: only these frames
//   --quality=17        film: x264's crf, smaller is better
//   --sound=<file>      film: this sound instead of its own;  --silent: none
//   --threads=<n>       threads that run the React code (normally chosen by itself)
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {composition, compositions, film, png, Studio} from '../core/index.mjs';

const args = process.argv.slice(2), words = args.filter((a) => !a.startsWith('--'));
const o = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => a.slice(2).split(/=(.*)/s)).map(([k, v]) => [k, v ?? true]));
const [what, id, out, list] = words, clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const usage = (why) => {
  const text = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1);
  console.error(`${why ? `${why}\n\n` : ''}${text.slice(0, text.findIndex((l) => !l.startsWith('//'))).map((l) => l.slice(3)).join('\n')}`);
  process.exit(why ? 1 : 0);
};
const unknown = Object.keys(o).filter((k) => !['entry', 'props', 'scale', 'frames', 'quality', 'sound', 'silent', 'threads', 'help'].includes(k));
if (o.help || !what) usage();
if (unknown.length) usage(`Unknown: ${unknown.map((k) => `--${k}`).join(' ')}`);
/** "4,7,100-140,0-500:48,all:48" as numbers. */
const numbers = (s, all) => [...new Set(s.split(',').flatMap((q) => {
  const m = q.match(/^(?:(\d+)(?:-(\d+))?|all)(?::(\d+))?$/);
  if (!m) throw new Error(`"${q}" is not a frame (4), a range (100-140, 0-500:48) or all:48`);
  const a = Number(m[1] ?? 0), b = Math.min(all - 1, Number(m[2] ?? (m[1] === undefined ? all - 1 : a))), step = Number(m[3] || 1);
  if (a >= all) throw new Error(`There is no frame ${a}: the film has 0 to ${all - 1}`);
  return Array.from({length: Math.floor((b - a) / step) + 1}, (_, i) => a + i * step);
}))];

const studio = new Studio({...(o.threads ? {workers: Number(o.threads)} : {}), say: (t) => console.error(t)});
for (const s of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(s, () => studio.stop('Stopped: started again with the same words, the film goes on from here'));
let failed = 0;
try {
  const from = {entry: o.entry, props: o.props ? JSON.parse(o.props) : {}}, scale = Number(o.scale || 1);
  if (what === 'list') {
    for (const c of await compositions(from)) console.log(`${c.id.padEnd(24)}${c.width ? `${c.width}x${c.height}, ${c.durationInFrames} frames, ${c.fps} per second` : 'size and length are worked out when it is rendered'}`);
  } else if (what === 'film' && out) {
    const range = o.frames ? String(o.frames).match(/^(\d+)-(\d+)$/) : null;
    if (o.frames && !range) usage(`--frames=<first>-<last>, not ${o.frames}`);
    let told = performance.now(), before = null;
    const r = await film(studio, id, out, {...from, scale, quality: Number(o.quality || 17), sound: o.silent ? false : o.sound, ...(range ? {from: Number(range[1]), to: Number(range[2]) + 1} : {}),
      progress: (n, all) => {
        const t = performance.now();
        before ??= {n, t};
        if (!n) console.log(`${id}: ${all} frames`);
        else if (n === before.n && n < all) console.log(`${id}: ${n} of ${all} frames are there already`);
        if (n === before.n || (t - told < 5000 && n < all)) return;
        told = t;
        const fps = (n - before.n) / ((t - before.t) / 1000);
        console.log(`${n}/${all}  ${fps.toFixed(1)} frames/s  ${clock((all - n) / fps)} left`);
      }});
    for (const w of [...r.warnings, r.note].filter(Boolean)) console.log(`! ${w}`);
    console.log(`${out}: ${r.w}x${r.h}, ${r.frames} frames, ${r.length.toFixed(1)} s, ${r.mb} MB, sound: ${r.sound ? path.basename(r.sound) : 'none'}; made in ${clock(r.seconds)}`);
  } else if (what === 'stills' && out) {
    const program = await composition(id, from), said = new Set();
    fs.mkdirSync(out, {recursive: true});
    await studio.stills(program, numbers(list || '0', program.frames), {scale, each: (s) => {
      const file = path.join(out, `${id}_${s.frame}.png`);
      fs.writeFileSync(file, png(s.rgb, s.width, s.height));
      console.log(file);
      for (const w of s.warnings) if (!said.has(w)) said.add(w), console.log(`! ${w} (frame ${s.frame})`);
    }});
  } else usage(`What is "${words.join(' ')}"?`);
} catch (e) {
  failed = 1;
  console.error(String(e.message).split('\n').slice(0, 6).join('\n'));
}
await studio.close();
process.exit(failed);
