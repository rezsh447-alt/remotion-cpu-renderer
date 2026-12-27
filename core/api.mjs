/** The functions of @remotion/bundler and @remotion/renderer with this renderer behind them: a script that renders with Remotion only
 *  changes where it imports them from. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {CACHE, entryFile, HOME} from './bundle.mjs';
import {describe, film, framesOf, sequence, still} from './film.mjs';
import {ending, TYPES} from './output.mjs';
import {Studio} from './render.mjs';

const CANCELLED = 'got cancelled', overrides = new Map();
export const isUserCancelledRender = (e) => String(e?.message).includes(CANCELLED);
export function makeCancelSignal() {
  const all = [];
  let done = false;
  return {cancelSignal: (f) => (done ? f() : void all.push(f)), cancel: () => {
    if (done) return;
    done = true;
    all.forEach((f) => f());
  }};
}
/** `concurrency` as a number of threads; undefined: as many as fit this computer. */
export function threads(v) {
  if (v === undefined || v === null) return undefined;
  const most = os.availableParallelism(), n = Math.floor(/%$/.test(v) ? (parseFloat(v) / 100) * most : Number(v));
  if (!(n >= 1 && n <= most)) throw new Error(`"concurrency" goes from 1 to ${most} here (or from 1% to 100%), not ${v}`);
  return n;
}

/** One job after the other, in one studio that closes when nobody needs it any more. */
let studio = null, line = Promise.resolve(), waiting = 0, timer;
const LOUD = ['verbose', 'info', 'warn'];
function job(name, {cancelSignal, concurrency, logLevel = 'info', chromiumOptions, onBrowserLog, ...o}, work) {
  let cancelled = false, running = false;
  const why = `${name}() ${CANCELLED}`;
  cancelSignal?.(() => {
    cancelled = true;
    if (running) studio.stop(why);
  });
  clearTimeout(timer);
  waiting++;
  const out = line.then(async () => {
    if (cancelled) throw new Error(why);
    const say = (t) => LOUD.includes(logLevel) && console.warn(t), most = threads(concurrency);
    studio ??= new Studio({say});
    studio.say = say;
    studio.usual ??= studio.most;
    studio.most = most ?? studio.usual;
    running = true;
    try {
      const r = await work({...o, ...chromiumOptions, logLevel, cancelSignal: cancelSignal && ((f) => cancelSignal(f))});
      for (const w of r?.warnings || []) say(`${name}(): ${w}`);
      return r;
    } catch (e) {
      throw cancelled ? new Error(why) : e;
    } finally {
      running = false;
    }
  });
  line = out.catch(() => {}).then(() => {
    if (!--waiting) timer = setTimeout(() => {
      const old = studio;
      studio = null;
      line = line.then(() => old?.close());
    }, 500);
  });
  return out;
}

/** Notes where the project is. Nothing is packed here yet: that takes a moment only and happens when a composition is asked for. The
 *  result goes where Remotion's functions want a `serveUrl`. */
export async function bundle(first, onProgress, more) {
  const o = typeof first === 'string' ? {entryPoint: first, onProgress, ...more} : first, about = {entry: entryFile(o.entryPoint), publicDir: path.resolve(HOME, o.publicDir ?? 'public')};
  const dir = path.resolve(o.outDir ?? path.join(CACHE, 'bundles', crypto.createHash('sha256').update(JSON.stringify(about)).digest('hex').slice(0, 16)));
  fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(path.join(dir, 'bundle.json'), JSON.stringify(about));
  if (o.webpackOverride) overrides.set(dir, o.webpackOverride);
  else overrides.delete(dir);
  o.onProgress?.(100);
  return dir;
}
/** The options in this renderer's own words. */
function read({serveUrl, webpackBundle, inputProps, composition, width, height, fps, durationInFrames, ...o}) {
  const at = String(serveUrl ?? webpackBundle ?? ''), file = path.join(at, 'bundle.json');
  if (!at) throw new Error('"serveUrl" is missing: the result of bundle()');
  if (/^https?:/.test(at) || (fs.existsSync(path.join(at, 'index.html')) && !fs.existsSync(file))) throw new Error(`${at} was made by Remotion's own bundle(). This renderer reads the project itself: use its bundle(), or name the entry file`);
  const from = fs.existsSync(file) ? {...JSON.parse(fs.readFileSync(file, 'utf8')), webpackOverride: overrides.get(path.resolve(at))} : {entry: at};
  return {...from, ...o, inputProps: inputProps ?? {}, ...(composition ? {resolved: composition} : {})};
}
const given = (f, more) => (typeof f === 'string' || f === undefined ? {serveUrl: f, ...more} : f);

export const getCompositions = (first, more) => {
  const o = given(first, more);
  return job('getCompositions', o, (q) => describe(undefined, read(q), studio.say));
};
export const selectComposition = ({id, ...o}) => job('selectComposition', o, (q) => describe(id, read(q), studio.say));

export async function renderMedia({outputLocation, onProgress, onStart, onDownload, onArtifact, composition, ...o}) {
  let begun = false;
  const start = performance.now(), dir = outputLocation ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'film-')), state = {renderedFrames: 0, encodedFrames: 0, encodedDoneIn: null, renderedDoneIn: null, renderEstimatedTime: 0, progress: 0, stitchStage: 'encoding'};
  try {
    const r = await job('renderMedia', {...o, composition}, (q) => film(studio, composition.id, dir ? path.join(dir, 'film') : outputLocation, {...read(q), progress: (n, all) => {
      if (!begun) onStart?.({frameCount: all, resolvedConcurrency: studio.most, parallelEncoding: true});
      begun = true;
      const ms = performance.now() - start;
      Object.assign(state, {renderedFrames: n, encodedFrames: n, renderEstimatedTime: n ? Math.round((ms / n) * (all - n)) : 0, progress: Math.round((n / all) * 98) / 100}, n === all ? {renderedDoneIn: Math.round(ms), encodedDoneIn: Math.round(ms), stitchStage: 'muxing'} : null);
      onProgress?.({...state});
    }}));
    onProgress?.({...state, progress: 1});
    return {buffer: dir ? fs.readFileSync(r.file) : null, slowestFrames: r.slowest || [], contentType: TYPES[ending(r.file)]};
  } finally {
    if (dir) fs.rmSync(dir, {recursive: true, force: true});
  }
}
export async function renderStill({output, composition, onArtifact, ...o}) {
  const r = await job('renderStill', {...o, composition}, (q) => still(studio, composition.id, output || null, read(q)));
  return {buffer: output ? null : r.buffer, contentType: TYPES[r.format]};
}
/** Pictures in a folder, or handed over one by one. What Remotion's `assetsInfo` holds (the sounds) is not given: renderMedia() makes films with sound. */
export async function renderFrames({outputDir, onStart, onFrameUpdate, onFrameBuffer, onDownload, onArtifact, composition, ...o}) {
  const r = await job('renderFrames', {...o, composition}, (q) => {
    let last = performance.now(), n = 0;
    const all = o.frames ?? framesOf(o.frameRange, composition.durationInFrames, o.everyNthFrame);
    onStart?.({frameCount: all.length, resolvedConcurrency: studio.most, parallelEncoding: false});
    return sequence(studio, composition.id, outputDir || null, {...read(q), each: async (bytes, frame) => {
      await onFrameBuffer?.(bytes, frame);
      const now = performance.now();
      onFrameUpdate?.(++n, frame, now - last);
      last = now;
    }});
  });
  return {frameCount: r.frames.length};
}
/** There is no browser to download. */
export const ensureBrowser = async () => ({type: 'no-browser'}), openBrowser = async () => ({close: async () => {}});
