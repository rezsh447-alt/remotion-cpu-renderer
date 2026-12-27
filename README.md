# remotion-cpu-renderer

Renders [Remotion](https://www.remotion.dev) compositions on the processor, **without a browser**: it runs your React code, draws the
SVG itself and pipes the frames to FFmpeg. No Chrome, no graphics card.

It is for films that are **drawn**: SVG, absolutely placed boxes, text. It is *not* a drop-in replacement for every Remotion
project: see [what it does not draw](#what-it-does-not-draw) first. Unofficial, not made or endorsed by Remotion.

## How fast

One animated film of 6:29 (SVG, 1920x1080, 9340 frames) on a 10-core laptop processor:

| | this renderer | Remotion 4 |
|---|---|---|
| all cores | 3:20 (whole film rendered) | about 33 min (from samples) |
| two cores only | about 10 min (from samples) | about 28 min (from samples) |

Your film will differ: measure it.

## Install

You need Node 22.15 or later, React 19, [FFmpeg](https://ffmpeg.org) on the PATH, and [Rust](https://rustup.rs): the drawing
program (one file, no dependencies) is compiled once, at the first render. On Windows without Visual Studio run
`rustup toolchain install stable-x86_64-pc-windows-gnu` first. An x64 processor needs AVX2 (Intel Core since the 4th generation, AMD
Ryzen).

In your Remotion project:

```
npm install github:rezsh447-alt/remotion-cpu-renderer
```

## Use

```
npx remotion-cpu-renderer list
npx remotion-cpu-renderer film MyComposition out/film.mp4
npx remotion-cpu-renderer stills MyComposition out/stills 0,60,120
```

`--entry=<file>` names the file that calls `registerRoot()` if it is not `src/index.ts` or the like. `--props`, `--scale`, `--frames`,
`--quality`, `--sound`, `--silent` and `--threads` are explained by `npx remotion-cpu-renderer --help`.

A film is made in pieces of 480 frames: started again with the same words after a stop, it goes on where it was. It gets the sound
file that it plays with `<Audio>`, if that is one file at its own volume and speed; anything more has to be mixed first (`--sound=mix.wav`).

From code:

```js
import {film, Studio} from 'remotion-cpu-renderer';

const studio = new Studio();
await film(studio, 'MyComposition', 'out/film.mp4', {props: {title: 'Hello'}});
await studio.close();
```

## What it draws

- SVG: shapes, paths, strokes and dashes, gradients, patterns, clips, masks, `<use>`, blend modes and most filters.
- HTML: absolutely placed boxes with backgrounds, borders, rounded corners, shadows, opacity and 2D transforms, and lines of text.
- Text in the `@fontsource` fonts that the film imports, left to right and right to left (Persian, Arabic), and a few fonts of Windows.
- Of Remotion: `useCurrentFrame`, `useVideoConfig`, `interpolate`, `spring`, `Easing`, `random`, `AbsoluteFill`, `Sequence`, `Series`, `Loop`,
  `Freeze`, `Img`, `staticFile`, `Audio`, `Still`, `Folder`, default props and `calculateMetadata`.

## What it does not draw

- Flex and grid layout, style sheets and class names (so no Tailwind), 3D transforms, canvas, WebGL.
- Video inside a film (`Video`, `OffthreadVideo`), GIFs, Lottie.
- Effects: `useEffect` and state changes do not run. A frame has to follow from its number alone.
- Emoji in colour.

What is left out is **said** at the end of a render with the frame where it was first met (`! display: flex ...`), so read those lines
and look at a few stills before you trust a film. Letters and soft edges differ from Chrome's by a hair.

## State

Tested on Windows 11. It should work on Linux and macOS but nobody has tried it there; reports are welcome.

`npm test` runs the tests, `npm run example` renders [example/index.tsx](example/index.tsx).

## How it works

1. `core/bundle.mjs` packs a composition with esbuild and puts a small stand-in where `remotion` was; the functions of time stay
   Remotion's own.
2. `core/frame-worker.mjs`, on several threads, runs the components (`react.mjs`) and turns the elements into edges, paints and filter
   steps (`svg.mjs`, `geom.mjs`, `text.mjs`, `raster.mjs`).
3. `native/worker.rs` draws them in tiles of 32 x 16 pixels on all cores and feeds FFmpeg (x264).

## License

[Apache 2.0](LICENSE), see [NOTICE](NOTICE). Remotion is used from your own project and has
[its own license](https://www.remotion.dev/license): companies above a certain size need a paid one.
