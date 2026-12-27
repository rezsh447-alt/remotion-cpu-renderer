/** What a film's code may ask of the page itself: state and effects, waiting, sizes, fonts, pictures in lines. Drawn by Chrome and by
 *  this renderer (see check.mjs). */
import React, {Suspense, useCallback, useContext, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore} from 'react';
import {createPortal, flushSync} from 'react-dom';
import {AbsoluteFill, CanvasImage, Composition, continueRender, delayRender, Freeze, Img, Interactive, registerRoot, Sequence, Solid, staticFile, useCurrentFrame, useDelayRender} from 'remotion';
import '@fontsource/vazirmatn/400.css';
import '@fontsource/vazirmatn/700.css';
import './page.css';
import thin from '../../node_modules/@fontsource/vazirmatn/files/vazirmatn-latin-100-normal.woff2';
import badge from '../public/chrome/badge.svg';

type S = React.CSSProperties;
const colors = ['#e4572e', '#17bebb', '#ffc914', '#2e282a', '#76b041', '#6a4c93', '#1982c4', '#ff924c'];
const words = 'The quick brown fox jumps over it', card: S = {background: '#cde', padding: '6px 10px', border: '3px solid #468', display: 'inline-block'};
/** Numbers as a picture: a bar for each. */
const Bars: React.FC<{v: (number | boolean | null | undefined)[]; k?: number}> = ({v, k = 1}) => <div style={{marginTop: 6}}>{v.map((n, i) => <div key={i} style={{width: Number(n) * k, height: 9, marginBottom: 2, background: colors[i % 8]}} />)}</div>;

const Later = () => { const [c, set] = useState('#f00'); useEffect(() => set('#00f'), []); return <div style={{width: 80, height: 80, background: c}} />; };
const Loads = () => {
  const [d, set] = useState<{bars: number[]; title: string} | null>(null), [handle] = useState(() => delayRender('the data'));
  useEffect(() => { fetch(staticFile('chrome/data.json')).then((r) => r.json()).then((j) => { set(j); continueRender(handle); }); }, [handle]);
  return <div>{d ? <><b>{d.title}</b><Bars v={d.bars} /></> : 'not yet'}</div>;
};
const Hooked = () => {
  const {delayRender: wait, continueRender: go} = useDelayRender(), [h] = useState(() => wait('a while', {timeoutInMilliseconds: 9000, retries: 1})), [n, add] = useReducer((a: number, b: number) => a + b, 10);
  useLayoutEffect(() => { add(20); add(30); }, []);
  useEffect(() => { const t = setTimeout(() => { flushSync(() => add(50)); go(h); }, 30); return () => clearTimeout(t); }, [h, go]);
  return <Bars v={[n, useMemo(() => n / 2, [n])]} />;
};
const Told = () => <div>{useCurrentFrame()}</div>;
const Rect: React.FC<{s?: S; children?: React.ReactNode; tag?: string}> = ({s, children, tag = 'span'}) => {
  const ref = useRef<HTMLElement>(null), [r, set] = useState<number[]>([]);
  useLayoutEffect(() => { const e = ref.current!, a = e.getBoundingClientRect(), b = e.parentElement ? e.parentElement.getBoundingClientRect() : a; set([a.width, a.height, a.left - b.left, a.top - b.top, a.right - b.left]); }, []);
  return <div style={{paddingLeft: 12}}>{React.createElement(tag, {ref, style: s}, children)}<Bars v={r} /></div>;
};
const Sizes: React.FC<{s?: S; children?: React.ReactNode}> = ({s, children}) => {
  const ref = useRef<HTMLDivElement>(null), [r, set] = useState<number[]>([]);
  useLayoutEffect(() => { const e = ref.current!; set([e.offsetWidth, e.offsetHeight, e.clientWidth, e.clientHeight, e.scrollWidth, e.scrollHeight, e.offsetLeft, e.offsetTop]); }, []);
  return <div style={{position: 'relative', padding: '4px 0 0 7px'}}><div ref={ref} style={s}>{children}</div><Bars v={r} k={0.8} /></div>;
};
/** The way in which text is fitted into a width: a copy of it is measured in the page. */
const Fit: React.FC<{text: string; w: number; family: string; weight?: number}> = ({text, w, family, weight = 400}) => {
  const size = useMemo(() => {
    const e = document.createElement('span');
    Object.assign(e.style, {display: 'inline-block', position: 'absolute', whiteSpace: 'pre', fontFamily: family, fontSize: '100px', fontWeight: String(weight)});
    e.innerText = text;
    document.body.appendChild(e);
    const {width} = e.getBoundingClientRect();
    document.body.removeChild(e);
    return (100 * w) / width;
  }, [text, w, family, weight]);
  return <div style={{fontFamily: family, fontSize: size, fontWeight: weight, whiteSpace: 'pre', width: w, background: '#fe9', lineHeight: 1.2}}>{text}</div>;
};
const Pen: React.FC = () => {
  const c = useMemo(() => document.createElement('canvas').getContext('2d')!, []), of = (font: string, t: string) => { c.font = font; const m = c.measureText(t); return [m.width, m.actualBoundingBoxAscent, m.fontBoundingBoxAscent, m.actualBoundingBoxRight]; };
  return <Bars v={[...of('30px Arial', words.slice(0, 15)), ...of('bold 40px "Times New Roman"', 'Wide')]} />;
};
const Lines: React.FC = () => {
  const ref = useRef<SVGPathElement>(null), box = useRef<SVGGElement>(null), t = useRef<SVGTextElement>(null), [v, set] = useState<{l: number; p: {x: number; y: number}; b: DOMRect | SVGRect; w: number} | null>(null);
  useLayoutEffect(() => { const l = ref.current!.getTotalLength(); set({l, p: ref.current!.getPointAtLength(l * 0.4), b: box.current!.getBBox(), w: t.current!.getComputedTextLength()}); }, []);
  return <svg width={340} height={190} viewBox="0 0 340 190">
    <path ref={ref} d="M10 80 C60 -40 120 180 180 60 L220 20 A40 30 0 0 1 300 60" fill="none" stroke="#1982c4" strokeWidth={4} strokeDasharray={v ? `${v.l * 0.7} ${v.l}` : undefined} />
    {v && <circle cx={v.p.x} cy={v.p.y} r={7} fill="#e4572e" />}
    <g ref={box} transform="translate(20 100)"><rect x={8} y={10} width={50} height={30} /><circle cx={90} cy={30} r={22} fill="#76b041" stroke="#000" strokeWidth={6} /></g>
    {v && <rect x={v.b.x + 20} y={v.b.y + 100} width={v.b.width} height={v.b.height} fill="none" stroke="#f0f" />}
    <text ref={t} x={160} y={150} fontSize={26}>measured</text>{v && <rect x={160} y={156} width={v.w} height={5} fill="#6a4c93" />}
  </svg>;
};
const Face: React.FC<{family: string; src: string; d?: FontFaceDescriptors; s?: S; children?: React.ReactNode}> = ({family, src, d, s, children}) => {
  const [h] = useState(() => delayRender(`font ${family}`));
  useEffect(() => { const f = new FontFace(family, src, d); document.fonts.add(f); f.load().then(() => document.fonts.ready).then(() => continueRender(h)); }, []);
  return <div style={{fontFamily: family, fontSize: 30, ...s}}>{children}</div>;
};
class Old extends React.Component<{from: number}, {n: number; w: number}> {
  static defaultProps = {from: 3};
  state = {n: this.props.from, w: 0};
  me = React.createRef<HTMLElement>();
  componentDidMount() { this.setState((s) => ({n: s.n + 40})); this.setState((s) => ({n: s.n * 2}), () => this.setState({w: this.me.current!.offsetWidth})); }
  render() { return <div><i ref={this.me}>an old component</i><Bars v={[this.state.n, this.state.w]} /></div>; }
}
class Net extends React.Component<{children?: React.ReactNode}, {e: Error | null}> {
  state = {e: null as Error | null};
  static getDerivedStateFromError(e: Error) { return {e}; }
  render() { return this.state.e ? <b style={{color: '#c00'}}>caught: {this.state.e.message}</b> : this.props.children; }
}
const Breaks = () => { const [n, set] = useState(0); useEffect(() => set(1), []); if (n) throw new Error('as expected'); return null; };
const Slow = React.lazy(() => new Promise<{default: React.FC}>((r) => setTimeout(() => r({default: () => <u>came late</u>}), 20)));
const Hold: React.FC<{children?: React.ReactNode}> = ({children}) => { const [h] = useState(() => delayRender()); useEffect(() => { const t = setTimeout(() => continueRender(h), 150); return () => clearTimeout(t); }, [h]); return <>{children}</>; };
const Loaded: React.FC<{src: string; s?: S}> = ({src, s}) => {
  const [h] = useState(() => delayRender('a picture')), [n, set] = useState<number[]>([]);
  return <div><img src={src} style={s} onLoad={(e) => { const {naturalWidth, naturalHeight, width, height} = e.currentTarget; set([naturalWidth, naturalHeight, width, height]); continueRender(h); }} /><Bars v={n} /></div>;
};
const Ahead: React.FC = () => {
  const [h] = useState(() => delayRender('Image()')), [n, set] = useState<number[]>([]);
  useEffect(() => { const i = new Image(); i.onload = () => { set([i.naturalWidth, i.naturalHeight, i.width]); continueRender(h); }; i.src = staticFile('chrome/test.png'); }, []);
  return <Bars v={n} />;
};
const Hand: React.FC = () => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const e = document.createElement('div'), p = document.createElement('p'), svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    e.style.cssText = 'display: flex; gap: 8px; background-color: #cde; padding: 5px'; p.textContent = 'made by hand'; p.style.setProperty('font-weight', '700'); p.className = 'one two'; p.style.margin = '0';
    svg.setAttribute('width', '40'); svg.setAttribute('height', '40'); c.setAttribute('cx', '20'); c.setAttribute('cy', '20'); c.setAttribute('r', '15'); c.setAttribute('fill', '#e4572e'); svg.append(c); e.append(p, svg);
    ref.current!.appendChild(e); ref.current!.style.border = '2px solid #000';
    return () => ref.current?.replaceChildren();
  }, []);
  return <div ref={ref} />;
};
const Watch: React.FC = () => {
  const ref = useRef<HTMLDivElement>(null), [n, set] = useState<number[]>([]), [h] = useState(() => delayRender());
  useEffect(() => { const o = new ResizeObserver(([e]) => { set([e.contentRect.width, e.contentRect.height, e.borderBoxSize[0].inlineSize]); continueRender(h); }); o.observe(ref.current!); return () => o.disconnect(); }, [h]);
  return <div><div ref={ref} style={card}>watched</div><Bars v={n} /></div>;
};
const Outside: React.FC<{x: number; y: number}> = ({x, y}) => { const [on, set] = useState(false); useEffect(() => set(true), []); return on ? createPortal(<div style={{position: 'absolute', left: x, top: y, width: 90, height: 40, background: '#6a4c93', color: '#fff', fontFamily: 'Arial'}}>portal</div>, document.body) : null; };
const store = (() => { let v = 30; const on = new Set<() => void>(); return {get: () => v, on: (f: () => void) => { on.add(f); return () => void on.delete(f); }, set: (n: number) => { v = n; on.forEach((f) => f()); }}; })();
const Store: React.FC = () => { const v = useSyncExternalStore(store.on, store.get); useEffect(() => store.set(120), []); return <Bars v={[v]} />; };
const Handle = React.forwardRef<{width: () => number}, {children?: React.ReactNode}>(({children}, ref) => { const e = useRef<HTMLSpanElement>(null); useImperativeHandle(ref, () => ({width: () => e.current!.offsetWidth})); return <span ref={e} style={card}>{children}</span>; });
const Asks: React.FC = () => { const r = useRef<{width: () => number}>(null), [w, set] = useState(0); useEffect(() => set(r.current!.width()), []); return <div><Handle ref={r}>asked for its width</Handle><Bars v={[w]} /></div>; };
const Marker: React.FC = () => { const [w, set] = useState(0), ref = useCallback((e: HTMLElement | null) => { if (e) set(e.getBoundingClientRect().width); }, []), id = useId(); return <div><b ref={ref} id={id}>a function as ref</b><Bars v={[w, id.length > 0]} /></div>; };
const Tone = React.createContext('#000'), Toned = () => <div style={{width: 60, height: 30, background: useContext(Tone)}} />;
const numbers = '0123456789 1111', line = (s: S, t: React.ReactNode = numbers, k: React.Key = 0) => <div key={k} style={{fontSize: 24, ...s}}>{t}</div>;

const box: S = {width: 80, height: 60, background: 'linear-gradient(135deg, #e4572e, #1982c4)', border: '6px solid #2e282a', padding: 5, borderRadius: 14, boxSizing: 'border-box'}, star = '50% 0, 80% 100%, 0 35%, 100% 35%, 20% 100%';
const clips = ['inset(10% round 12px 30px)', 'inset(5px 10px 15px 20px round 10px / 20px)', 'circle(40%)', 'circle(farthest-side at 20% 30%)', 'ellipse(40% 20% at 60% 50%)', `polygon(evenodd, ${star})`, `polygon(${star})`, "path('M 5 5 h 60 v 30 q -30 40 -60 0 z')", 'content-box',
  'inset(0 round 20px) padding-box', 'rect(5px 70px 50px 10px round 8px)', 'xywh(10px 10px 50% 50% round 50%)', 'circle()', 'ellipse(closest-side farthest-side at 30% 40%)', 'inset(60% 60%)', 'circle(20px at right 10px bottom 10px)'];
/** Mounts its children when the fonts are there: until then a browser would measure with other ones. */
const Ready: React.FC<{children: React.ReactNode}> = ({children}) => {
  const [on, set] = useState(false), [h] = useState(() => delayRender('the fonts'));
  useEffect(() => {
    Promise.all(['400 20px Vazirmatn', '700 20px Vazirmatn', '400 20px "From sheet"', '700 20px "From sheet"', '20px Mixed', '20px Moves', '700 20px Moves', '20px Taller', '20px Parts'].flatMap((f) => [document.fonts.load(f, 'abc'), document.fonts.load(f, 'سلام')])).then(() => {
      flushSync(() => set(true));
      continueRender(h);
    });
  }, [h]);
  return on ? <>{children}</> : null;
};
export const cells: [string, React.ReactNode][] = [
  ['effect', <Later />],
  ['waits-for-data', <Loads />],
  ['reducer-timer', <Hooked />],
  ['rect-inline', <Rect s={{fontSize: 26}}>an inline box</Rect>],
  ['rect-inline-pad', <Rect s={{fontSize: 20, padding: '2px 9px', border: '2px solid', background: '#fe9'}}>padded</Rect>],
  ['rect-block', <Rect tag="div" s={{...card, display: 'block', width: 150}}>{words}</Rect>],
  ['rect-scaled', <Rect tag="div" s={{...card, transform: 'scale(1.5) rotate(10deg)', transformOrigin: '0 0'}}>turned</Rect>],
  ['rect-letters', <Rect s={{fontSize: 26, fontFamily: 'Georgia', letterSpacing: 3}}>set apart</Rect>],
  ['sizes', <Sizes s={{...card, width: 120, height: 50, overflow: 'hidden'}}>{words}</Sizes>],
  ['sizes-wide', <Sizes s={{...card, display: 'block', width: 120, height: 40, whiteSpace: 'nowrap'}}>{words}</Sizes>],
  ['fit-arial', <Fit text="Fits exactly" w={300} family="Arial" />],
  ['fit-bold', <Fit text="Segoe, bold" w={280} family="'Segoe UI'" weight={700} />],
  ['fit-persian', <Fit text="اندازه‌ی این متن" w={320} family="Vazirmatn" weight={700} />],
  ['canvas-measure', <Pen />],
  ['svg-measure', <Lines />],
  ['class', <Old />],
  ['catches', <Net><Breaks /></Net>],
  ['lazy', <Hold><Suspense fallback="waiting"><Slow /></Suspense></Hold>],
  ['onload', <Loaded src={staticFile('chrome/test.png')} s={{width: 90}} />],
  ['new-image', <Ahead />],
  ['by-hand', <Hand />],
  ['observer', <Watch />],
  ['portal', <Outside x={770} y={290} />],
  ['store', <Store />],
  ['handle', <Asks />],
  ['function-ref', <Marker />],
  ['context', <Tone.Provider value="#17bebb"><Toned /><Tone.Consumer>{(c) => <b style={{color: c}}>{c}</b>}</Tone.Consumer></Tone.Provider>],
  ['inner-html', <div dangerouslySetInnerHTML={{__html: '<p style="color:#c00;margin:4px">a <b>bold</b> &amp; <i>slanted</i> line<br>and one more</p><svg width="60" height="40" viewBox="0 0 60 40"><rect width="60" height="40" rx="8" fill="#76b041"/></svg><ul><li>one<li>two</ul>'}} />],
  ['font-face-file', <Face family="Thin one" src={`url(${thin}) format('woff2')`}>Thin letters 123</Face>],
  ['font-face-static', <Face family="Both" src={`url(${thin})`} d={{weight: '100', unicodeRange: 'U+0-7f'}} s={{fontWeight: 100}}>Thin <b>made bold</b></Face>],
  ['font-sheet', <div style={{fontFamily: '"From sheet"', fontSize: 26}}>Light one<br /><b>Heavy one</b></div>],
  ['font-range', <div style={{fontFamily: 'Mixed', fontSize: 26}}>Mixed UPPER lower 123</div>],
  ['font-axes', <div style={{fontFamily: 'Moves', fontSize: 24}}>{[300, 400, 550, 700].map((w) => <div key={w} style={{fontWeight: w}}>Weight {w}</div>)}<div style={{fontVariationSettings: '"wght" 350, "wdth" 75'}}>narrow by hand</div></div>],
  ['font-override', <div style={{fontFamily: 'Taller', fontSize: 24, background: '#fe9', display: 'inline-block'}}>Taller lines<br />than before</div>],
  ['font-system', <div style={{fontSize: 20, lineHeight: 1.3}}>{['Arial', 'Georgia', 'Consolas', 'Calibri', 'Impact', 'Verdana', 'monospace'].map((f) => <div key={f} style={{fontFamily: f}}>{f}: Quick 123</div>)}</div>],
  ['font-weights', <div style={{fontSize: 20, fontFamily: 'Segoe UI', lineHeight: 1.3}}>{[100, 300, 400, 500, 600, 700, 900].map((w) => <div key={w} style={{fontWeight: w}}>Segoe UI at {w}</div>)}</div>],
  ['font-numbers', <div style={{fontFamily: 'Calibri'}}>{[{}, {fontVariantNumeric: 'tabular-nums'}, {fontVariantNumeric: 'oldstyle-nums'}, {fontFeatureSettings: '"onum", "tnum" 1'}, {fontVariantCaps: 'small-caps'}].map((s, i) => line(s, i === 4 ? 'Small Caps' : numbers, i))}</div>],
  ['font-joins', <div style={{fontFamily: 'Calibri'}}>{[{}, {letterSpacing: 1}, {fontVariantLigatures: 'none'}, {fontKerning: 'none'}].map((s, i) => line(s, 'office first AVATAR To', i))}</div>],
  ['svg-file', <div><Img src={staticFile('chrome/badge.svg')} style={{width: 200}} /><Img src={staticFile('chrome/sized.svg')} /></div>],
  ['svg-file-fit', <div style={{display: 'flex', gap: 8}}><img src={badge} style={{width: 90, height: 120, objectFit: 'cover'}} /><img src={badge} style={{width: 90, height: 120, objectFit: 'contain', background: '#ddd'}} /><img src={badge} style={{height: 60}} /></div>],
  ['svg-background', <div><div className="sheet-pic" style={{width: 160, height: 80}} /><div style={{width: 260, height: 70, background: `url(${staticFile('chrome/sized.svg')}) 0 0 / 45px 25px`}} /></div>],
  ['data-picture', <div><img src={'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="%23e4572e"/><circle cx="40" cy="30" r="20" fill="white"/></svg>'} /><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==" style={{width: 60, height: 60, imageRendering: 'pixelated'}} /></div>],
  ['interactive', <Freeze frame={5}><Interactive.Div from={2} durationInFrames={20} cropRight={0.25} style={{width: 160, height: 60, background: '#1982c4', borderRadius: 12}}>timed</Interactive.Div><Interactive.Span durationInFrames={3}>gone</Interactive.Span></Freeze>],
  ['solid', <div><Solid width={120} height={50} color="#76b041" style={{borderRadius: 9}} /><CanvasImage src={staticFile('chrome/test.png')} width={120} height={60} fit="contain" /></div>],
  ['sequence-crop', <Sequence cropLeft={0.2} cropTop={0.1} style={{background: '#ffc914', borderRadius: 30, width: 300, height: 150}}>cropped</Sequence>],
  ['clip-boxes', <div style={{display: 'grid', gridTemplateColumns: 'repeat(4, 80px)', gap: 8}}>{clips.slice(0, 12).map((c) => <div key={c} style={{...box, clipPath: c}} />)}</div>],
  ['clip-boxes-2', <div style={{display: 'grid', gridTemplateColumns: 'repeat(4, 80px)', gap: 8}}>{clips.slice(12).map((c) => <div key={c} style={{...box, clipPath: c}} />)}<div style={{...box, WebkitClipPath: 'circle(30px)'}} /></div>],
  ['clip-url', <div style={{display: 'flex', gap: 10, paddingTop: 10}}><svg width="0" height="0" style={{position: 'absolute'}}><defs><clipPath id="part" clipPathUnits="objectBoundingBox"><circle cx="0.5" cy="0.5" r="0.5" /></clipPath><clipPath id="user"><path d="M0 0H60V30H0Z" /></clipPath><mask id="veil" maskUnits="userSpaceOnUse" x="0" y="0" width="80" height="60"><rect width="80" height="60" fill="#888" /><circle cx="40" cy="30" r="20" fill="#fff" /></mask></defs></svg>
    <div style={{...box, clipPath: 'url(#part)'}} /><div style={{...box, clipPath: 'url(#user)'}} /><div style={{...box, mask: 'url(#veil)'}} /></div>],
  ['clip-svg', <svg width="340" height="190" viewBox="0 0 340 190"><g stroke="#2e282a" strokeWidth="10"><rect x="10" y="10" width="80" height="60" fill="#17bebb" style={{clipPath: 'inset(10% round 15px)'}} /><circle cx="150" cy="40" r="30" fill="#ffc914" style={{clipPath: 'circle(40%)'}} />
    <path d="M200 70L240 10L280 70Z" fill="#e4572e" style={{clipPath: 'inset(20%)'}} /><rect x="10" y="100" width="80" height="60" fill="#76b041" style={{clipPath: 'inset(10%) fill-box'}} /></g><g style={{clipPath: 'ellipse(50% 40%)'}}><rect x="110" y="100" width="50" height="60" fill="#6a4c93" /><rect x="170" y="110" width="50" height="60" fill="#1982c4" /></g>
    <text x="240" y="150" fontSize="40" fill="#222" style={{clipPath: 'inset(0 0 50% 0)'}}>Text</text></svg>],
  ['pixels', <div style={{display: 'flex', gap: 10}}>{(['auto', 'pixelated'] as const).map((r) => <img key={r} style={{width: 100, height: 100, imageRendering: r}} src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==" />)}<img src={staticFile('chrome/test.png')} style={{width: 130, imageRendering: 'pixelated'}} /></div>],
  ['font-parts', <div style={{fontFamily: 'Parts, Vazirmatn', fontSize: 26}}>Mixed UPPER lower 123</div>],
  ['font-made-bold', <div style={{fontSize: 24, lineHeight: 1.25, fontWeight: 700}}>{['Impact', "'Segoe UI Symbol'", "'Segoe UI Light'", "'Franklin Gothic Medium'", "'Cambria Math'"].map((f) => <div key={f} style={{fontFamily: f}}>Made bold 123</div>)}</div>],
  ['font-narrow', <div style={{fontSize: 24, lineHeight: 1.25}}><div style={{fontFamily: 'Bahnschrift', fontStretch: '75%'}}>Narrow letters 123</div><div style={{font: 'italic 700 condensed 24px/1.25 Arial'}}>Narrow letters 123</div><div style={{fontFamily: 'Arial Narrow'}}>Narrow letters 123</div><div style={{fontFamily: 'Impact', fontWeight: 700, fontSynthesis: 'none'}}>Never made bold</div><div style={{fontFamily: 'Impact', fontStyle: 'italic', fontSynthesis: 'none'}}>Never leaned</div></div>],
  ['font-heights', <div style={{fontSize: 24}}>{[['Arial', 'Arial only'], ['Arial, Vazirmatn', 'Arial and فارسی'], ['Calibri', 'Calibri only'], ['Bahnschrift, Vazirmatn', 'سلام'], ['Consolas', 'Consolas']].map(([f, t], i) => <div key={i} style={{fontFamily: f, background: i % 2 ? '#fe9' : '#cde'}}>{t}</div>)}</div>],
  ['font-names', <div style={{fontSize: 20, lineHeight: 1.3}}>{['serif', 'sans-serif', 'system-ui', 'fantasy', 'cursive', 'Helvetica', 'Segoe UI Variable Display'].map((f) => <div key={f} style={{fontFamily: f}}>{f}: Quick 123</div>)}</div>],
  ['wrong-values', <div>{([{width: -50}, {width: '120'}, {padding: '10px -5px'}, {margin: '4px 30px', width: 'calc(20px - 90px)', minWidth: 60}, {border: '3 solid red'}, {borderRadius: -5, width: 90}, {width: 80, height: '-3px'}] as S[]).map((s, i) => <div key={i} style={{height: 20, marginBottom: 4, background: colors[i], ...s}} />)}</div>],
  ['bolder', <div style={{fontSize: 20, lineHeight: 1.3, fontFamily: 'Segoe UI'}}>{[100, 300, 400, 600, 900].map((w) => <div key={w} style={{fontWeight: w}}>{w} <b>bold</b> <strong>strong</strong> <span style={{fontWeight: 'lighter'}}>lighter</span></div>)}</div>],
  ['line-sizes', <div style={{lineHeight: 1.4}}>{[12, 15, 16, 19, 27, 36].map((z) => <div key={z} style={{fontSize: z}}><u>gypsy jq</u> <s>struck</s> <span style={{textDecoration: 'overline'}}>Above</span></div>)}</div>],
  ['line-styles', <div style={{fontSize: 24, lineHeight: 1.4}}>{['underline double', 'underline dotted', 'underline dashed', 'underline wavy', 'underline solid 4px'].map((d) => <div key={d}><span style={{textDecoration: d}}>gypsy {d.slice(10)}</span> <span style={{textDecoration: d, textDecorationSkipInk: 'none', textDecorationColor: 'red'}}>jumpy</span></div>)}</div>],
  ['line-persian', <div style={{fontSize: 30, lineHeight: 1.6, direction: 'rtl'}}><u>پژمرده، چای و بید</u><br /><u style={{color: '#c00', textDecorationColor: '#1982c4', textDecorationThickness: 5}}>روی خط کرسی</u></div>],
  ['text-gradient', <svg width="340" height="190" viewBox="0 0 340 190"><defs><linearGradient id="tg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#e4572e" /><stop offset="0.5" stopColor="#ffc914" /><stop offset="1" stopColor="#1982c4" /></linearGradient></defs>
    <text x="10" y="70" fontSize="70" fill="url(#tg)">ace gy</text><text x="10" y="150" fontSize="60" fontFamily="Vazirmatn" fill="url(#tg)" stroke="#222" strokeWidth="1">AB<tspan dy="10" fontSize="40">cd</tspan></text></svg>],
  ['justify', <div style={{fontSize: 17, lineHeight: 1.3, textAlign: 'justify', width: 330}}>A justified text reaches <b>from side to side</b> of its box, but its last line does not.<div style={{direction: 'rtl', textIndent: 30}}>این متن از دو طرف تراز است و خط آخر آن تراز نمی‌شود، چون کوتاه است.</div><div style={{textAlignLast: 'right'}}>One line at the right</div></div>],
  ['justify-plain', <div style={{fontSize: 17, lineHeight: 1.3, textAlign: 'justify', width: 300, wordSpacing: 4}}>Words that are set apart and then <u>justified with a line under</u> them, over three lines of text or more.<br />A break ends it<br /><span style={{textAlign: 'left', wordSpacing: '-0.1em'}}>closer words in here</span></div>],
  ['indent', <div style={{fontSize: 18, lineHeight: 1.3, width: 300}}><div style={{textIndent: 40}}>The first line begins further in than the next ones do.</div><div style={{textIndent: '-1em', paddingLeft: '1em'}}>This one hangs out to the left of what follows it here.</div><div style={{textIndent: '10%', textAlign: 'center'}}>centred</div></div>],
  ['break-words', <div style={{fontSize: 18, lineHeight: 1.25, display: 'grid', gridTemplateColumns: '150px 150px', gap: 10}}>{([{overflowWrap: 'break-word'}, {wordBreak: 'break-all'}, {overflowWrap: 'anywhere'}, {wordBreak: 'keep-all'}] as S[]).map((s, i) => <div key={i} style={{background: '#def', ...s}}>A Donaudampfschifffahrtsgesellschaft <b>boat</b></div>)}</div>],
  ['balance', <div style={{fontSize: 22, lineHeight: 1.25, textAlign: 'center'}}><div style={{textWrap: 'balance'}}>A heading that is balanced over its two lines</div><div style={{textWrap: 'nowrap', background: '#fde'}}>never broken, however long this one line gets</div><div style={{textWrap: 'balance', direction: 'rtl', fontSize: 19}}>عنوانی که میان دو خط خود به اندازه‌ی مساوی پخش شده است</div></div>],
  ['tabs', <pre style={{fontSize: 15, lineHeight: 1.4, fontFamily: 'Vazirmatn', margin: 0}}>{'a\tb\tcolumn\n\tif (x)\t{\n\t\treturn;\n'}<span style={{tabSize: 3}}>{'\tthree\tq\n'}</span><span style={{background: '#fe9'}}>{'in\tside'}</span></pre>],
  ['line-nested', <div style={{fontSize: 22, lineHeight: 1.45}}><u style={{color: '#c00'}}>outer <span style={{fontSize: 34, color: '#1982c4'}}>big</span> <small>small</small> <s>both</s></u><br /><u>next <span style={{display: 'inline-block'}}>block</span> H<sub>2</sub>O x<sup>2</sup></u><br /><span style={{textDecoration: 'underline overline 2px #76b041', textUnderlineOffset: 5}}>two lines <b>bold gy</b></span></div>],
  ['line-shadow', <div style={{fontSize: 34, lineHeight: 1.5}}><u style={{textShadow: '3px 3px 2px #1982c4'}}>shadow gy</u><br /><u style={{WebkitTextStroke: '1px #e4572e', color: '#ffc914'}}>stroked</u> <s style={{textShadow: '0 0 6px #c00'}}>glow</s></div>],
  ['line-svg', <svg width="340" height="190" viewBox="0 0 340 190"><g fontSize="30" fill="#1982c4"><text x="10" y="40" textDecoration="underline">gypsy</text><text x="120" y="40" style={{textDecoration: 'line-through'}} fill="#e4572e">struck</text><text x="230" y="40" textDecoration="overline">above</text><text x="10" y="100" textDecoration="underline" stroke="#222">str<tspan fill="#c00" fontSize="40">oke</tspan></text><text x="200" y="160" transform="rotate(-20 200 160)" textDecoration="underline">turned</text></g></svg>],
  ['places', <div>{[0, 0.25, 0.5, 0.75].map((d) => <div key={d} style={{position: 'absolute', left: 5 + 85 * 4 * d + d, top: 4 + d, transform: `scale(${1 + d / 2})`, transformOrigin: '0 0', fontSize: 16}}><div style={{padding: d, border: '1px solid #222'}}>Text <u>gy</u></div><div style={{marginTop: 3.3, height: 9.6, width: 40.3, background: '#e4572e'}} /></div>)}
    {[7, -15, 90].map((a, i) => <div key={a} style={{position: 'absolute', left: 20.3 + i * 115, top: 110.6, width: 80, transform: `rotate(${a}deg)`, fontSize: 18}}><div style={{background: '#def', paddingTop: 2.4}}>turned <u>by</u></div></div>)}</div>],
  ['freeze-ends', <Sequence from={-3} layout="none"><Freeze frame={400}><Told /></Freeze><Freeze frame={1}><Told /></Freeze><Freeze frame={3}><Told /></Freeze><Sequence from={1} playbackRate={2} layout="none"><Freeze frame={40}><Told /></Freeze></Sequence></Sequence>],
];
export const PER = 20, COLS = 5, W = 380, H = 268;
const Sheet: React.FC = () => {
  const page = useCurrentFrame();
  return <AbsoluteFill style={{background: '#fff', display: 'block', fontFamily: 'Vazirmatn', color: '#222'}}>
    <Ready>{cells.slice(page * PER, (page + 1) * PER).map(([name, it], i) => <div key={name} style={{position: 'absolute', left: (i % COLS) * W + 10, top: Math.floor(i / COLS) * H + 6, width: 360, height: 200, overflow: 'hidden'}}>{it}</div>)}</Ready>
  </AbsoluteFill>;
};
registerRoot(() => <Composition id="Sheet" component={Sheet} width={1920} height={1080} fps={24} durationInFrames={Math.ceil(cells.length / PER)} />);
