/** Class names of Tailwind 4 and rules of plain CSS, in Chrome and in this renderer. tailwind.css is what Tailwind makes of this file. */
import React from 'react';
import {AbsoluteFill, Composition, registerRoot, useCurrentFrame} from 'remotion';
import '@fontsource/vazirmatn/400.css';
import '@fontsource/vazirmatn/500.css';
import '@fontsource/vazirmatn/700.css';
import './tailwind.css';
import './plain.css';

const Icon = () => <svg className="size-6 text-rose-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path d="M5 12h14M12 5v14" /></svg>;
export const cells: [string, React.ReactNode][] = [
  ['centre', <AbsoluteFill className="items-center justify-center bg-slate-900"><h1 className="text-4xl font-bold text-white">Hello</h1></AbsoluteFill>],
  ['card', <div className="m-4 rounded-xl bg-white p-6 shadow-lg ring-1 ring-black/5"><h2 className="text-xl font-medium text-black">A card</h2><p className="mt-2 text-gray-500">With a line of text that is long enough to wrap.</p></div>],
  ['row', <div className="flex items-center justify-between gap-4 bg-indigo-100 px-5 py-3"><span className="rounded-full bg-indigo-600 px-3 py-1 text-sm text-white">New</span><span className="flex-1 truncate">A title that is much too long for its place here</span><Icon /></div>],
  ['grid', <div className="grid grid-cols-3 gap-2">{['bg-red-400', 'bg-orange-400', 'bg-amber-400', 'bg-lime-500', 'bg-emerald-500', 'bg-sky-500'].map((c) => <div key={c} className={`h-16 rounded ${c}`} />)}</div>],
  ['grid-span', <div className="grid h-44 grid-cols-4 grid-rows-2 gap-3"><div className="col-span-2 row-span-2 bg-violet-500" /><div className="col-span-2 bg-pink-500" /><div className="bg-teal-500" /><div className="bg-zinc-700" /></div>],
  ['gradient', <div className="h-40 bg-gradient-to-r from-cyan-500 to-blue-500" />],
  ['gradient-via', <div className="h-40 rounded-2xl bg-linear-to-br from-pink-500 via-red-500 to-yellow-500" />],
  ['gradient-text', <span className="bg-gradient-to-r from-green-400 to-blue-600 bg-clip-text text-5xl font-bold text-transparent">Gradient</span>],
  ['space-y', <div className="space-y-3">{[1, 2, 3].map((i) => <div key={i} className="h-8 bg-blue-300" />)}</div>],
  ['space-x', <div className="flex space-x-4">{[1, 2, 3].map((i) => <div key={i} className="size-12 bg-blue-300" />)}</div>],
  ['divide', <div className="divide-y-2 divide-dashed divide-gray-400 border-2 border-gray-700">{[1, 2, 3].map((i) => <div key={i} className="p-2">row {i}</div>)}</div>],
  ['borders', <div className="flex gap-3 p-2"><div className="size-16 border-4 border-t-red-500 border-r-green-500 border-b-blue-500 border-l-yellow-500" /><div className="size-16 rounded-lg border-2 border-dashed border-gray-500" /><div className="size-16 rounded-tl-3xl rounded-br-3xl border-2 border-black" /></div>],
  ['shadows', <div className="flex gap-6 p-4"><div className="size-16 bg-white shadow-sm" /><div className="size-16 bg-white shadow-xl" /><div className="size-16 bg-white shadow-2xl shadow-blue-500" /><div className="size-16 bg-white inset-shadow-sm ring-4 ring-red-300" /></div>],
  ['transform', <div className="flex gap-10 p-8"><div className="size-12 rotate-12 bg-red-500" /><div className="size-12 scale-125 bg-green-500" /><div className="size-12 translate-x-2 translate-y-1/2 bg-blue-500" /><div className="size-12 skew-x-12 bg-amber-500" /></div>],
  ['absolute', <div className="relative h-44 bg-gray-200"><div className="absolute inset-4 bg-gray-400" /><div className="absolute right-0 bottom-0 size-10 bg-black" /><div className="absolute top-1/2 left-1/2 size-14 -translate-x-1/2 -translate-y-1/2 bg-white" /></div>],
  ['opacity', <div className="flex"><div className="size-20 bg-red-500/50" /><div className="-ml-8 size-20 bg-blue-500 opacity-50" /><div className="size-20 bg-black/20" /></div>],
  ['filters', <div className="flex gap-6 p-4"><div className="size-16 rounded-full bg-red-500 blur-sm" /><div className="size-16 bg-green-500 brightness-50" /><div className="size-16 rounded-full bg-blue-500 drop-shadow-lg" /><div className="size-16 bg-orange-500 grayscale" /></div>],
  ['before-after', <div className="p-4 before:mr-2 before:text-red-500 before:content-['*'] after:ml-2 after:inline-block after:size-4 after:bg-blue-500">quoted</div>],
  ['variants', <ul className="p-2">{['a', 'b', 'c', 'd'].map((k) => <li key={k} className="px-2 py-1 first:font-bold last:text-red-500 odd:bg-gray-200 hover:bg-red-500 md:tracking-widest">{k} item</li>)}</ul>],
  ['important', <div className="!p-6 p-1 bg-red-300 bg-green-300!" style={{backgroundColor: 'blue'}}>x</div>],
  ['arbitrary', <div className="grid h-40 grid-cols-[80px_1fr_40px] gap-[7px]"><div className="bg-[#1da1f2]" /><div className="bg-[rgb(200,100,50)]" /><div className="rounded-[13px] bg-[oklch(0.7_0.2_150)]" /></div>],
  ['text', <div><p className="text-xs">xs</p><p className="text-lg leading-loose tracking-wide">lg loose</p><p className="text-right text-2xl uppercase">right</p><p className="line-clamp-2 text-sm">A long line that needs more than two rows of room to be shown, so that the rest is cut off at the end of the second one, really.</p></div>],
  ['underline', <p className="text-2xl"><a className="underline decoration-sky-500 decoration-2 underline-offset-4">link</a> <s className="line-through">old</s></p>],
  ['persian', <div dir="rtl" className="flex items-center gap-4 rounded-lg bg-slate-100 p-4"><div className="size-14 shrink-0 rounded-full bg-slate-400" /><div><h3 className="text-lg font-bold">زمین می‌چرخد</h3><p className="mt-1 text-sm text-slate-600">در هر ثانیه ۴۶۵ متر</p></div></div>],
  ['badge', <button className="m-3 inline-flex items-center gap-2 rounded-md bg-black px-4 py-2 text-white"><Icon />Subscribe</button>],
  ['mix', <div className="h-24 bg-linear-to-r/oklch from-red-500 to-blue-500" />],
  ['radial', <div className="flex gap-4"><div className="size-32 bg-radial from-white to-sky-700" /><div className="size-32 bg-conic from-red-500 via-lime-400 to-red-500" /></div>],
  ['mask', <div className="h-28 bg-emerald-600 mask-r-from-40%" />],
  ['order', <div className="flex gap-2"><div className="order-3 size-12 bg-red-500" /><div className="order-1 size-12 bg-green-500" /><div className="order-2 size-12 bg-blue-500" /></div>],
  ['basis', <div className="flex h-20 gap-1"><div className="basis-1/4 bg-red-500" /><div className="grow bg-green-500" /><div className="w-1/3 shrink-0 bg-blue-500" /></div>],
  ['aspect', <div className="aspect-video w-52 bg-gray-600" />],
  ['svg-classes', <svg className="h-32 w-full" viewBox="0 0 200 100"><circle className="fill-red-500 stroke-black stroke-2" cx={50} cy={50} r={30} /><rect className="fill-none stroke-sky-600" strokeWidth={4} x={100} y={20} width={60} height={60} /></svg>],
  ['group', <div className="group rounded border p-3" data-state="open"><p className="data-[state=open]:text-red-500">a</p><p className="group-data-[state=open]:font-bold group-data-[state=open]:text-green-600">b</p></div>],
  ['plain-nesting', <div className="panel"><p>one <em>two</em></p><p className="x">three</p><p>four</p></div>],
  ['plain-order', <div className="order"><p className="b a">red wins</p><p id="one" className="a">id wins</p></div>],
  ['plain-vars', <div className="vars" style={{'--gap': '12px'} as React.CSSProperties}><i /><i /><i className="last" /></div>],
  ['plain-siblings', <div className="sib"><b>1</b><i>2</i><i>3</i><b>4</b><i>5</i></div>],
  ['plain-attr', <div className="attr"><p title="note">note</p><p data-kind="big one">kind</p></div>],
  ['plain-media', <div className="wide">wide pictures only</div>],
  ['style-element', <div><style>{'.local { color: #c00; font-size: 30px } .local > b { color: #00c }'}</style><p className="local">red <b>blue</b></p></div>],
];
export const PER = 20, COLS = 5, W = 380, H = 268;
const Sheet: React.FC = () => {
  const page = useCurrentFrame();
  return <AbsoluteFill className="block bg-white font-[Vazirmatn] text-gray-900">
    {cells.slice(page * PER, (page + 1) * PER).map(([name, it], i) => <div key={name} style={{position: 'absolute', left: (i % COLS) * W + 10, top: Math.floor(i / COLS) * H + 6, width: 360, height: 200, overflow: 'hidden'}}>{it}</div>)}
  </AbsoluteFill>;
};
registerRoot(() => <Composition id="Sheet" component={Sheet} width={1920} height={1080} fps={24} durationInFrames={Math.ceil(cells.length / PER)} />);
