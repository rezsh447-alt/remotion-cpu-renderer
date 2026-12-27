/** The part of the Remotion API that pure pictures use, written for this renderer. Sound draws nothing here, it is
 *  only noted, and joined to the finished picture. The functions of time are Remotion's own, so every movement is the same. */
import React from 'react';
import {fileOf, media} from '../media.mjs';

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

export const Sequence = ({from = 0, trimBefore = 0, playbackRate = 1, loop = false, freeze, durationInFrames, layout, style, className, hidden, width, height, children}) => {
  const c = React.useContext(Clock), all = React.useContext(Config).durationInFrames, own = durationInFrames === undefined || durationInFrames === Infinity ? all : durationInFrames;
  const whole = loop ? Infinity : (durationInFrames ?? Infinity) / playbackRate, period = loop ? own / playbackRate : 0, f = c.frame - from, near = 1e-9 * Math.max(1, Math.abs(c.frame));
  if (hidden || f < -near || f - whole >= -near) return null;
  const turn = loop ? Math.floor(f / period + 1e-9) : 0, off = from + turn * period - trimBefore / playbackRate, start = c.start + off / c.rate;
  const value = {abs: c.abs, frame: freeze ?? (c.frame - off) * playbackRate, start, rate: c.rate * playbackRate, first: Math.max(0, c.first, c.start + (from + turn * period) / c.rate), length: own,
    loop: loop ? {iteration: turn, durationInFrames: own} : c.loop, still: c.still || typeof freeze === 'number', width: width || c.width, height: height || c.height};
  return h(Clock.Provider, {value}, layout === 'none' ? children : h(AbsoluteFill, {style: {flexDirection: undefined, ...(width || height ? {width, height} : null), ...style}, className}, children));
};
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
  const c = React.useContext(Clock);
  return (typeof active === 'function' ? active(c.frame) : active) ? h(Clock.Provider, {value: {...c, frame, still: true}}, children) : children;
};
export const Loop = ({durationInFrames, times = Infinity, playbackRate = 1, children, ...more}) => {
  const c = React.useContext(Clock), period = durationInFrames / playbackRate, turn = Math.max(0, Math.floor(c.frame / period + 1e-9));
  if (turn >= times) return null;
  return h(Clock.Provider, {value: {...c, loop: {iteration: turn, durationInFrames}}}, h(Sequence, {...more, durationInFrames, playbackRate, from: turn * period}, children));
};
Loop.useLoop = () => React.useContext(Clock).loop;

const none = () => null, cannot = (name) => () => {
  throw new Error(`<${name}> cannot be drawn by this renderer: render this composition with Remotion itself`);
};
/** The sounds of the frame that is being evaluated: {id, src, t, rate, pitch, volume}: how many seconds into the file it is,
 *  how fast it runs, and how much higher it sounds. The same `id` in the next frame is the same sound going on. */
export const heard = [];
let publicDir = 'public';
export const public_ = (dir) => void (publicDir = dir);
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
  const Inner = ({src, playbackRate = 1, volume = 1, muted, toneFrequency = 1, preservePitch = pitched, transparent, headless, showSound = true, loopVolumeCurveBehavior, ...p}) => {
    const c = React.useContext(Clock), {fps} = React.useContext(Config), base = React.useContext(Trim), rate = playbackRate * c.rate;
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
export const delayRender = () => 0, continueRender = () => {}, cancelRender = (e) => { throw e; };
export const useDelayRender = () => ({delayRender, continueRender, cancelRender});
let given = {};
export const getInputProps = () => given, getRemotionEnvironment = () => ({isRendering: true, isStudio: false, isPlayer: false});

let root = null;
export const registerRoot = (c) => void (root = c);
export const getRoot = () => root;
export const Composition = none, Still = () => null, Folder = ({children}) => children;

/** Every <Composition> and <Still> of the root component, in order. */
export async function all_() {
  if (!root) throw new Error('The entry file does not call registerRoot()');
  const out = [], walk = (e) => {
    if (Array.isArray(e)) return e.forEach(walk);
    if (!e || typeof e !== 'object') return;
    if (e.type === Composition || e.type === Still) out.push({...e.props, still: e.type === Still});
    else if (typeof e.type === 'function') walk(e.type(e.props));
    else walk(e.props?.children);
  };
  walk(h(root));
  return out.map((c) => ({...c, fps: c.fps ?? 30, durationInFrames: c.still ? 1 : c.durationInFrames}));
}
/** One composition, ready to be played: its size, length and props, after calculateMetadata() if it has one. */
export async function one_(id, more) {
  given = more;
  const list = await all_(), c = list.find((q) => q.id === id);
  if (!c) throw new Error(`No composition ${id}. There are: ${list.map((q) => q.id).join(', ')}`);
  const defaultProps = c.defaultProps || {}, props = {...defaultProps, ...more};
  const meta = c.calculateMetadata ? await c.calculateMetadata({defaultProps, props, compositionId: id, abortSignal: new AbortController().signal, isRendering: true}) : {};
  const component = c.component || (await c.lazyComponent()).default, pick = (k) => meta[k] ?? c[k];
  const one = {id, component, props: meta.props || props, width: pick('width'), height: pick('height'), fps: pick('fps'), durationInFrames: pick('durationInFrames')};
  for (const k of ['width', 'height', 'fps', 'durationInFrames']) if (!(one[k] > 0)) throw new Error(`${id} has no ${k}`);
  return one;
}
