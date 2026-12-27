/** Pieces of real video, in Remotion and in this renderer: the same frame, the same place, the same colours. */
import React from 'react';
import {AbsoluteFill, Composition, Freeze, Html5Video, Loop, OffthreadVideo, registerRoot, Sequence, Series, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {Video} from '@remotion/media';

const plain = staticFile('chrome/plain30.mp4'), hd = staticFile('chrome/hd25.mp4'), clear = staticFile('chrome/clear.webm'), loose = staticFile('chrome/loose.mp4'), turned = staticFile('chrome/turned.mp4'), wide = {width: 356, height: 200};
const at = (f: number, it: React.ReactNode) => <Freeze frame={f}>{it}</Freeze>;
const Length = () => <b>{useVideoConfig().durationInFrames} {useCurrentFrame()}</b>;
export const cells: [string, React.ReactNode][] = [
  ['first', at(0, <OffthreadVideo src={plain} style={wide} />)],
  ...[1, 2, 3, 5, 7, 11, 40, 71].map((f): [string, React.ReactNode] => [`plain-${f}`, at(f, <OffthreadVideo src={plain} style={wide} />)]),
  ...[1, 13, 24, 47, 95].map((f): [string, React.ReactNode] => [`hd-${f}`, at(f, <OffthreadVideo src={hd} style={wide} />)]),
  ['past-end', at(120, <OffthreadVideo src={plain} style={wide} />)],
  ['trim', at(10, <OffthreadVideo src={plain} trimBefore={30} trimAfter={60} style={wide} />)],
  ['trim-over', at(30, <OffthreadVideo src={plain} trimBefore={30} trimAfter={60} style={wide} />)],
  ['start-from', at(4, <Html5Video src={plain} startFrom={12} endAt={40} style={wide} />)],
  ['fast', at(20, <OffthreadVideo src={plain} playbackRate={2} trimBefore={6} style={wide} />)],
  ['slow', at(21, <OffthreadVideo src={plain} playbackRate={0.5} style={wide} />)],
  ['sequence', <Sequence from={-33}><OffthreadVideo src={plain} style={wide} /></Sequence>],
  ['sequence-rate', <Sequence from={-20} playbackRate={2} trimBefore={5}><OffthreadVideo src={plain} style={wide} /><Length /></Sequence>],
  ['series', at(25, <Series><Series.Sequence durationInFrames={10}><i>a</i></Series.Sequence><Series.Sequence durationInFrames={40}><OffthreadVideo src={plain} style={wide} /><Length /></Series.Sequence></Series>)],
  ['loop', at(50, <Loop durationInFrames={20}><OffthreadVideo src={plain} style={wide} /><Length /></Loop>)],
  ['media', at(17, <Video src={plain} style={wide} />)],
  ['media-trim', at(17, <Video src={hd} trimBefore={24} style={wide} />)],
  ['media-loop', at(50, <Video src={plain} loop trimBefore={12} trimAfter={36} style={wide} />)],
  ['media-fit', at(17, <Video src={plain} objectFit="cover" style={{width: 200, height: 200}} />)],
  ['contain', at(17, <OffthreadVideo src={plain} style={{width: 200, height: 200, background: '#333'}} />)],
  ['cover-round', at(17, <OffthreadVideo src={plain} style={{width: 200, height: 200, objectFit: 'cover', borderRadius: '50%'}} />)],
  ['natural', at(17, <OffthreadVideo src={plain} />)],
  ['width-only', at(17, <OffthreadVideo src={plain} style={{width: 300}} />)],
  ['flex', at(17, <div style={{display: 'flex', gap: 10}}><OffthreadVideo src={plain} style={{width: '50%'}} /><OffthreadVideo src={hd} style={{flex: 1, minWidth: 0}} /></div>)],
  ['turned', at(17, <OffthreadVideo src={turned} style={{height: 200}} />)],
  ['clear', at(17, <div style={{background: '#08f', height: 180}}><OffthreadVideo transparent src={clear} /></div>)],
  ['media-clear', at(17, <div style={{background: '#08f', height: 180}}><Video src={clear} /></div>)],
  ['loose', at(17, <OffthreadVideo src={loose} style={wide} />)],
  ['media-loose', at(17, <Video src={loose} style={wide} />)],
  ['hlg', at(17, <OffthreadVideo src={staticFile('chrome/hlg.mp4')} style={wide} />)],
  ['pq', at(17, <OffthreadVideo src={staticFile('chrome/pq.mp4')} style={wide} />)],
  ['effects', at(17, <OffthreadVideo src={plain} style={{...wide, opacity: 0.6, transform: 'rotate(4deg) scale(0.8)', filter: 'grayscale(1)'}} />)],
];
export const PER = 20, COLS = 5, W = 380, H = 268;
const Sheet: React.FC = () => {
  const page = useCurrentFrame();
  return <AbsoluteFill style={{display: 'block', background: '#fff', fontFamily: 'Arial'}}>
    {cells.slice(page * PER, (page + 1) * PER).map(([name, it], i) => <div key={name} style={{position: 'absolute', left: (i % COLS) * W + 10, top: Math.floor(i / COLS) * H + 6, width: 360, height: 200, overflow: 'hidden'}}>{it}</div>)}
  </AbsoluteFill>;
};
registerRoot(() => <Composition id="Sheet" component={Sheet} width={1920} height={1080} fps={24} durationInFrames={200} />);
