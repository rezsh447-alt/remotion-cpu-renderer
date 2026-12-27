/** React as a film uses it: state, effects, waiting, measuring, and what stands beside the page. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, {after} from 'node:test';
import {CACHE, composition} from '../core/bundle.mjs';
import {Studio} from '../core/render.mjs';

const dir = path.join(CACHE, 'react-test'), publicDir = path.join(dir, 'public'), entry = path.join(dir, 'index.tsx'), studio = new Studio({workers: 2});
fs.rmSync(dir, {recursive: true, force: true});
fs.mkdirSync(publicDir, {recursive: true});
after(async () => {
  await studio.close();
  fs.rmSync(dir, {recursive: true, force: true});
});
fs.writeFileSync(path.join(publicDir, 'data.json'), '{"wide": 80}');
fs.writeFileSync(path.join(publicDir, 'pic.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="30"><rect width="60" height="30" fill="#0f0"/></svg>');
fs.writeFileSync(path.join(publicDir, 'broken.png'), 'this is no picture');
// each of them draws one bar for each number: the first in the row y = 0..10, the next in y = 10..20 ...
fs.writeFileSync(entry, `import React, {createContext, Suspense, useCallback, useContext, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore} from 'react';
import {createPortal, flushSync} from 'react-dom';
import '@fontsource/vazirmatn/400.css';
import {AbsoluteFill, cancelRender, Composition, continueRender, delayRender, Freeze, Img, registerRoot, Sequence, staticFile, useCurrentFrame, useDelayRender} from 'remotion';
const Bars = ({v}) => <div>{v.map((w, i) => <div key={i} style={{width: w, height: 10, background: '#f00'}} />)}</div>;
const all = {
  Effect: () => { const [a, set] = useState(5), [b, put] = useState(0), said = useRef(0); useLayoutEffect(() => set((v) => v + 20), []); useEffect(() => { said.current++; put(a * 2); }, [a]); return <Bars v={[a, b, said.current * 10]} />; },
  Data: () => { const [h] = useState(() => delayRender('data')), [w, set] = useState(0); useEffect(() => { fetch(staticFile('data.json')).then((r) => r.json()).then((d) => { set(d.wide); continueRender(h); }); }, [h]); return <Bars v={[w]} />; },
  Never: () => { useState(() => delayRender('the thing that never comes')); return null; },
  Stops: () => { useEffect(() => cancelRender(new Error('stopped on purpose')), []); return null; },
  Reducer: () => { const [n, go] = useReducer((s, a) => s + a, 10), m = useMemo(() => n * 3, [n]); useEffect(() => { go(5); go(5); }, []); return <Bars v={[n, m]} />; },
  Frames: () => { const f = useCurrentFrame(), n = useRef(0); useEffect(() => { n.current = f; }); const [s, set] = useState(0); useEffect(() => set(f * 10), [f]); return <Bars v={[s, f * 10]} />; },
  Measures: () => { const r = useRef(null), [v, set] = useState([]); useLayoutEffect(() => { const b = r.current.getBoundingClientRect(); set([b.width, b.x, r.current.offsetHeight, r.current.parentElement.scrollWidth]); }, []);
    return <div><Bars v={v} /><div style={{position: 'absolute', left: 30, top: 60, width: 70}}><div ref={r} style={{width: '50%', height: 15, border: '5px solid #00f', boxSizing: 'content-box', padding: 5}} /></div></div>; },
  Class: () => <Old from={3}><Suspense fallback={null}><Slow /></Suspense></Old>,
  Caught: () => <div><Net><Breaks /></Net></div>,
  Portal: () => { const [on, set] = useState(false); useEffect(() => set(true), []); return on ? createPortal(<div style={{position: 'absolute', left: 50, top: 40, width: 20, height: 20, background: '#00f'}} />, document.body) : null; },
  Loaded: () => { const [h] = useState(() => delayRender()), [n, set] = useState([]); return <div><Bars v={n} /><img src={staticFile('pic.svg')} style={{position: 'absolute', left: 0, top: 50, width: 90}} onLoad={(e) => { set([e.currentTarget.naturalWidth, e.currentTarget.width]); continueRender(h); }} /></div>; },
  SvgLoaded: () => { const [n, set] = useState(0); return <svg width="200" height="100"><rect width={n} height="10" fill="#f00" /><image href={staticFile('pic.svg')} y="50" width="60" height="30" onLoad={() => set(40)} /></svg>; },
  Broken: () => <Img src={staticFile('broken.png')} />,
  Hand: () => { const r = useRef(null); useEffect(() => { const e = document.createElement('div'); e.style.cssText = 'width: 40px; height: 10px'; e.style.setProperty('background-color', '#00f'); r.current.appendChild(e); r.current.style.paddingLeft = '20px'; }, []); return <div ref={r} />; },
  Context: () => <Tone.Provider value={30}><Toned /><Tone.Provider value={60}><Toned /></Tone.Provider><Tone.Consumer>{(v) => <Bars v={[v]} />}</Tone.Consumer></Tone.Provider>,
  Store: () => { const v = useSyncExternalStore(store.on, store.get), r = useRef(null), id = useId(), [w, set] = useState(0); useEffect(() => { store.set(70); set(r.current.wide()); }, []); return <div><Bars v={[v, w, id ? 10 : 0]} /><Handle ref={r} /></div>; },
  Frozen: () => <Sequence durationInFrames={5} layout="none"><Freeze frame={99}><Told /></Freeze></Sequence>,
  Hooked: () => { const {delayRender, continueRender} = useDelayRender(), [h] = useState(() => delayRender()), [v, set] = useState(0); useEffect(() => { const t = setTimeout(() => { flushSync(() => set(25)); continueRender(h); }, 30); return () => clearTimeout(t); }, []); return <Bars v={[v]} />; },
  Watched: () => { const r = useRef(null), [h] = useState(() => delayRender()), [v, set] = useState([]); useEffect(() => { const o = new ResizeObserver(([e]) => { set([e.contentRect.width, e.borderBoxSize[0].inlineSize]); continueRender(h); }); o.observe(r.current); return () => o.disconnect(); }, []); return <div><Bars v={v} /><div ref={r} style={{width: 50, padding: 10, boxSizing: 'content-box'}} /></div>; },
  Curve: () => { const r = useRef(null), t = useRef(null), [v, set] = useState([]); useLayoutEffect(() => { const b = t.current.getBBox(); set([r.current.getTotalLength(), r.current.getPointAtLength(30).x, b.width, b.height]); }, []); return <div><Bars v={v} /><svg width="200" height="50"><path ref={r} d="M10 10H90V30" fill="none" /><rect ref={t} x="100" width="35" height="25" stroke="#000" /></svg></div>; },
};
const Tone = createContext(0), Toned = () => <Bars v={[useContext(Tone)]} />, Told = () => <Bars v={[useCurrentFrame() * 5]} />;
const store = (() => { let v = 1; const on = new Set(); return {get: () => v, on: (f) => { on.add(f); return () => on.delete(f); }, set: (n) => { v = n; on.forEach((f) => f()); }}; })();
const Handle = React.forwardRef((_, ref) => { const e = useRef(null); useImperativeHandle(ref, () => ({wide: () => e.current.offsetWidth})); return <div ref={e} style={{width: 45}} />; });
const Slow = React.lazy(() => new Promise((r) => setTimeout(() => r({default: () => <Bars v={[15]} />}), 20)));
class Old extends React.Component { state = {n: this.props.from}; componentDidMount() { this.setState((s) => ({n: s.n + 17})); this.setState((s) => ({n: s.n * 2})); } render() { return <div><Bars v={[this.state.n]} />{this.props.children}</div>; } }
class Net extends React.Component { state = {e: null}; static getDerivedStateFromError(e) { return {e}; } render() { return this.state.e ? <Bars v={[this.state.e.message.length]} /> : this.props.children; } }
const Breaks = () => { const [n, set] = useState(0); useEffect(() => set(1), []); if (n) throw new Error('ten letters and more'); return null; };
const Root = () => { const [n, set] = useState(1), [h] = useState(() => delayRender('the list')); useEffect(() => { const t = setTimeout(() => { set(3); continueRender(h); }, 10); return () => clearTimeout(t); }, []);
  return <>{Object.entries(all).map(([id, c]) => <Composition key={id} id={id} component={c} width={200} height={100} fps={24} durationInFrames={10 * n} />)}</>; };
registerRoot(Root);`);

const program = (id) => composition(id, {entry, publicDir});
const draw = async (id, frame = 0, more = {}) => {
  const [s] = await studio.stills({...(await program(id)), ...more}, [frame], {dither: 0, background: '#ffffff'}), at = (x, y) => `#${s.data.subarray((y * 200 + x) * 3, (y * 200 + x) * 3 + 3).toString('hex')}`;
  /** How wide the bars are, from the top. */
  const bars = (n) => Array.from({length: n}, (_, i) => {
    let x = 0;
    while (x < 200 && at(x, i * 10 + 5) === '#ff0000') x++;
    return x;
  });
  assert.deepEqual(s.warnings, []);
  return {at, bars};
};
for (const [id, want, frame] of [['Effect', [25, 50, 20]], ['Data', [80]], ['Reducer', [20, 60]], ['Frames', [70, 70], 7], ['Measures', [55, 30, 35, 70]], ['Class', [40, 15]], ['Caught', [20]], ['Context', [30, 60, 30]], ['Store', [70, 45, 10]], ['Frozen', [145]], ['Hooked', [25]], ['Watched', [50, 70]], ['Curve', [100, 40, 35, 25]], ['Loaded', [60, 90]], ['SvgLoaded', [40]]])
  test(`${id}: the bars are as wide as it says`, async () => assert.deepEqual((await draw(id, frame)).bars(want.length), want));

test('a portal stands in the page, and elements made by hand too', async () => {
  const [a, b] = [await draw('Portal'), await draw('Hand')];
  assert.deepEqual([a.at(49, 50), a.at(51, 41), a.at(69, 59), a.at(71, 50)], ['#ffffff', '#0000ff', '#0000ff', '#ffffff']);
  assert.deepEqual([b.at(19, 5), b.at(21, 5), b.at(59, 5), b.at(61, 5)], ['#ffffff', '#0000ff', '#0000ff', '#ffffff']);
});
test('a root component may wait and count, too', async () => assert.equal((await program('Data')).frames, 30));
test('what never comes, what is stopped, and what is no picture say so', async () => {
  const p = await program('Never');
  await assert.rejects(studio.stills({...p, timeout: 400}, [0]), /the thing that never comes.*within 0\.4 seconds/s);
  await assert.rejects(draw('Stops'), /stopped on purpose/);
  await assert.rejects(draw('Broken'), /broken\.png/);
});
