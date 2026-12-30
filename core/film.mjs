/** Whole films in every kind of file: made in pieces, so that a stop costs only the piece it interrupts, then joined with their
 *  sound and checked. Also single pictures and rows of them. */
import {spawnSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as browser from './browser.mjs';
import {way} from './card.mjs';
import {CACHE, composition, compositions, HOME, ROOT} from './bundle.mjs';
import {encode, SINK} from './image.mjs';
import {CODECS, codecOf, ending, endingOf, join, pictures, soundOf} from './output.mjs';
import {discard} from './render.mjs';
import {mix, pieces} from './sound.mjs';

const run = (cmd, args) => {
  const r = spawnSync(cmd, args, {encoding: 'utf8', windowsHide: true, maxBuffer: 2 ** 28});
  if (r.status !== 0) throw new Error(`${cmd}: ${String(r.stderr || r.error).slice(-600)}`);
  return r.stdout;
};
const files = (dir, ok) => fs.readdirSync(dir, {withFileTypes: true, recursive: true}).filter((e) => e.isFile() && ok.test(e.name)).map((e) => path.join(e.parentPath, e.name)).sort();
/** Changes with everything a finished piece depends on: the film's code, this renderer, and the files it may load. */
function fingerprint(program, choices, publicDir) {
  const h = crypto.createHash('sha256').update(program.hash).update(JSON.stringify(choices));
  for (const f of [...files(path.join(ROOT, 'core'), /\.mjs$/), ...files(path.join(ROOT, 'native'), /\.rs$/)]) h.update(fs.readFileSync(f));
  if (fs.existsSync(publicDir)) for (const f of files(publicDir, /./)) h.update(`${f}${fs.statSync(f).size}${fs.statSync(f).mtimeMs}`);
  return h.digest('hex').slice(0, 12);
}
/** True when process `id` runs, and did so at `time`: Windows gives the number of an ended process to the next one. */
function runs(id, time) {
  try {
    if (!(id > 0) || id === process.pid || !process.kill(id, 0)) return false;
  } catch {
    return false;
  }
  if (process.platform !== 'win32') return true;
  const r = spawnSync('powershell', ['-NoProfile', '-Command', `([DateTimeOffset](Get-Process -Id ${id}).StartTime).ToUnixTimeMilliseconds()`], {encoding: 'utf8', windowsHide: true});
  return !(Number(r.stdout) > time + 2000);
}
const held = new Set();
/** Takes the folder of a film for this job. Another one that makes the same film is waited for: they would write the same pieces. */
async function lock(dir, studio) {
  const file = `${dir}.lock`;
  fs.mkdirSync(path.dirname(dir), {recursive: true});
  for (let told = false; ; await new Promise((r) => setTimeout(r, 500))) {
    if (studio.stopped) throw studio.stopped;
    if (!held.has(file)) {
      try {
        fs.writeFileSync(file, String(process.pid), {flag: 'wx'});
        held.add(file);
        return () => {
          fs.rmSync(file, {force: true});
          held.delete(file);
        };
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
      }
      try {
        if (!runs(Number(fs.readFileSync(file, 'utf8')), fs.statSync(file).mtimeMs)) fs.rmSync(file, {force: true});
      } catch {
        // it has just been given back
      }
    }
    if (!told && fs.existsSync(file)) told = !studio.say(`The same film is being rendered already (process ${fs.readFileSync(file, 'utf8')}): waiting for it`);
  }
}
/** Old programs, and pieces of renders that nobody took up again for three days, only take room on the disk. */
function tidy(days = 3) {
  for (const [n, long] of [['programs', days], ['pieces', days], ['media', days], ['shaders', 60]]) {
    const d = path.join(CACHE, n);
    if (fs.existsSync(d)) for (const f of fs.readdirSync(d).map((n) => path.join(d, n))) try {
      if (Date.now() - fs.statSync(f).mtimeMs > long * 864e5) fs.rmSync(f, {recursive: true, force: true});
    } catch {
      // in use, or another process has been faster
    }
  }
}
/** Every frame there, evenly spaced, the joints of the pieces included. */
function check(file, e, frames, fps) {
  const at = run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', `packet=${e === 'hevc' ? 'size' : 'pts_time'}`, '-of', 'csv=p=0', file]).split(/\r?\n/).filter(Boolean).map(parseFloat);
  if (at.length !== frames) throw new Error(`${file} has ${at.length} frames instead of ${frames}`);
  if (e === 'hevc') return; // such a file has no times
  at.sort((a, b) => a - b);
  const near = e === 'gif' ? 0.0101 : 0.002, wrong = at.findIndex((t, i) => Math.abs(t - at[0] - i / fps) > near);
  if (wrong >= 0) throw new Error(`${file}: frame ${wrong} is shown at ${at[wrong]} s instead of ${(at[0] + wrong / fps).toFixed(3)} s`);
}

/** The frames that are meant by a number, [first, last], [first, null] (to the end) or a list of such pairs. */
export function framesOf(range, all, step = 1) {
  if (!(Number.isInteger(step) && step > 0)) throw new Error(`"everyNthFrame" is a whole number from 1 on, not ${step}`);
  const pairs = range === undefined || range === null ? [[0, all - 1]] : typeof range === 'number' ? [[range, range]] : Array.isArray(range[0]) ? range : [range];
  return pairs.flatMap(([a, b]) => {
    b ??= all - 1;
    if (!(Number.isInteger(a) && Number.isInteger(b) && a >= 0 && a <= b && b < all)) throw new Error(`There are no frames ${a}-${b}: the film has 0 to ${all - 1}`);
    return Array.from({length: Math.floor((b - a) / step) + 1}, (_, i) => a + i * step);
  });
}
/** The composition with another size, speed or length, where that is asked for. */
const resized = (p, o) => {
  const size = {width: o.width ?? p.width, height: o.height ?? p.height, fps: o.fps ?? p.fps, durationInFrames: o.durationInFrames ?? p.durationInFrames};
  for (const [k, v] of Object.entries(size)) if (!(v > 0) || (k !== 'fps' && !Number.isInteger(v))) throw new Error(`${p.id}: "${k}" cannot be ${v}`);
  return {...p, ...size, frames: size.durationInFrames};
};
const source = (o) => {
  Object.assign(process.env, o.envVariables);
  return {entry: o.entry, props: o.inputProps ?? o.props, publicDir: o.publicDir, webpackOverride: o.webpackOverride, resolved: o.resolved};
};
const program = async (id, o) => ({...resized(await composition(id, source(o)), o), env: o.envVariables, timeout: o.timeoutInMilliseconds, gpu: way(o.gpu), browser: o.browserExecutable});
/** Where a file goes that was not given a place: out/<name of the composition>.<ending>. */
const place = (p, e) => path.join(HOME, 'out', `${p.defaultOutName || p.id}${e ? `.${e}` : ''}`);
const fresh = (file, o) => {
  if (o.overwrite === false && fs.existsSync(file)) throw new Error(`${file} exists already`);
  return file;
};

/** An error of the film's own code, or something that only a browser can do. */
const film_ = (e) => e.film || !e.again;
/** Whether Remotion may draw what this renderer cannot; `o.browserHelp` is auto (when it can), always or never. */
async function helpOf(o, say) {
  if ((o.browserHelp ?? 'auto') === 'never') return false;
  const no = await browser.helpless(o);
  if (no) say(`Remotion could draw what is missing, but: ${no}`);
  return !no;
}
/** All compositions of a project, or the one with this `id`, as Remotion describes them. */
export async function describe(id, o = {}, say = (t) => console.error(t)) {
  if (o.browserHelp !== 'always') {
    try {
      if (id === undefined) return await compositions(source(o));
      const {file, url, hash, frames, ...one} = await composition(id, source(o));
      return one;
    } catch (e) {
      if (!(await helpOf(o, say))) throw e;
      say(`Remotion looks for the compositions: ${reason(e)}`);
    }
  }
  return id === undefined ? browser.list(o) : browser.describe(id, o);
}
const reason = (e) => String(e.message).split('\n').slice(0, 2).map((l) => l.trim()).join(' ').slice(0, 300);

/** What kind of file a film becomes, and how: everything that follows from the composition and the options. */
function plan(p, out, o) {
  const scale = o.scale ?? 1, codec = codecOf({codec: o.codec, out, composition: p.defaultCodec, config: o.usualCodec}), kind = CODECS[codec], sound = o.muted ? null : soundOf(codec, o, ending(out));
  o = {...o, imageFormat: o.imageFormat ?? p.defaultVideoImageFormat, pixelFormat: o.pixelFormat ?? p.defaultPixelFormat, proResProfile: o.proResProfile ?? (codec === 'prores' ? p.defaultProResProfile : null), sampleRate: o.sampleRate ?? p.defaultSampleRate};
  out = path.resolve(out ? (ending(out) ? out : `${out}.${endingOf(codec, sound)}`) : place(p, endingOf(codec, sound)));
  const e = ending(out), picture = !!kind.pix, apart = o.separateAudioTo ? path.resolve(o.separateAudioTo) : null, goes = kind.files[e];
  if (!goes) throw new Error(`A ${codec} film cannot be a .${e} file: its name has to end in ${Object.keys(kind.files).map((q) => `.${q}`).join(' or ')}`);
  if (sound && !apart && !goes.includes(sound)) throw new Error(`A .${e} file with the codec ${codec} cannot hold ${sound} sound, only ${goes.join(' or ')}`);
  if (!picture && o.muted) throw new Error(`A ${codec} file without sound would be empty`);
  if (o.sound && !fs.existsSync(o.sound)) throw new Error(`There is no sound at ${o.sound}`);
  fresh(out, o);
  if (apart) fresh(apart, o);
  if (kind.even) {
    // these encoders take no odd sizes
    const even = (v) => {
      while (Math.round(v * scale) % 2) v--;
      return v;
    };
    p = resized(p, {width: even(p.width), height: even(p.height)});
  }
  const every = o.everyNthFrame ?? 1, frames = framesOf(o.frameRange, p.frames, every), fps = p.fps / every;
  return {p, o, out, e, apart, codec, sound, picture, scale, every, frames, fps, dur: frames.length / fps, format: picture ? pictures(codec, o) : null};
}
/** Joins the parts of a film and its sound into its file, and gives it its name when it is whole. `parts`: [{file, frames}] or null. */
function finish({o, out, e, apart, codec, sound, fps, format, frames}, parts, wav, dir) {
  let list = null;
  if (parts) {
    list = path.join(dir, 'list.txt');
    fs.writeFileSync(list, `ffconcat version 1.0\n${parts.map((q) => `file '${path.basename(q.file)}'\nduration ${(q.frames / fps).toFixed(9)}\n`).join('')}`);
  }
  fs.mkdirSync(path.dirname(out), {recursive: true});
  const calls = [[out, join({codec, sound, list, wav: apart ? null : wav, file: `${out}.part`, e, o, fps, clear: format?.clear, temp: path.join(dir, 'palette.png')})]], own = (args) => (o.ffmpegOverride ? o.ffmpegOverride({type: 'stitcher', args}) : args);
  if (apart && wav) {
    fs.mkdirSync(path.dirname(apart), {recursive: true});
    calls.push([apart, join({codec: 'wav', sound, list: null, wav, file: `${apart}.part`, e: ending(apart), o})]);
  }
  try {
    for (const [, all] of calls) for (const args of all) run('ffmpeg', own(args));
    if (parts) check(`${out}.part`, e, frames.length, fps);
  } catch (why) {
    for (const [file] of calls) fs.rmSync(`${file}.part`, {force: true});
    throw why;
  }
  for (const [file] of calls) fs.renameSync(`${file}.part`, file);
  return calls[1]?.[0];
}
/** The sound file `o.sound` as the track of the film. */
const track = ({p, o, frames, dur}, dir) => {
  const wav = path.join(dir, 'sound.wav');
  run('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-ss', (frames[0] / p.fps).toFixed(6), '-i', path.resolve(o.sound), '-map', '0:a:0', '-af', `apad,atrim=end=${dur.toFixed(6)}`, '-c:a', 'pcm_f32le', '-f', 'wav', wav]);
  return wav;
};

/** Renders composition `id` to `out`, whose ending chooses the kind of film. The options have the names and meanings of Remotion's
 *  renderMedia(); in addition: `entry` (the file with registerRoot()), `publicDir`, `sound` (a file that is heard instead of the
 *  film's own sound), `piece` (frames per piece), `browserHelp` and `progress(done, all)`. Finished pieces of an interrupted render are
 *  used again. What this renderer cannot draw is drawn by the project's own Remotion: single frames, or the whole film. */
export async function film(studio, id, out, {piece, progress, ...o} = {}) {
  const start = performance.now(), say = studio.say;
  o.publicDir ??= path.join(HOME, 'public');
  const done = (q, r) => ({file: q.out, codec: q.codec, separate: q.apart && fs.existsSync(q.apart) ? q.apart : null, frames: q.frames.length, length: q.dur, rate: q.fps, seconds: +((performance.now() - start) / 1000).toFixed(1), mb: +(fs.statSync(q.out).size / 2 ** 20).toFixed(1), warnings: [], ...r});
  /** Remotion makes the whole film. */
  const whole = async (why) => {
    if (why && !(film_(why) && (await helpOf(o, say)))) throw why;
    if (why) say(`Remotion draws this film, which takes longer: ${reason(why)}`);
    const q = plan(resized(await browser.describe(id, o), o), out, o), dir = path.join(CACHE, 'pieces', `${id}-whole-${process.pid}`), file = path.join(dir, `film.${q.e}`);
    fs.mkdirSync(dir, {recursive: true});
    try {
      await browser.media(id, file, {...q.o, codec: q.codec, audioCodec: q.sound, muted: o.muted || !!o.sound, colorSpace: o.colorSpace ?? 'bt709', imageFormat: q.o.imageFormat ?? (q.format?.clear ? 'png' : null), separateAudioTo: q.apart, progress: (n) => progress?.(n, q.frames.length)});
      if (o.sound) finish(q, q.picture ? [{file, frames: q.frames.length}] : null, track(q, dir), dir);
      else {
        fs.mkdirSync(path.dirname(q.out), {recursive: true});
        fs.copyFileSync(file, `${q.out}.part`);
        fs.renameSync(`${q.out}.part`, q.out);
      }
    } finally {
      fs.rmSync(dir, {recursive: true, force: true, maxRetries: 10, retryDelay: 200});
    }
    return done(q, {w: Math.round(q.p.width * q.scale), h: Math.round(q.p.height * q.scale), helped: {frames: q.frames.length, why: why ? [reason(why)] : []}, audioCodec: q.sound, sound: o.sound ? [path.resolve(o.sound)] : null});
  };
  if (o.browserHelp === 'always') return whole();
  let made;
  try {
    made = await program(id, o);
  } catch (e) {
    return whole(e);
  }
  const q = plan(made, out, o), {p, codec, sound, picture, scale, every, frames, fps, format} = q;
  let instead = null, open = null;
  try {
    tidy();
    // a look at some frames first: what they need, and whether something is missing in most of them
    const some = [...new Set(Array.from({length: Math.min(24, frames.length)}, (_, i, a) => frames[Math.round((i * (frames.length - 1)) / Math.max(1, Math.min(24, frames.length) - 1))]))], seen = await studio.scout(p, some, {scale, blind: !picture});
    const bad = seen.find((r) => r.error || r.needs.length), poor = seen.filter((r) => r.warnings?.length);
    if (bad) instead = bad.error || Object.assign(new Error(`${bad.needs[0]} does not run here`), {film: true, soft: true});
    else if (poor.length > seen.length / 2) instead = Object.assign(new Error(poor[0].warnings.join('; ')), {film: true, soft: true});
    // something that merely stays undone is no reason to end when there is no help
    const help = instead ? await helpOf(o, say) : null;
    if (instead?.soft && !help) instead = null;
    if (!instead) {
      piece ??= format && format.lanes > 1 ? Math.min(480, Math.max(48, Math.ceil(frames.length / format.lanes))) : 480;
      if (format && o.ffmpegOverride) {
        const plain = format.args;
        format.args = (...a) => o.ffmpegOverride({type: 'pre-stitcher', args: plain(...a)});
      }
      const {file: _, url, hash, env, ...what} = p, choices = {frames, every, what, given: o.inputProps ?? o.props, env, scale, piece, format: format?.args({w: 0, h: 0}, fps, ''), clear: format?.clear}, dir = path.join(CACHE, 'pieces', `${id}-${fingerprint(p, choices, o.publicDir)}`);
      open = await lock(dir, studio);
      fs.mkdirSync(dir, {recursive: true});
      for (const f of fs.readdirSync(dir)) if (/\.(part|log)$/.test(f)) await discard(path.join(dir, f.replace(/\.\w+$/, '')));
      const cut = {frames, fps, scale, format, cut: piece, dither: codec === 'gif' ? 0 : 1, background: format?.clear ? null : undefined, strict: help !== false && (o.browserHelp ?? 'auto') !== 'never' && !(await browser.helpless(o))}, name = (a, b) => path.join(dir, `${String(a).padStart(6, '0')}-${String(b).padStart(6, '0')}.${format.piece}`);
      let r, helped = null;
      if (picture) {
        r = await studio.video(p, name, {...cut, progress});
        if (r.odd.length && cut.strict) {
          // the frames in which something is missing come from Remotion, and the pieces that they are in are made again
          const given = path.join(dir, 'given'), at = (f) => path.join(given, `${f}.png`), {odd, warnings} = r;
          say(`Remotion draws ${odd.length} of the ${frames.length} frames, which takes longer: ${warnings.join('; ')}`);
          fs.mkdirSync(given, {recursive: true});
          let n = 0;
          await browser.frames(id, odd.filter((f) => !fs.existsSync(at(f))), {...o, width: p.width, height: p.height, scale, each: (bytes, f) => {
            fs.writeFileSync(`${at(f)}.part`, bytes);
            fs.renameSync(`${at(f)}.part`, at(f));
            if (++n % 24 === 0) say(`${n} of ${odd.length} drawn by Remotion`);
          }});
          const strange = new Set(odd);
          for (let a = 0; a < frames.length; a += piece) {
            const b = Math.min(frames.length, a + piece);
            if (frames.slice(a, b).some((f) => strange.has(f))) for (const f of [name(a, b - 1), `${name(a, b - 1)}.json`]) fs.rmSync(f, {force: true});
          }
          r = await studio.video(p, name, {...cut, pictures: new Map(odd.map((f) => [f, at(f)]))});
          helped = {frames: odd.length, why: warnings};
        }
      } else r = {warnings: [], sounds: sound && !o.sound ? (await studio.scout(p, frames, {blind: true, progress})).map((m, i) => {
        if (m.error || (m.needs.length && cut.strict)) throw m.error || Object.assign(new Error(`Frame ${frames[i]}: ${m.needs[0]}`), {film: true});
        return m.sounds;
      }) : []};
      let wav = null, heard = null;
      if (sound && o.sound) [wav, heard] = [track(q, dir), [path.resolve(o.sound)]];
      else if (sound) {
        // a sound file, or a film that has to have a track, is silent rather than without sound
        heard = await mix(pieces(r.sounds, fps), {frames: frames.length, fps, publicDir: o.publicDir, dir, file: path.join(dir, 'sound.wav'), always: !picture || o.enforceAudioTrack});
        if (heard) wav = path.join(dir, 'sound.wav');
      }
      finish(q, picture ? r.files.map((file, i) => ({file, frames: Math.min(piece, frames.length - i * piece)})) : null, wav, dir);
      fs.rmSync(dir, {recursive: true, force: true, maxRetries: 10, retryDelay: 200});
      const {sounds, files: parts, odd, ...more} = r;
      return done(q, {...more, audioCodec: wav ? sound : null, sound: heard, helped});
    }
  } catch (e) {
    if (!e.film) throw e;
    instead = e;
  } finally {
    open?.();
  }
  return whole(instead);
}

const FORMATS = {png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp', pdf: 'pdf'};
const pictureOptions = (format, {scale = 1, jpegQuality = 80}) => {
  if (!SINK[format]) throw new Error(`There is no image format "${format}". There are: ${Object.keys(SINK).join(', ')}`);
  if (!(jpegQuality >= 0 && jpegQuality <= 100)) throw new Error(`"jpegQuality" goes from 0 to 100, not ${jpegQuality}`);
  return {scale, sink: SINK[format], quality: jpegQuality, background: format === 'jpeg' ? undefined : null};
};
/** One frame as PNG, JPEG, WebP or PDF. The options are those of Remotion's renderStill(). With `out` null the bytes come back in `buffer`. */
export async function still(studio, id, out, {frame = 0, imageFormat, ...o} = {}) {
  o.publicDir ??= path.join(HOME, 'public');
  const own = FORMATS[ending(out)], format = own || imageFormat || 'png';
  if (own && imageFormat && own !== imageFormat) throw new Error(`${out} is no ${imageFormat} file`);
  const number = (p) => {
    const at = frame < 0 ? p.frames + frame : frame;
    if (!(Number.isInteger(at) && at >= 0 && at < p.frames)) throw new Error(`There is no frame ${frame}: the composition has 0 to ${p.frames - 1}`);
    return at;
  };
  let p, at, r, buffer, why = o.browserHelp === 'always' ? {message: ''} : null, helped = null;
  // a browser puts letters and shapes into a PDF, this renderer only a picture
  if (!why && format === 'pdf' && o.browserHelp !== 'never' && !(await browser.helpless(o))) why = Object.assign(new Error('a PDF keeps its letters and shapes that way'), {film: true, soft: true});
  if (!why) {
    try {
      p = await program(id, o);
      at = number(p);
      [r] = await studio.stills(p, [at], pictureOptions(format, o));
      if (r.needs.length || r.warnings.length) why = Object.assign(new Error([...r.needs.map((t) => `${t} does not run`), ...r.warnings].join('; ')), {film: true, soft: true});
    } catch (e) {
      why = e;
    }
  }
  if (why && (o.browserHelp === 'always' || (film_(why) && (await helpOf(o, studio.say))))) {
    if (why.message) studio.say(`Remotion draws this picture: ${reason(why)}`);
    p = resized(await browser.describe(id, o), o);
    at = number(p);
    buffer = await browser.still(id, {...o, frame: at, format, scale: o.scale ?? 1});
    helped = {frames: 1, why: [reason(why)]};
    r = {width: Math.round(p.width * (o.scale ?? 1)), height: Math.round(p.height * (o.scale ?? 1)), warnings: [], needs: []};
  } else if (why && !why.soft) throw why;
  buffer ??= await encode(format, r, {quality: o.jpegQuality, scale: o.scale});
  if (format === 'pdf' && !helped) r.warnings.push('a PDF that is made here holds a picture, not letters and shapes');
  const file = out === null ? null : fresh(path.resolve(out || place(p, format)), o);
  if (file) {
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, buffer);
  }
  return {file, buffer, format, frame: at, width: r.width, height: r.height, helped, by: r.by ? [r.by] : [], warnings: [...r.needs.map((t) => `${t} does not run`), ...r.warnings].map((t) => `${t} (frame ${at})`)};
}
/** Frames as numbered pictures in the folder `out`. `frames` is a list, or `frameRange` and `everyNthFrame` as in film(). The names follow
 *  `imageSequencePattern`, usually element-[frame].[ext], with the number as long as that of the last frame. With `out` null they only
 *  go to `each(bytes, frame)`. */
export async function sequence(studio, id, out, {imageFormat, imageSequencePattern, progress, each, ...o} = {}) {
  o.publicDir ??= path.join(HOME, 'public');
  const said = new Map(), by = new Set(), names = [], jobs = new Set(), sounds = [], odd = [], scale = o.scale ?? 1;
  let p, why = o.browserHelp === 'always' ? {message: ''} : null, help = null, helped = null;
  try {
    p = why ? resized(await browser.describe(id, o), o) : await program(id, o);
  } catch (e) {
    if (why || !(help = await helpOf(o, studio.say))) throw e;
    why = e;
    p = resized(await browser.describe(id, o), o);
  }
  const format = imageFormat || p.defaultVideoImageFormat || 'jpeg', frames = o.frames ? o.frames.flatMap((f) => framesOf(f, p.frames)) : framesOf(o.frameRange, p.frames, o.everyNthFrame), wide = String(Math.max(...frames)).length, dir = out === null ? null : path.resolve(out || place(p, ''));
  if (dir && ending(dir)) throw new Error(`Pictures in a row go into a folder, and ${out} looks like a file`);
  if (dir) fs.mkdirSync(dir, {recursive: true});
  if (progress) progress(0, frames.length);
  const keep = async (buffer, frame) => {
    const name = (imageSequencePattern || 'element-[frame].[ext]').replace(/\[frame\]/g, String(frame).padStart(wide, '0')).replace(/\[ext\]/g, format);
    if (dir) fs.writeFileSync(path.join(dir, name), buffer);
    names.push(name);
    if (each) await each(buffer, frame);
    if (progress) progress(names.length, frames.length);
  };
  if (!why) {
    help = (o.browserHelp ?? 'auto') !== 'never' && !(await browser.helpless(o));
    try {
      // files are written while the next frames are drawn, a few at a time
      await studio.stills(p, frames, {...pictureOptions(format, o), each: async (s) => {
        sounds.push(s.sounds);
        if (s.by) by.add(s.by);
        if (help && s.needs.length) throw Object.assign(new Error(`${s.needs[0]} does not run here`), {film: true});
        const lacks = [...s.needs.map((t) => `${t} does not run`), ...s.warnings];
        for (const t of lacks) if (!said.has(t)) said.set(t, s.frame);
        if (help && lacks.length) return void odd.push(s.frame);
        const job = encode(format, s, {quality: o.jpegQuality, scale}).then((buffer) => keep(buffer, s.frame));
        jobs.add(job);
        job.then(() => jobs.delete(job), () => {});
        while (jobs.size > 6) await Promise.race(jobs);
      }});
    } catch (e) {
      if (!e.film || !help) throw e;
      why = e;
    }
    await Promise.all(jobs);
  }
  if (why || odd.length) {
    if (why?.message !== '') studio.say(`Remotion draws ${why ? 'these pictures' : `${odd.length} of the ${frames.length} pictures`}, which takes longer: ${why ? reason(why) : [...said.keys()].join('; ')}`);
    if (why) names.length = 0;
    await browser.frames(id, why ? frames : odd, {...o, width: p.width, height: p.height, scale, format, each: keep});
    helped = {frames: why ? frames.length : odd.length, why: why ? [reason(why)] : [...said.keys()]};
    said.clear();
  }
  return {dir, names: names.sort(), format, frames, sounds, width: Math.round(p.width * scale), height: Math.round(p.height * scale), helped, by: [...by], warnings: [...said].map(([t, f]) => `${t} (frame ${f})`)};
}
