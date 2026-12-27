/** The part of the Remotion API that pure pictures use, written for this renderer. Sound draws nothing here, it is
 *  only noted, and joined to the finished picture. The functions of time are Remotion's own, so every movement is the same. */
import React from 'react';

export {Easing, interpolate, interpolateColors, measureSpring, random, spring} from 'remotion-itself';

const Frame = React.createContext(0);
const Config = React.createContext({width: 1920, height: 1080, fps: 24, durationInFrames: 1, id: '', props: {}, defaultProps: {}});
const h = React.createElement;

export const Root = ({frame, config, children}) => h(Config.Provider, {value: config}, h(Frame.Provider, {value: frame}, children));
export const useCurrentFrame = () => React.useContext(Frame);
export const useVideoConfig = () => React.useContext(Config);
export const AbsoluteFill = ({style, children}) =>
  h('div', {style: {position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, width: '100%', height: '100%', ...style}}, children);

export const Sequence = ({from = 0, durationInFrames = Infinity, layout, style, children}) => {
  const f = useCurrentFrame() - from;
  if (f < 0 || f >= durationInFrames) return null;
  return h(Frame.Provider, {value: f}, layout === 'none' ? children : h(AbsoluteFill, {style}, children));
};
export const Series = ({children}) => {
  let at = 0;
  return React.Children.toArray(children).map((c, i) => {
    const from = at + (c.props.offset || 0);
    at = from + c.props.durationInFrames;
    return h(Sequence, {key: i, from, durationInFrames: c.props.durationInFrames, layout: c.props.layout, style: c.props.style}, c.props.children);
  });
};
Series.Sequence = () => null;
export const Freeze = ({frame, active = true, children}) => {
  const f = useCurrentFrame();
  return (typeof active === 'function' ? active(f) : active) ? h(Frame.Provider, {value: frame}, children) : children;
};
export const Loop = ({durationInFrames, times = Infinity, children}) => {
  const f = useCurrentFrame();
  return f < durationInFrames * times ? h(Frame.Provider, {value: f % durationInFrames}, children) : null;
};

const none = () => null, cannot = (name) => () => {
  throw new Error(`<${name}> cannot be drawn by this renderer: render this composition with Remotion itself`);
};
/** The sounds of the frame that is being evaluated: which file, and how far into it that frame is, in frames. */
export const heard = [];
const Sound = ({src, startFrom = 0, trimBefore = startFrom, volume = 1, playbackRate = 1, muted, loop}) => {
  if (!muted) heard.push({src: String(src), at: useCurrentFrame() + trimBefore, plain: volume === 1 && playbackRate === 1 && !loop});
  return null;
};
export const Audio = Sound, Html5Audio = Sound, Artifact = none;
export const OffthreadVideo = cannot('OffthreadVideo'), Video = cannot('Video'), Html5Video = cannot('Html5Video'), AnimatedImage = cannot('AnimatedImage'), IFrame = cannot('IFrame');
export const Img = ({src, style, width, height}) => h('img', {src, style: {width, height, ...style}});
export const staticFile = (f) => `public:${f.replace(/^\//, '')}`;
export const delayRender = () => 0, continueRender = () => {}, cancelRender = (e) => { throw e; };
export const useDelayRender = () => ({delayRender, continueRender, cancelRender});
export const getInputProps = () => ({}), getRemotionEnvironment = () => ({isRendering: true, isStudio: false, isPlayer: false});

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
  const list = await all_(), c = list.find((q) => q.id === id);
  if (!c) throw new Error(`No composition ${id}. There are: ${list.map((q) => q.id).join(', ')}`);
  const defaultProps = c.defaultProps || {}, props = {...defaultProps, ...more};
  const meta = c.calculateMetadata ? await c.calculateMetadata({defaultProps, props, compositionId: id, abortSignal: new AbortController().signal, isRendering: true}) : {};
  const component = c.component || (await c.lazyComponent()).default, pick = (k) => meta[k] ?? c[k];
  const one = {id, component, props: meta.props || props, width: pick('width'), height: pick('height'), fps: pick('fps'), durationInFrames: pick('durationInFrames')};
  for (const k of ['width', 'height', 'fps', 'durationInFrames']) if (!(one[k] > 0)) throw new Error(`${id} has no ${k}`);
  return one;
}
