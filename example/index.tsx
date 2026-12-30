import React from 'react';
import {AbsoluteFill, Composition, Easing, interpolate, registerRoot, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import '@fontsource/vazirmatn/700.css';

const Example: React.FC<{title: string}> = ({title}) => {
  const frame = useCurrentFrame(), {fps} = useVideoConfig();
  const rise = spring({frame, fps, config: {damping: 14}});
  const fade = interpolate(frame, [20, 45], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.ease)});
  return (
    <AbsoluteFill style={{background: 'linear-gradient(#12204a, #3b6fb5)'}}>
      <svg width={1280} height={720} viewBox="0 0 1280 720">
        <defs>
          <radialGradient id="sun"><stop offset={0} stopColor="#fff3b0" /><stop offset={1} stopColor="#ffb347" /></radialGradient>
          <filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation={24} /></filter>
        </defs>
        <circle cx={640} cy={620 - 300 * rise} r={110} fill="#ffc766" opacity={0.6} filter="url(#glow)" />
        <circle cx={640} cy={620 - 300 * rise} r={90} fill="url(#sun)" />
        {Array.from({length: 12}, (_, i) => (
          <rect key={i} x={-5} y={-150} width={10} height={36} rx={5} fill="#ffd98a" transform={`translate(640 ${620 - 300 * rise}) rotate(${i * 30 + frame})`} />
        ))}
        <path d={`M0 560 Q320 ${500 + 12 * Math.sin(frame / 12)} 640 560 T1280 560 V720 H0Z`} fill="#0d1836" />
      </svg>
      <div style={{position: 'absolute', left: 0, top: 590, width: 1280, textAlign: 'center', fontFamily: 'Vazirmatn', fontWeight: 700, fontSize: 56, color: '#fff', opacity: fade}}>{title}</div>
    </AbsoluteFill>
  );
};

/** A cube and a card that turns over, in the perspective of CSS. */
const Space: React.FC = () => {
  const frame = useCurrentFrame(), {fps} = useVideoConfig(), size = 260, rise = spring({frame, fps, config: {damping: 14}});
  const face: React.CSSProperties = {position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 72, border: '3px solid white', boxSizing: 'border-box'};
  const side: React.CSSProperties = {position: 'absolute', inset: 0, borderRadius: 28, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 48, backfaceVisibility: 'hidden', boxShadow: '0 20px 40px rgba(0, 0, 0, 0.4)'};
  return (
    <AbsoluteFill style={{background: 'linear-gradient(#141a35, #37508f)', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-evenly', perspective: 1100, color: 'white', fontFamily: 'Vazirmatn', fontWeight: 700}}>
      <div style={{position: 'relative', width: size, height: size, transformStyle: 'preserve-3d', transform: `scale(${rise}) rotateX(-22deg) rotateY(${frame * 3}deg)`}}>
        {['rotateY(0deg)', 'rotateY(90deg)', 'rotateY(180deg)', 'rotateY(270deg)', 'rotateX(90deg)', 'rotateX(-90deg)'].map((turn, i) => (
          <div key={turn} style={{...face, background: `hsla(${200 + i * 30}, 75%, 55%, 0.85)`, transform: `${turn} translateZ(${size / 2}px)`}}>{i + 1}</div>
        ))}
      </div>
      <div style={{position: 'relative', width: 420, height: 260, transformStyle: 'preserve-3d', transform: `rotateY(${interpolate(frame, [30, 60], [0, 180], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.cubic)})}deg)`}}>
        <div style={{...side, background: 'linear-gradient(135deg, #ff7a59, #ff2e88)'}}>Front</div>
        <div style={{...side, background: 'linear-gradient(135deg, #24c6dc, #514a9d)', transform: 'rotateY(180deg)'}}>Back</div>
      </div>
    </AbsoluteFill>
  );
};

registerRoot(() => (
  <>
    <Composition id="Example" component={Example} width={1280} height={720} fps={30} durationInFrames={90} defaultProps={{title: 'Drawn without a browser'}} />
    <Composition id="Space" component={Space} width={1280} height={720} fps={30} durationInFrames={90} />
  </>
));
