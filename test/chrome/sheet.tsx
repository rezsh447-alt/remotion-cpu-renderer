/** Cells that Chrome and this renderer both draw; test/chrome/check.mjs compares them one by one. */
import React from 'react';
import {AbsoluteFill, Composition, Img, registerRoot, staticFile, useCurrentFrame} from 'remotion';
import '@fontsource/vazirmatn/400.css';
import '@fontsource/vazirmatn/700.css';

type S = React.CSSProperties;
const D: React.FC<{s?: S; children?: React.ReactNode}> = ({s, children}) => <div style={s}>{children}</div>;
const colors = ['#e4572e', '#17bebb', '#ffc914', '#2e282a', '#76b041', '#6a4c93', '#1982c4', '#ff924c'];
const Box: React.FC<{i: number; s?: S; children?: React.ReactNode}> = ({i, s, children}) => <div style={{background: colors[i % 8], color: '#fff', ...s}}>{children}</div>;
const boxes = (n: number, s: (i: number) => S) => Array.from({length: n}, (_, i) => <Box key={i} i={i} s={s(i)} />);
const text = 'The quick brown fox jumps over the lazy dog and runs away from it.', fa = 'زمین در یک شبانه‌روز ۲۴ ساعت می‌چرخد و ما حرکتش را حس نمی‌کنیم.';
const full: S = {width: '100%', height: '100%'};

export const cells: [string, React.ReactNode][] = [
  ['center', <AbsoluteFill style={{justifyContent: 'center', alignItems: 'center', background: '#def'}}><h1>Hello</h1></AbsoluteFill>],
  ['flex-row', <D s={{display: 'flex', gap: 8, padding: 10}}>{boxes(3, (i) => ({width: 40 + 20 * i, height: 50}))}</D>],
  ['flex-between', <D s={{display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', height: 120}}>{boxes(4, (i) => ({width: 30, height: 30 + 20 * i}))}</D>],
  ['flex-evenly', <D s={{display: 'flex', justifyContent: 'space-evenly', alignItems: 'center', height: 120}}>{boxes(3, (i) => ({width: 41, height: 30 + 20 * i}))}</D>],
  ['flex-around-col', <D s={{display: 'flex', flexDirection: 'column', justifyContent: 'space-around', alignItems: 'center', height: 160}}>{boxes(3, (i) => ({width: 41 + 30 * i, height: 30}))}</D>],
  ['flex-grow', <D s={{display: 'flex', gap: 5, height: 60}}>{boxes(3, (i) => ({flex: i + 1}))}</D>],
  ['flex-shrink', <D s={{display: 'flex', height: 60}}>{boxes(3, (i) => ({width: 150, flexShrink: i + 1}))}</D>],
  ['flex-wrap', <D s={{display: 'flex', flexWrap: 'wrap', gap: '6px 10px', padding: 6}}>{boxes(8, (i) => ({width: 50 + 7 * i, height: 30}))}</D>],
  ['flex-wrap-stretch', <D s={{display: 'flex', flexWrap: 'wrap', height: 170, alignContent: 'space-between'}}>{boxes(6, () => ({width: 90, height: 30}))}</D>],
  ['flex-reverse', <D s={{display: 'flex', flexDirection: 'row-reverse', gap: 4, padding: 5}}>{boxes(3, (i) => ({width: 40 + 20 * i, height: 50}))}</D>],
  ['flex-rtl', <D s={{display: 'flex', direction: 'rtl', gap: 4, padding: 5, justifyContent: 'flex-start'}}>{boxes(3, (i) => ({width: 40 + 20 * i, height: 50}))}</D>],
  ['flex-auto-margin', <D s={{display: 'flex', height: 80}}>{boxes(3, (i) => ({width: 40, height: 40, ...(i === 1 ? {margin: 'auto'} : {})}))}</D>],
  ['flex-align-self', <D s={{display: 'flex', height: 120, gap: 5}}>{boxes(4, (i) => ({width: 40, minHeight: 20, alignSelf: ['flex-start', 'center', 'flex-end', 'stretch'][i]}))}</D>],
  ['flex-order', <D s={{display: 'flex', gap: 5}}>{boxes(4, (i) => ({width: 40, height: 40, order: [3, 1, 2, 0][i]}))}</D>],
  ['flex-baseline', <D s={{display: 'flex', alignItems: 'baseline', gap: 8}}><span style={{fontSize: 14}}>small</span><span style={{fontSize: 44}}>Big</span><span style={{fontSize: 24, padding: 10, background: '#cde'}}>mid</span></D>],
  ['flex-text-wrap', <D s={{display: 'flex', gap: 10}}><D s={{width: 60, height: 60, background: '#e4572e', flexShrink: 0}} /><D s={{fontSize: 18}}>{text}</D></D>],
  ['flex-min-width', <D s={{display: 'flex', gap: 10, fontSize: 18}}><D s={{flex: 1, background: '#cde'}}>Incomprehensibilities</D><D s={{flex: 1, background: '#edc'}}>a b</D></D>],
  ['flex-nested', <D s={{display: 'flex', flexDirection: 'column', gap: 6, height: 170}}><D s={{display: 'flex', gap: 6, flex: 1}}>{boxes(2, () => ({flex: 1}))}</D><D s={{display: 'flex', gap: 6, flex: 2}}>{boxes(3, (i) => ({flexGrow: i ? 1 : 2}))}</D></D>],
  ['flex-persian', <D s={{display: 'flex', direction: 'rtl', gap: 12, alignItems: 'center', padding: 10, fontSize: 20}}><D s={{width: 50, height: 50, borderRadius: '50%', background: '#1982c4', flexShrink: 0}} /><D>{fa}</D></D>],
  ['flex-basis', <D s={{display: 'flex', gap: 4, height: 40}}>{boxes(3, (i) => ({flex: `1 1 ${[20, 40, 0][i]}%`}))}</D>],
  ['flex-column-stretch', <D s={{display: 'flex', flexDirection: 'column', gap: 5}}><Box i={0}>one</Box><Box i={1} s={{alignSelf: 'center'}}>two</Box><Box i={2} s={{alignSelf: 'flex-end', maxWidth: 100}}>three words here now</Box></D>],
  ['flex-img', <D s={{display: 'flex', gap: 8, alignItems: 'center'}}><Img src={staticFile('chrome/test.png')} style={{width: 80}} /><Img src={staticFile('chrome/test.png')} style={{height: 80, borderRadius: 16}} /></D>],
  ['inline-flex', <p>before <span style={{display: 'inline-flex', gap: 4, padding: 4, background: '#cde'}}><b>x</b><i>y</i></span> after</p>],
  ['wrap-reverse', <D s={{display: 'flex', flexWrap: 'wrap-reverse', gap: 5, height: 120}}>{boxes(5, () => ({width: 80, height: 30}))}</D>],
  ['grid-fr', <D s={{display: 'grid', gridTemplateColumns: '1fr 2fr 1fr', gap: 6, height: 160}}>{boxes(6, () => ({}))}</D>],
  ['grid-repeat', <D s={{display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gridAutoRows: 40, gap: 5}}>{boxes(7, () => ({}))}</D>],
  ['grid-span', <D s={{display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gridAutoRows: 45, gap: 5}}><Box i={0} s={{gridColumn: 'span 2'}} /><Box i={1} s={{gridRow: 'span 2'}} /><Box i={2} /><Box i={3} /><Box i={4} s={{gridColumn: '1 / -1'}} /></D>],
  ['grid-areas', <D s={{display: 'grid', gridTemplateAreas: '"a a b" "c d b"', gridTemplateColumns: '80px 1fr 60px', gridTemplateRows: '50px 1fr', gap: 6, height: 150}}>{['a', 'b', 'c', 'd'].map((k, i) => <Box key={k} i={i} s={{gridArea: k}}>{k}</Box>)}</D>],
  ['grid-auto-fit', <D s={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(70px, 1fr))', gridAutoRows: 30, gap: 8}}>{boxes(3, () => ({}))}</D>],
  ['grid-auto-fill', <D s={{display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(70px, 1fr))', gridAutoRows: 30, gap: 8}}>{boxes(3, () => ({}))}</D>],
  ['grid-auto-text', <D s={{display: 'grid', gridTemplateColumns: 'auto 1fr auto', gap: 8, fontSize: 18}}><Box i={0}>Name</Box><Box i={1}>{text}</Box><Box i={2}>ok</Box><Box i={3}>A longer one</Box><Box i={4}>b</Box><Box i={5}>c</Box></D>],
  ['grid-place', <D s={{display: 'grid', placeItems: 'center', height: 170, background: '#eee'}}><Box i={0} s={{padding: 12}}>centre</Box></D>],
  ['grid-align', <D s={{display: 'grid', gridTemplateColumns: '1fr 1fr', gridAutoRows: 70, gap: 6}}>{boxes(4, (i) => ({width: 40, height: 30, justifySelf: ['start', 'center', 'end', 'stretch'][i], alignSelf: ['end', 'center', 'start', 'stretch'][i]}))}</D>],
  ['grid-content', <D s={{display: 'grid', gridTemplateColumns: '50px 50px', gridAutoRows: 40, justifyContent: 'space-between', alignContent: 'center', gap: 6, height: 160, background: '#eee'}}>{boxes(4, () => ({}))}</D>],
  ['grid-dense', <D s={{display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gridAutoRows: 34, gridAutoFlow: 'row dense', gap: 4}}>{boxes(7, (i) => (i % 3 === 1 ? {gridColumn: 'span 3'} : {}))}</D>],
  ['grid-rtl', <D s={{display: 'grid', direction: 'rtl', gridTemplateColumns: '2fr 1fr', gridAutoRows: 40, gap: 6, fontSize: 18}}><Box i={0}>یک</Box><Box i={1}>دو</Box><Box i={2}>سه</Box></D>],
  ['grid-col-flow', <D s={{display: 'grid', gridAutoFlow: 'column', gridTemplateRows: '40px 40px', gridAutoColumns: '1fr', gap: 4}}>{boxes(5, () => ({}))}</D>],
  ['block-margins', <D s={{background: '#eef'}}><p>One</p><p>Two</p><h3>Three</h3><D s={{marginTop: 10, padding: 5, background: '#cde'}}>four</D></D>],
  ['block-auto', <D><Box i={1} s={{width: 120, height: 40, margin: '10px auto'}} /><Box i={2} s={{width: '50%', height: 30, marginLeft: 'auto', marginRight: 10}} /></D>],
  ['box-sizing', <D><Box i={0} s={{width: 150, padding: 15, border: '5px solid #000', height: 60}} /><Box i={1} s={{boxSizing: 'border-box', width: 150, padding: 15, border: '5px solid #000', height: 60}} /></D>],
  ['min-max', <D><Box i={0} s={{maxWidth: 100}}>{'some words that wrap'}</Box><Box i={1} s={{minHeight: 40, width: 'fit-content'}}>fit</Box><Box i={2} s={{width: 'max-content', padding: '2px 6px'}}>max content</Box></D>],
  ['aspect', <D s={{display: 'flex', gap: 6, alignItems: 'flex-start'}}><Box i={0} s={{width: 120, aspectRatio: '16 / 9'}} /><Box i={1} s={{height: 60, aspectRatio: '1'}} /></D>],
  ['calc', <D><Box i={0} s={{width: 'calc(100% - 60px)', height: 30}} /><Box i={3} s={{width: 'min(50%, 90px)', height: '2em'}} /><Box i={2} s={{width: '10rem', height: '1.5rem'}} /></D>],
  ['absolute', <D s={{position: 'relative', ...full, background: '#eee'}}><Box i={0} s={{position: 'absolute', right: 10, bottom: 10, width: 50, height: 50}} /><Box i={1} s={{position: 'absolute', inset: '20px 90px 60px 20px'}} /><Box i={2} s={{position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', padding: 6}}>mid</Box></D>],
  ['absolute-in-flex', <D s={{display: 'flex', justifyContent: 'center', alignItems: 'center', ...full, background: '#eee', position: 'relative'}}><Box i={3} s={{position: 'absolute', width: 70, height: 30}} /><Box i={4} s={{width: 120, height: 20}} /></D>],
  ['z-index', <D s={{position: 'relative', ...full}}><Box i={0} s={{position: 'absolute', left: 20, top: 20, width: 90, height: 90, zIndex: 2}} /><Box i={1} s={{position: 'absolute', left: 60, top: 50, width: 90, height: 90, zIndex: 1}} /><Box i={2} s={{position: 'relative', left: 5, top: 5, width: 200, height: 60}} /></D>],
  ['overflow', <D s={{width: 140, height: 80, overflow: 'hidden', borderRadius: 20, border: '4px solid #333', margin: 10}}><Box i={1} s={{width: 200, height: 200}} /></D>],
  ['borders', <D s={{display: 'flex', gap: 10, padding: 8, flexWrap: 'wrap'}}>{[{borderTop: '6px solid red'}, {borderLeft: '6px solid red', borderBottom: '3px solid blue'}, {border: '3px dashed #333'}, {border: '4px dotted #a33'}, {border: '9px double #363'}, {border: '4px solid #36c', borderRadius: '20px 0 20px 0'}, {borderWidth: '2px 10px', borderStyle: 'solid', borderColor: 'orange', borderRadius: 14}].map((s, i) => <D key={i} s={{width: 60, height: 50, ...s} as S} />)}</D>],
  ['shadows', <D s={{display: 'flex', gap: 24, padding: 24}}><Box i={7} s={{width: 60, height: 60, borderRadius: 12, boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.4), 0 4px 6px -4px rgb(0 0 0 / 0.4)'}} /><Box i={7} s={{width: 60, height: 60, boxShadow: 'inset 0 0 12px #000, 0 0 0 4px #17bebb'}} /><D s={{width: 60, height: 60, outline: '3px solid #e4572e', outlineOffset: 4, borderRadius: 8}} /></D>],
  ['backgrounds', <D s={{display: 'flex', gap: 8, flexWrap: 'wrap'}}>{['linear-gradient(to right, red, blue)', 'linear-gradient(to bottom right, #ff0, #0a0)', 'radial-gradient(circle at 30% 30%, #fff, #036)', 'conic-gradient(from 45deg, red, yellow, lime, red)', 'repeating-linear-gradient(45deg, #333 0 8px, #ddd 8px 16px)', 'radial-gradient(#000 20%, transparent 21%) 0 0 / 16px 16px, #fd6', 'linear-gradient(to right in oklab, #00f, #ff0)', 'linear-gradient(#e33, #e33) center / 40px 30px no-repeat, #cde'].map((background, i) => <D key={i} s={{width: 80, height: 70, background}} />)}</D>],
  ['background-image', <D s={{display: 'flex', gap: 8}}>{['cover', 'contain', '40px auto'].map((backgroundSize, i) => <D key={i} s={{width: 100, height: 90, backgroundImage: `url(${staticFile('chrome/test.png')})`, backgroundSize, backgroundPosition: 'center', backgroundColor: '#eee', borderRadius: 10}} />)}</D>],
  ['object-fit', <D s={{display: 'flex', gap: 8}}>{(['cover', 'contain', 'fill', 'none'] as const).map((objectFit) => <Img key={objectFit} src={staticFile('chrome/test.png')} style={{width: 70, height: 110, objectFit, background: '#ccc'}} />)}</D>],
  ['text-lines', <D s={{fontSize: 18, lineHeight: 1.6, width: 260}}>{text} <b>Bold words</b> and <span style={{color: 'red', background: '#ff0', padding: '2px 6px', borderRadius: 6}}>marked ones</span> too.</D>],
  ['text-align', <D s={{fontSize: 16}}><D s={{textAlign: 'center'}}>centre</D><D s={{textAlign: 'right'}}>right</D><D s={{textAlign: 'end', direction: 'rtl'}}>پایان</D><D s={{letterSpacing: '0.2em', textTransform: 'uppercase'}}>spaced</D></D>],
  ['text-decoration', <D s={{fontSize: 24}}><u>under line</u> <s>struck</s><D s={{textDecoration: 'underline 3px red', textUnderlineOffset: 6}}>offset</D></D>],
  ['text-ellipsis', <D s={{fontSize: 18}}><D s={{width: 200, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis'}}>{text}</D><D s={{width: 200, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden'}}>{text}</D><D s={{whiteSpace: 'pre'}}>{'a  b\n  c'}</D></D>],
  ['text-gradient', <D s={{fontSize: 48, fontWeight: 700, background: 'linear-gradient(90deg, #f0f, #0af)', WebkitBackgroundClip: 'text', color: 'transparent', width: 'fit-content'}}>Gradient</D>],
  ['text-sizes', <D s={{fontSize: 20}}>a <small>small</small> <span style={{fontSize: '2em'}}>two</span> x<sup>2</sup> y<sub>1</sub><br />next <code>code</code></D>],
  ['inline-block', <D s={{fontSize: 18}}>{['one', 'two', 'three', 'four'].map((w, i) => <span key={w} style={{display: 'inline-block', margin: '0 4px', padding: '4px 10px', background: colors[i], color: '#fff', borderRadius: 999, transform: i === 2 ? 'rotate(-8deg)' : undefined}}>{w}</span>)} end</D>],
  ['transforms', <D s={{display: 'flex', gap: 30, padding: 30}}><Box i={0} s={{width: 50, height: 50, rotate: '20deg'}} /><Box i={1} s={{width: 50, height: 50, scale: '1.3', translate: '10px 10%'}} /><Box i={2} s={{width: 50, height: 50, transform: 'skewX(20deg) translateY(calc(50% - 5px))', transformOrigin: 'top left'}} /></D>],
  ['opacity-group', <D s={{opacity: 0.5, display: 'flex'}}><Box i={0} s={{width: 80, height: 80}} /><Box i={1} s={{width: 80, height: 80, marginLeft: -40, marginTop: 20}} /></D>],
  ['mask', <D s={{width: 200, height: 100, background: '#1982c4', WebkitMaskImage: 'linear-gradient(to right, transparent, #000)'}} />],
  ['blur', <D s={{position: 'relative', ...full, overflow: 'hidden'}}><Box i={0} s={{position: 'absolute', left: 60, top: 30, width: 100, height: 100, borderRadius: '50%', filter: 'blur(16px)'}} /></D>],
  ['list', <ul style={{fontSize: 18}}><li>one</li><li>two</li></ul>],
  ['svg-in-flex', <D s={{display: 'flex', alignItems: 'center', gap: 10}}><svg width={60} height={60} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} style={{color: '#e4572e'}}><circle cx={12} cy={12} r={9} /><path d="M12 7v5l3 3" /></svg><span>icon</span></D>],
  ['foreign', <svg width={300} height={160} viewBox="0 0 150 80"><rect width={150} height={80} fill="#eee" /><foreignObject x={10} y={10} width={120} height={60}><div style={{display: 'flex', gap: 4, fontSize: 10, background: '#cde'}}><b>a</b><span>words in a drawing that wrap</span></div></foreignObject></svg>],
];
export const PER = 20, COLS = 5, W = 380, H = 268;
export const Sheet: React.FC = () => {
  const page = useCurrentFrame();
  return <AbsoluteFill style={{background: '#fff', display: 'block', fontFamily: 'Vazirmatn', color: '#222'}}>
    {cells.slice(page * PER, (page + 1) * PER).map(([name, it], i) => <div key={name} style={{position: 'absolute', left: (i % COLS) * W + 10, top: Math.floor(i / COLS) * H + 6, width: 360, height: 200, overflow: 'hidden'}}>{it}</div>)}
  </AbsoluteFill>;
};
registerRoot(() => <Composition id="Sheet" component={Sheet} width={1920} height={1080} fps={24} durationInFrames={Math.ceil(cells.length / PER)} />);
