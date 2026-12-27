/** What test/chrome/outputs.mjs makes in every kind of file: many small moving things, soft colours, letters, half transparent parts, sound. */
import React from 'react';
import {AbsoluteFill, Audio, Composition, registerRoot, staticFile, useCurrentFrame} from 'remotion';
import '@fontsource/vazirmatn/700.css';

const Things: React.FC<{clear: boolean}> = ({clear}) => {
  const f = useCurrentFrame();
  return (
    <AbsoluteFill style={{background: clear ? undefined : 'linear-gradient(120deg, #17325f, #d98a5a)'}}>
      <svg width={640} height={360}>
        <defs><radialGradient id="ball"><stop offset={0} stopColor="#fff6c8" /><stop offset={1} stopColor="#e0483c" /></radialGradient></defs>
        {Array.from({length: 140}, (_, i) => <circle key={i} cx={(i * 97 + f * (1 + (i % 5))) % 640} cy={(i * 53) % 360} r={3 + (i % 9)} fill={`hsl(${(i * 47) % 360}, 70%, 55%)`} opacity={0.4 + 0.1 * (i % 7)} />)}
        <circle cx={120 + 8 * f} cy={180} r={70} fill="url(#ball)" />
        <rect x={420} y={60} width={180} height={90} rx={16} fill="#1e90ff" opacity={0.5} />
      </svg>
      <div style={{position: 'absolute', left: 30, top: 270, fontFamily: 'Vazirmatn', fontWeight: 700, fontSize: 42, color: '#fff'}}>Every kind of file {f}</div>
      <Audio src={staticFile('chrome/outputs.wav')} volume={(q) => 0.4 + 0.01 * q} />
    </AbsoluteFill>
  );
};

registerRoot(() => <>{['Full', 'Clear'].map((id) => <Composition key={id} id={id} component={Things} width={640} height={360} fps={30} durationInFrames={45} defaultProps={{clear: id === 'Clear'}} />)}</>);
