/** The part of the Remotion API that pure pictures use, written for this renderer. Sound draws nothing here, it is
 *  only noted, and joined to the finished picture. The functions of time are Remotion's own, so every movement is the same. */
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import {fileOf, media} from '../media.mjs';
import {clock, PLACE} from '../remote.mjs';

export {Easing, interpolate, interpolateColors, measureSpring, random, spring} from 'remotion-itself';

/** The clock of a place in the film: `frame` as useCurrentFrame() gives it, `start` the film's frame at which it was 0,
 *  `rate` how fast it runs, `first` the film's frame at which this place is first seen. */
const FILM = {abs: 0, frame: 0, start: 0, rate: 1, first: 0, length: undefined, loop: null, still: false};
const Clock = React.createContext(FILM);
const Config = React.createContext({width: 1920, height: 1080, fps: 24, durationInFrames: 1, id: '', props: {}, defaultProps: {}});
const h = React.createElement;

export const Root = ({frame, config, children}) => h(Config.Provider, {value: config}, h(Clock.Provider, {value: {...FILM, abs: frame, frame}}, children));
export const useCurrentFrame = () => React.useContext(Clock).frame;
export const useVideoConfig = () => {
  const c = React.useContext(Config), {length, width, height} = React.useContext(Clock);
  return length === undefined && !width && !height ? c : {...c, durationInFrames: length ?? c.durationInFrames, width: width || c.width, height: height || c.height};
};
const has = (names, start) => (c = '') => c.split(/\s+/).some((q) => names.some((n) => (start ? q.replace(/^.*[:!]/, '').startsWith(n) : q === n || q.endsWith(`:${n}`) || q.endsWith(`!${n}`))));
/** What each of Remotion's own styles gives way to: the class names of Tailwind that say the same thing. */
const FILL = [['top', 0, has(['top-', 'inset-'], true)], ['left', 0, has(['left-', 'inset-'], true)], ['right', 0, has(['right-', 'inset-'], true)], ['bottom', 0, has(['bottom-', 'inset-'], true)],
  ['width', '100%', has(['w-'], true)], ['height', '100%', has(['h-'], true)], ['display', 'flex', has(['block', 'inline-block', 'inline', 'flex', 'inline-flex', 'flow-root', 'grid', 'inline-grid', 'contents', 'list-item', 'hidden'])],
  ['flexDirection', 'column', has(['flex-row', 'flex-col', 'flex-row-reverse', 'flex-col-reverse'])]];
export const AbsoluteFill = ({style, children, ref, ...more}) =>
  h('div', {...more, style: {position: 'absolute', ...Object.fromEntries(FILL.filter(([, , given]) => !given(more.className)).map(([k, v]) => [k, v])), ...style}}, children);

/** What `cropLeft` and its like cut away: parts of the width and height. */
const cropped = ({cropLeft, cropRight, cropTop, cropBottom}, style) => {
  const cut = (a = 0, b = 0) => {
    const v = [a, b].map((q) => Math.min(1, Math.max(0, q)));
    return v[0] + v[1] > 1 ? [0.5, 0.5] : v;
  };
  const [l, r] = cut(cropLeft, cropRight), [t, b] = cut(cropTop, cropBottom), px = (v) => (typeof v === 'number' ? `${v}px` : v);
  if (!l && !r && !t && !b) return style;
  const corners = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map((k) => px(style?.[`border${k}Radius`])), round = px(style?.borderRadius) || (corners.some(Boolean) ? corners.map((q) => q ?? '0px').join(' ') : '');
  return {...style, clipPath: `inset(${[t, r, b, l].map((v) => `${v * 100}%`).join(' ')}${round ? ` round ${round}` : ''})`};
};
/** The frame at which time stands still for what begins at `rel`: it counts on the timeline of the film, from its first frame to its last. */
const held = (frame, rel = 0, rate, length) => {
  const at = frame / rate + rel;
  return at < 0 ? -rel * rate : at > length - 1 ? (length - 1 - rel) * rate : frame;
};
export const Sequence = ({from = 0, trimBefore = 0, playbackRate = 1, loop = false, freeze, durationInFrames, layout, style, className, hidden, width, height, ref, children, ...more}) => {
  const c = React.useContext(Clock), all = React.useContext(Config).durationInFrames, own = durationInFrames === undefined || durationInFrames === Infinity ? all : durationInFrames;
  const whole = loop ? Infinity : (durationInFrames ?? Infinity) / playbackRate, period = loop ? own / playbackRate : 0, f = c.frame - from, near = 1e-9 * Math.max(1, Math.abs(c.frame));
  if (hidden || f < -near || f - whole >= -near) return null;
  const turn = loop ? Math.floor(f / period + 1e-9) : 0, off = from + turn * period - trimBefore / playbackRate, start = c.start + off / c.rate;
  const rel = off / c.rate, rate = c.rate * playbackRate;
  const value = {abs: c.abs, frame: typeof freeze === 'number' ? held(freeze, rel, rate, all) : (c.frame - off) * playbackRate, start, rel, rate, first: Math.max(0, c.first, c.start + (from + turn * period) / c.rate), length: own,
    loop: loop ? {iteration: turn, durationInFrames: own} : c.loop, still: c.still || typeof freeze === 'number', width: width || c.width, height: height || c.height};
  return h(Clock.Provider, {value}, layout === 'none' ? children : h(AbsoluteFill, {ref, style: cropped(more, {flexDirection: undefined, ...(width || height ? {width, height} : null), ...style}), className}, children));
};
export const Track = (p) => h(Sequence, {...p, layout: 'none'});
/** The part of the props that is about time, and the rest. */
const timed = ({from, trimBefore, playbackRate, loop, freeze, durationInFrames, hidden, name, showInTimeline, premountFor, postmountFor, styleWhilePremounted, styleWhilePostmounted, cropLeft, cropRight, cropTop, cropBottom, style, ...own}) =>
  [{from, trimBefore, playbackRate, loop, freeze, durationInFrames, hidden, layout: 'none'}, {...own, style: cropped({cropLeft, cropRight, cropTop, cropBottom}, style)}];
const plays = (what) => function Timed(p) {
  const [time, own] = timed(p);
  return h(Sequence, time, h(what, own));
};
const tags = new Map();
/** Interactive.Div and its like: elements with a time of their own. */
export const Interactive = new Proxy({create: ({Component}) => plays(Component), withSchema: ({Component, wrapInSequence}) => (wrapInSequence ? plays(Component) : Component), makeRemotionComponentIdentity: ({componentName}) => componentName}, {get: (o, k) => {
  if (k in o || typeof k !== 'string') return o[k];
  if (!/^[A-Z][a-zA-Z\d]*$/.test(k)) return undefined;
  return tags.get(k) || tags.set(k, plays(k.toLowerCase())).get(k);
}});
const flat = (c) => React.Children.toArray(c).flatMap((q) => (q && q.type === React.Fragment ? flat(q.props.children) : [q]));
export const Series = ({children}) => {
  let at = 0;
  return flat(children).filter((c) => typeof c !== 'string').map((c, i) => {
    const {offset = 0, durationInFrames, playbackRate = 1} = c.props, from = at + offset;
    at = from + durationInFrames / playbackRate;
    return h(Sequence, {...c.props, key: i, from});
  });
};
Series.Sequence = () => null;
export const Freeze = ({frame, active = true, children}) => {
  const c = React.useContext(Clock), {durationInFrames} = React.useContext(Config);
  if (!Number.isFinite(frame)) throw new Error(`<Freeze> needs a number as its frame, not ${frame}`);
  return (typeof active === 'function' ? active(c.frame) : active) ? h(Clock.Provider, {value: {...c, frame: held(frame, c.rel, c.rate, durationInFrames), still: true}}, children) : children;
};
export const Loop = ({durationInFrames, times = Infinity, playbackRate = 1, children, ...more}) => {
  const c = React.useContext(Clock), period = durationInFrames / playbackRate, turn = Math.max(0, Math.floor(c.frame / period + 1e-9));
  if (turn >= times) return null;
  return h(Clock.Provider, {value: {...c, loop: {iteration: turn, durationInFrames}}}, h(Sequence, {...more, durationInFrames, playbackRate, from: turn * period}, children));
};
Loop.useLoop = () => React.useContext(Clock).loop;

/** What only a browser can do. `needs` lists it, frame by frame: such a film has to be drawn by Remotion itself. `left` lists what is
 *  missing in the picture alone. */
export const needs = [], left = [];
export const browser_ = (what) => {
  needs.push(what);
  throw new Error(`${what} needs a browser`);
};
let view = {width: 1920, height: 1080, scale: 1};
export const view_ = (v) => (v ? (view = v) : view);
/** Stands for something of Remotion that is not known here: it may be imported, but not used. */
export const stub_ = (name) => new Proxy(function () {}, {get: (o, k) => (k in o || typeof k === 'symbol' || k === '$$typeof' || k === 'then' ? o[k] : browser_(`${name}.${k}`)), apply: () => browser_(name), construct: () => browser_(name)});
/** The few inner parts of Remotion that its other packages ask for. */
export const Internals = new Proxy({Log: Object.fromEntries(['error', 'warn', 'info', 'verbose', 'trace'].map((k) => [k, () => {}])), useReportRenderError: () => (e) => cancelRender(e), useVideoEnabled: () => true, useAudioEnabled: () => true, useMediaStartsAt: () => Math.min(0, React.useContext(Clock).rel ?? 0),
  useRemotionContexts: () => [Clock, Config, Trim].map((c) => React.useContext(c)), RemotionContextProvider: ({contexts, children}) => [Clock, Config, Trim].reduce((inside, c, i) => h(c.Provider, {value: contexts[i]}, inside), children), getOffthreadVideoSource: (o) => frameSource_(o)}, {get: (o, k) => (k in o || typeof k === 'symbol' || k === 'then' ? o[k] : browser_(`Internals.${k}`))});
/** The address of a picture of a video, as useOffthreadVideoTexture() asks for it. */
export const frameSource_ = ({src, currentTime, transparent}) => `frame:${Math.max(0, currentTime).toFixed(6)}:${transparent ? 1 : 0}:${src}`;
const none = () => null, cannot = (name) => () => {
  left.push(`<${name}> is not drawn`);
  return null;
};
/** The sounds of the frame that is being evaluated: {id, src, t, rate, pitch, volume}: how many seconds into the file it is,
 *  how fast it runs, and how much higher it sounds. The same `id` in the next frame is the same sound going on. */
export const heard = [];
let publicDir = 'public';
export const public_ = (dir) => void (publicDir = dir), dir_ = () => publicDir;
/** The length in seconds of a video or sound file. */
export const secondsOf = (src, picture) => {
  const file = fileOf(src, publicDir), m = media(file);
  if (!m) throw new Error(`There is no sound or video at ${file}`);
  return picture && m.times ? m.length : m.seconds;
};
/** Width and height of a video. */
export const sizeOf = (src) => {
  const m = media(fileOf(src, publicDir));
  if (!m || !m.w) throw new Error(`There is no video at ${src}`);
  return [m.w, m.h];
};
const Trim = React.createContext(0);
const least = (a, b) => (a === undefined ? b : b === undefined ? a : Math.min(a, b));
/** <Video>, <Audio> and their relatives. `pitched`: whether a changed speed leaves the pitch alone unless told otherwise. */
export const player = (picture, pitched, look = (p) => p) => {
  const Inner = ({onVideoFrame, src, playbackRate = 1, volume = 1, muted, toneFrequency = 1, preservePitch = pitched, transparent, headless, showSound = true, loopVolumeCurveBehavior, ...p}) => {
    const c = React.useContext(Clock), {fps} = React.useContext(Config), base = React.useContext(Trim), rate = playbackRate * c.rate;
    if (onVideoFrame) browser_('onVideoFrame');
    const t = Math.max(0, base + (c.frame - base) * playbackRate) / fps, since = c.frame + (c.start - c.first) * c.rate + (loopVolumeCurveBehavior === 'extend' && c.loop ? c.loop.iteration * c.loop.durationInFrames : 0);
    if (!muted && !c.still) {
      const v = Math.max(0, typeof volume === 'function' ? volume(since) : volume);
      if (!Number.isFinite(v)) throw new Error(`The volume of ${src} is ${v} in frame ${since}`);
      const id = `${src}|${c.start}|${c.length}|${rate}|${picture}`;
      if (v > 0 && !heard.some((q) => q.id === id)) heard.push({id, src: String(src), t, rate, pitch: toneFrequency * (preservePitch ? 1 : rate), volume: v, even: !pitched});
    }
    return picture && !headless ? h('video', {'data-clear': transparent ? 1 : 0, ...look(p), src: String(src), 'data-at': t}) : null;
  };
  return function Media({startFrom, endAt, trimBefore = startFrom, trimAfter = endAt, durationInFrames, from, loop, name, ...p}) {
    const {fps} = React.useContext(Config), {src, playbackRate = 1} = p;
    if (typeof src !== 'string') throw new Error(`A video or sound needs a string as src, not ${JSON.stringify(src)}`);
    if (from) return h(Sequence, {from, layout: 'none'}, h(Media, {...p, trimBefore, trimAfter, durationInFrames, loop}));
    const end = least(trimAfter, durationInFrames === undefined ? undefined : (trimBefore || 0) + durationInFrames);
    if (loop) return h(Loop, {layout: 'none', durationInFrames: ((end ?? secondsOf(src, picture) * fps) - (trimBefore || 0)) / playbackRate}, h(Media, {...p, trimBefore, trimAfter: end}));
    if (trimBefore === undefined && end === undefined) return h(Trim.Provider, {value: 0}, h(Inner, p));
    const a = trimBefore || 0;
    return h(Trim.Provider, {value: a}, h(Sequence, {layout: 'none', from: -a, durationInFrames: end === undefined ? undefined : a + (end - a) / playbackRate}, h(Inner, p)));
  };
};
const fit = /(^|[\s:])object-(contain|cover|fill|none|scale-down)\b/;
/** A video keeps its shape unless its style or class names say otherwise. */
export const whole = ({style, className, objectFit, ...p}) => ({...p, className, style: fit.test(className || '') && !objectFit ? style : {objectFit: objectFit ?? 'contain', ...style}});
export const Html5Audio = player(false, true), Audio = Html5Audio, Artifact = none;
export const OffthreadVideo = player(true, true, whole), Html5Video = OffthreadVideo, Video = OffthreadVideo, AnimatedImage = cannot('AnimatedImage'), IFrame = cannot('IFrame');
export const Img = ({onError, maxRetries, pauseWhenLoading, delayRenderRetries, delayRenderTimeoutInMilliseconds, ...p}) => h('img', p);
export const staticFile = (f) => `public:${f.replace(/^\//, '')}`;
/** Every file of the public folder. */
export const getStaticFiles = () => {
  if (!fs.existsSync(publicDir)) return [];
  return fs.readdirSync(publicDir, {recursive: true, withFileTypes: true}).filter((f) => f.isFile()).map((f) => {
    const file = path.join(f.parentPath, f.name), name = path.relative(publicDir, file).replace(/\\/g, '/'), {size, mtimeMs} = fs.statSync(file);
    return {name, src: staticFile(name), sizeInBytes: size, lastModified: Math.round(mtimeMs)};
  });
};
export const watchStaticFile = () => ({cancel: () => {}}), prefetch = (src) => ({free: () => {}, waitUntilDone: async () => src.replace(/#.*$/, '')});
export const useBufferState = () => ({delayPlayback: () => ({unblock: () => {}})}), useCurrentScale = () => 1, usePixelDensity = () => view.scale, useIsInsideNonPremountFreeze = () => React.useContext(Clock).still;
export class MediaPlaybackError extends Error {}
/** Pictures with effects are drawn by a browser's canvas; without them they are boxes and pictures like any other. */
export const createEffect = (what) => (p) => ({what, p}), createEffectImplementation = createEffect;
const flatly = (name, draw) => plays(({effects, effectsOutputSize, pixelDensity, ...p}) => (effects?.length ? browser_(`<${name} effects>`) : draw(p)));
export const Solid = flatly('Solid', ({width, height, color, style, ...p}) => h('svg', {...p, width, height, style: {width, height, ...style, background: color}}));
export const CanvasImage = flatly('CanvasImage', ({fit: how = 'fill', style, maxRetries, pauseWhenLoading, delayRenderRetries, delayRenderTimeoutInMilliseconds, ...p}) => h('img', {...p, style: {objectFit: how, ...style}}));
/** Loading that a frame has to wait for. */
const open = new Map();
let handles = 0, wake = [], lost = null;
export const delayRender = (label, {timeoutInMilliseconds, retries = 0} = {}) => ((unseen = false), open.set(++handles, {label: label || 'no label', since: clock(), ms: timeoutInMilliseconds, retries}), handles);
export const continueRender = (handle) => {
  if (handle === undefined) throw new Error('continueRender() needs the number that delayRender() gave');
  open.delete(handle);
  wake.splice(0).forEach((f) => f());
};
export const cancelRender = (e) => {
  lost = e instanceof Error ? e : new Error(String(e));
  wake.splice(0).forEach((f) => f());
  throw lost;
};
/** What the threads of the film's own code are doing: each gives a promise, or null (see worker.mjs). */
export const threads_ = new Set();
let unseen = false;
/** Whether a thread has answered and nobody has asked for time to draw it. A 3D scene that has just come to be does not notice that its letters are
 *  there now: it shows them from the next frame on. */
export const unseen_ = () => {
  const was = unseen;
  unseen = false;
  return was;
};
/** Waits for what is loading; true when there was something to wait for. With `changed` it comes back as soon as something else is known
 *  too: the picture may have changed. `ms`: how long a loading may take unless it says so itself. */
export async function loaded(ms = 30000, changed) {
  let waited = open.size > 0;
  // a thread that is at work on something for the picture
  if (!waited && !lost) for (const busy of threads_) {
    const work = busy();
    if (work) {
      await work;
      waited = unseen = true;
    }
  }
  while (open.size && !lost) {
    let timer;
    const end = ({since, ms: own, retries}) => since + (own ?? ms) * (1 + retries), next = Math.min(...[...open.values()].map(end));
    await Promise.race([new Promise((r) => wake.push(r)), new Promise((r) => (timer = setTimeout(r, Math.max(1, next - clock())))), ...(changed ? [changed()] : [])]);
    clearTimeout(timer);
    const late = [...open.values()].filter((q) => clock() >= end(q));
    if (late.length) throw new Error(`delayRender() was called ("${late.map((q) => q.label).join('", "')}") and not continued within ${(late[0].ms ?? ms) / 1000} seconds`);
    if (changed) break;
  }
  if (lost) throw lost;
  return waited;
}
export const useDelayRender = () => ({delayRender, continueRender, cancelRender});
/** fetch() that also knows the files of the project. */
export const fetch_ = async (input, init) => {
  const url = String(input?.url ?? input);
  const near = url.startsWith(PLACE) ? url.slice(PLACE.length - 1) : url;
  if (/^(https?|data|blob):/i.test(near)) return globalThis.fetch(input, init);
  const file = fileOf(near, publicDir), there = fs.existsSync(file) && fs.statSync(file).isFile();
  return there ? new Response(fs.readFileSync(file), {headers: {'content-type': TYPES[path.extname(file).slice(1).toLowerCase()] || 'application/octet-stream', 'content-length': String(fs.statSync(file).size)}}) : new Response('Not found', {status: 404, statusText: `There is no ${file}`});
};
const TYPES = {json: 'application/json', srt: 'text/plain', vtt: 'text/vtt', txt: 'text/plain', csv: 'text/csv', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', mp3: 'audio/mpeg', wav: 'audio/wav', mp4: 'video/mp4', webm: 'video/webm'};
let given = {};
const ENV = {isRendering: true, isStudio: false, isPlayer: false, isReadOnlyStudio: false, isClientSideRendering: false};
export const getInputProps = () => given, getRemotionEnvironment = () => ENV, useRemotionEnvironment = () => ENV;

let root = null;
export const registerRoot = (c) => void (root = c);
export const getRoot = () => root;
/** What the root component shows is found by drawing it once. */
let found = null;
export const Composition = (p) => (found?.push({...p, still: false}), null), Still = (p) => (found?.push({...p, still: true}), null), Folder = ({children}) => children;

/** Every <Composition> and <Still> of the root component, in order. `run`: settle() of the renderer. */
export async function all_(run) {
  if (!root) throw new Error('The entry file does not call registerRoot()');
  await run(() => h(root), {again: () => (found = [])});
  const out = found;
  found = null;
  return out.map((c) => ({...c, fps: c.fps ?? 30, durationInFrames: c.still ? 1 : c.durationInFrames}));
}
/** One composition, ready to be played: its size, length and props, after calculateMetadata() if it has one. */
export async function one_(run, id, more) {
  given = more;
  const list = await all_(run), c = list.find((q) => q.id === id);
  if (!c) throw new Error(`No composition ${id}. There are: ${list.map((q) => q.id).join(', ')}`);
  return ready(c, more);
}
/** The component of a composition. */
export async function load_(run, id, more) {
  given = more;
  const c = (await all_(run)).find((q) => q.id === id);
  return c.component || (await c.lazyComponent()).default;
}
/** All of them, one after the other. */
export async function every_(run, more) {
  given = more;
  const out = [];
  for (const c of await all_(run)) out.push(await ready(c, more));
  return out;
}
async function ready(c, more) {
  const {id} = c;
  const defaultProps = c.defaultProps || {}, props = {...defaultProps, ...more};
  const meta = c.calculateMetadata ? await c.calculateMetadata({defaultProps, props, compositionId: id, abortSignal: new AbortController().signal, isRendering: true}) : {};
  const pick = (k) => meta[k] ?? c[k];
  const one = {id, props: meta.props || props, defaultProps, width: pick('width'), height: pick('height'), fps: pick('fps'), durationInFrames: pick('durationInFrames')};
  for (const k of ['defaultCodec', 'defaultOutName', 'defaultVideoImageFormat', 'defaultPixelFormat', 'defaultProResProfile', 'defaultSampleRate']) one[k] = meta[k] ?? null;
  for (const k of ['width', 'height', 'fps', 'durationInFrames']) if (!(one[k] > 0)) throw new Error(`${id} has no ${k}`);
  await loaded();
  return one;
}
