#!/usr/bin/env node
// Renders Remotion compositions on the processor, without a browser. The commands and flags are those of "npx remotion".
// Run it in the folder of your project:
//   remotion-cpu-renderer render [entry] [composition] [output]   a film, a GIF, a sound file, or pictures in a row
//   remotion-cpu-renderer still [entry] [composition] [output]    one frame: .png .jpg .webp .pdf
//   remotion-cpu-renderer compositions [entry]                    what there is, with sizes and lengths
//   remotion-cpu-renderer gpu [entry] [composition]               tries the graphics card of this computer against the processor
//
// The ending of the output chooses the kind of file: .mp4 .mov .mkv .webm .ts .hevc .mxf .gif .mp3 .wav .aac .m4a ...
//   --codec=h264|h265|vp8|vp9|av1|prores|h264-mkv|h264-ts|gif|mp3|aac|wav        --audio-codec=aac|mp3|opus|pcm-16
//   --crf=18  --video-bitrate=8M  --max-rate=  --buffer-size=  --x264-preset=    --audio-bitrate=320k  --sample-rate=48000
//   --pixel-format=yuv420p|yuva420p|yuv444p|...  --prores-profile=hq|4444|...    --color-space=bt709|bt601|bt2020-ncl
//   --frames=0-99 (or 100-, 7, 0,30,60, 0-9,30-59)  --every-nth-frame=2          --muted  --enforce-audio-track  --separate-audio-to=
//   --scale=2  --width=  --height=  --fps=  --duration=                          --gop=  --number-of-gif-loops=  --hardware-acceleration=
//   --sequence  --image-format=png|jpeg|webp|pdf  --jpeg-quality=80              --image-sequence-pattern=[frame].[ext]
//   --frame=0 (still; -1 is the last one)                                        --metadata=title=My_film  --no-overwrite
//   --props='{"a":1}' (or a JSON file)  --public-dir=  --env-file=  --config=    --concurrency=8 (or 50%)  --log=  --quiet
// Of this renderer alone:
//   --entry=<file>           the file that calls registerRoot(), if it is not the first word
//   --sound=<file>           is heard instead of the film's own sound
//   --gpu=auto|on|off        who draws 3D scenes: the graphics card when there is one that does it well (auto), only it, or the processor
//   --browser-help=never     what cannot be drawn here is normally drawn by the Remotion of your project, if it has a browser;
//                            never: it is left out and reported;  always: Remotion draws everything
// Settings in remotion.config.ts are followed; a flag goes before them.
import fs from 'node:fs';
import path from 'node:path';
import {createInterface} from 'node:readline/promises';
import {fileURLToPath} from 'node:url';
import {threads} from '../core/api.mjs';
import {PROCESSOR, verdict, wanting} from '../core/card.mjs';
import {describe, film, sequence, still} from '../core/film.mjs';
import {envOf, framesFrom, options, parse} from '../core/options.mjs';
import {Studio} from '../core/render.mjs';

const usage = (why) => {
  const text = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1);
  console.error(`${why ? `${why}\n\n` : ''}${text.slice(0, text.findIndex((l) => !l.startsWith('//'))).map((l) => l.slice(3)).join('\n')}`);
  process.exit(why ? 1 : 0);
};
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`, near = (f) => path.relative(process.cwd(), f).replace(/^(\.\.[\\/]){2,}.*/, f);
const NAMES = {render: 'render', film: 'render', still: 'still', compositions: 'compositions', list: 'compositions', gpu: 'gpu'};
const lengthOf = (c) => (c.durationInFrames === 1 ? 'Still' : `${c.durationInFrames} (${(c.durationInFrames / c.fps).toFixed(2)} sec)`);

let studio, failed = 0, stopped = false;
const heard = [];
for (const s of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(s, () => {
  if (stopped) process.exit(1);
  stopped = true;
  for (const f of heard) f();
  studio?.stop('Stopped: started again with the same words, a film goes on from here');
});
try {
  const {words, given, unknown} = parse(process.argv.slice(2)), what = NAMES[words[0]];
  if (given.help || !words.length) usage();
  if (!what) usage(`There is no command "${words[0]}"`);
  if (unknown.length) console.error(`Not known here, and left out: ${unknown.map((k) => `--${k}`).join(' ')}`);
  const o = await options(given, what === 'still'), silent = o.quiet || o.log === 'error', say = (t) => silent || console.error(t);
  words.shift();
  if (words.length && (/\.[cm]?[jt]sx?$/.test(words[0]) || fs.existsSync(path.resolve(words[0], 'index.html')))) o.entry = words.shift();
  o.envVariables = envOf(o.envFile);
  o.cancelSignal = (f) => heard.push(f);
  if (o.browserHelp && !['auto', 'never', 'always'].includes(o.browserHelp)) usage(`--browser-help is auto, never or always, not ${o.browserHelp}`);

  /** The composition that is meant when none is named: the only one, or the one that is picked. */
  const choose = async () => {
    const all = (await describe(undefined, o, say)).map((c) => c.id);
    if (all.length < 2) {
      if (!all.length) throw new Error('This project has no compositions');
      return all[0];
    }
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error(`Which composition? There are: ${all.join(', ')}`);
    const ask = createInterface({input: process.stdin, output: process.stdout}), pick = (await ask.question(`${all.map((id, i) => `${String(i + 1).padStart(3)}  ${id}`).join('\n')}\nWhich one? `)).trim();
    ask.close();
    const id = all.includes(pick) ? pick : all[Number(pick) - 1];
    if (!id) throw new Error(`There is no composition ${pick}`);
    return id;
  };
  if (what === 'gpu') {
    const {selftest} = await import('../core/selftest.mjs'), dir = path.resolve('out', 'gpu'), id = words[0];
    let film_;
    if (id) {
      const c = await describe(id, o, say), n = Math.min(60, c.durationInFrames), first = Math.floor((c.durationInFrames - n) / 2);
      studio = new Studio({say});
      film_ = async (gpu) => {
        // a few frames first, so that the shaders are there for both
        const run = (a, b) => film(studio, id, path.join(dir, `film-${gpu}.mp4`), {...o, gpu, muted: true, codec: 'h264', overwrite: true, browserHelp: 'never', frameRange: [a, b], piece: 0});
        await run(first, first + Math.min(7, n - 1));
        const t = performance.now(), r = await run(first, first + n - 1);
        for (const w of r.warnings) say(`! ${w}`);
        return {fps: (1000 * n) / (performance.now() - t)};
      };
    }
    await selftest((t) => console.log(t), {dir, film: film_});
  } else if (what === 'compositions') {
    const all = await describe(undefined, o, say);
    if (o.quiet) console.log(all.map((c) => c.id).join(' '));
    else {
      const wide = Math.max(20, ...all.map((c) => c.id.length + 2));
      for (const c of all) console.log(`${c.id.padEnd(wide)}${String(c.fps).padEnd(8)}${`${c.width}x${c.height}`.padEnd(12)}${lengthOf(c)}`);
    }
  } else {
    const id = words[0] ?? (await choose()), out = words[1];
    if (words.length > 2) usage(`What is "${words.slice(2).join(' ')}"?`);
    if (out && given.output) throw new Error(`Two places for the output: ${out} and ${given.output}`);
    studio = new Studio({...(o.concurrency ? {workers: threads(o.concurrency)} : {}), say});
    if (stopped) throw new Error('Stopped');
    const place = out ?? o.output, tty = process.stdout.isTTY && !silent, began = performance.now();
    let told = 0, before = null;
    const progress = (n, all) => {
      const t = performance.now();
      if (!before) {
        before = {n, t};
        if (n && n < all) say(`${n} of ${all} frames are there already`);
      }
      if (silent || n === before.n || (n < all && t - told < (tty ? 200 : 5000)) || (!tty && n === all && !told)) return;
      told = t;
      const fps = (n - before.n) / ((t - before.t) / 1000), line = `${n}/${all} frames  ${fps.toFixed(1)}/s  ${clock((all - n) / fps)} left`;
      if (tty) process.stdout.write(`\r${line.padEnd(56)}${n === all ? '\n' : ''}`);
      else console.log(line);
    }, report = (r, text) => {
      for (const w of r.warnings) say(`! ${w}`);
      if (silent) return;
      const all = r.frames?.length ?? r.frames ?? 1;
      if (r.helped) console.log(`Drawn by Remotion: ${r.helped.frames === all ? 'everything' : `${r.helped.frames} of ${all} frames`}`);
      if (r.by?.length) {
        console.log(`3D scenes: drawn by ${r.by.join(' and ')}`);
        if (!verdict() && o.gpu === undefined && !r.by.some((n) => n !== PROCESSOR) && wanting() && process.platform !== 'linux') console.log('(remotion-cpu-renderer gpu  finds out whether the graphics card of this computer would be faster)');
      }
      console.log(`${text}; made in ${clock((performance.now() - began) / 1000)}`);
    };
    if (what === 'still') {
      const r = await still(studio, id, place, {...o, frame: o.frame ?? 0});
      report(r, `${near(r.file)}: frame ${r.frame}, ${r.width}x${r.height}`);
    } else {
      const {range, frames} = framesFrom(o.frames ?? null);
      if (o.sequence || frames || typeof range === 'number') {
        if (frames && o.everyNthFrame > 1) throw new Error('--every-nth-frame does not go with single frames');
        const r = await sequence(studio, id, place, {...o, frames, frameRange: range, progress});
        report(r, `${near(r.dir)}: ${r.names.length === 1 ? r.names[0] : `${r.names[0]} to ${r.names[r.names.length - 1]}, ${r.names.length} pictures`}, ${r.width}x${r.height}`);
      } else {
        const r = await film(studio, id, place, {...o, frames: undefined, frameRange: range, progress});
        if (r.separate && !silent) console.log(near(r.separate));
        report(r, `${near(r.file)}: ${r.w ? `${r.w}x${r.h}, ${r.frames} frames, ` : ''}${r.length.toFixed(2)} s, ${r.mb} MB${r.w ? `, sound: ${r.audioCodec && r.sound?.length ? `${r.audioCodec} (${[...new Set(r.sound.map((f) => path.basename(f)))].slice(0, 4).join(', ')}${new Set(r.sound).size > 4 ? ', ...' : ''})` : r.audioCodec || 'none'}` : ''}`);
      }
    }
  }
} catch (e) {
  failed = 1;
  console.error(String(e.message).split('\n').slice(0, 6).join('\n'));
}
await studio?.close();
process.exit(failed);
