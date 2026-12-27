# remotion-cpu-renderer

Renders [Remotion](https://www.remotion.dev) compositions on the processor, **without a browser**: it runs your React code, lays the
page out and draws it itself, mixes the sound and hands both to FFmpeg. No Chrome, no graphics card. The commands, the options and
the kinds of files are those of `npx remotion render`.

What it cannot draw (3D, canvas, WebGL ...) it leaves to the Remotion of your own project, frame by frame, so a film comes out
whole. Unofficial, not made or endorsed by Remotion.

## How fast

One animated film of 6:29 (SVG, 1920x1080, 9340 frames) on a 10-core laptop processor:

| | this renderer | Remotion 4 |
|---|---|---|
| all cores | 3:20 (whole film rendered) | about 33 min (from samples) |
| two cores only | about 10 min (from samples) | about 28 min (from samples) |

Your film will differ: measure it. Frames that Remotion draws take as long as Remotion takes.

## Install

You need Node 22.15 or later, React 18 or 19, [FFmpeg](https://ffmpeg.org) with ffprobe on the PATH, and
[Rust](https://rustup.rs): the drawing program (one file, no dependencies) is compiled once, at the first render. On Windows without
Visual Studio run `rustup toolchain install stable-x86_64-pc-windows-gnu` first. An x64 processor needs AVX2 (Intel Core since the
4th generation, AMD Ryzen).

In your Remotion project:

```
npm install github:rezsh447-alt/remotion-cpu-renderer
```

## Use

```
npx remotion-cpu-renderer compositions
npx remotion-cpu-renderer render MyComposition out/film.mp4
npx remotion-cpu-renderer still MyComposition out/picture.png --frame=60
npx remotion-cpu-renderer render MyComposition out/pictures --sequence
```

The flags are Remotion's (`--codec`, `--crf`, `--props`, `--frames`, `--scale`, `--muted` ...), and the settings of
`remotion.config.ts` are followed; `npx remotion-cpu-renderer --help` lists them. A film is made in pieces of 480 frames: started again
with the same words after a stop, it goes on where it was.

From code, with the functions of `@remotion/renderer`:

```js
import {bundle, renderMedia, selectComposition} from 'remotion-cpu-renderer';

const serveUrl = await bundle({entryPoint: './src/index.ts'});
const composition = await selectComposition({serveUrl, id: 'MyComposition', inputProps: {title: 'Hello'}});
await renderMedia({serveUrl, composition, codec: 'h264', outputLocation: 'out/film.mp4', inputProps: {title: 'Hello'}});
```

`renderStill`, `renderFrames`, `getCompositions` and `makeCancelSignal` are there too.

## What comes out

H.264, H.265, VP8, VP9, AV1 and ProRes in `.mp4`, `.mov`, `.mkv`, `.webm`, `.ts`, `.hevc` and `.mxf`, transparent where the format can be;
GIF; MP3, AAC, WAV and M4A alone; PNG, JPEG, WebP and PDF pictures, one or many. Each kind was made with Remotion as well and compared:
the same streams, sizes, lengths and tags. Three things differ on purpose:

- Colours are BT.709 with tags unless `--color-space` says otherwise. Remotion 4 writes BT.601 without tags.
- With `--every-nth-frame` the sound keeps its full length.
- A PDF holds a picture of the frame, unless Remotion can help: then it holds real letters.

## What it draws

- **SVG**: shapes, strokes and dashes, gradients, patterns, clips, masks, `<use>`, `<foreignObject>`, blend modes and filters.
- **HTML**: blocks, flex, grid, text with inline elements, justified and balanced lines, line clamps, lists, backgrounds, borders,
  shadows, `clip-path`, masks, `filter`, `backdrop-filter`, blending and 2D transforms.
- **Style sheets**: imported `.css` files, `<style>`, class names, variables, media queries, layers; Tailwind 3 and 4 through your own package.
- **Text**: `@font-face`, `FontFace`, `@fontsource`, fonts of the computer; variable fonts; left to right and right to left; decorations as Chrome draws them.
- **React**: state, effects, refs, context, class components, Suspense, `lazy`, error boundaries, portals, `delayRender()`, and measuring
  (`getBoundingClientRect`, `offsetWidth`, `getBBox`, `getTotalLength`, `ResizeObserver`, `measureText`).
- **Video and sound**: `Video`, `OffthreadVideo`, `Audio`, those of `@remotion/media`, with trimming, speed, pitch, volume over time, loops,
  transparent, turned and HDR (HLG) videos; `useAudioData()` and `visualizeAudio()`.
- **Files from the network**: pictures, videos, sounds, fonts and style sheets.

## What Remotion draws for it

3D transforms with perspective, `<canvas>`, WebGL (three, Skia), Lottie, GIFs that move, columns, floats, vertical writing, and
whatever else asks for a real page. For that `@remotion/bundler`, `@remotion/renderer` and Remotion's browser have to be in your project already
(they are, if `npx remotion render` works); nothing is downloaded. The renderer says which frames those are and why. If there is no browser,
or with `--browser-help=never`, it leaves such things out and reports each with the frame where it was first met: read those lines.

## How near it is to Chrome

The sheets in [test/chrome](test/chrome) hold about 220 small cases that are drawn by both and compared pixel by pixel. What stays different:

- The edges of letters in fonts that are installed in Windows. Chrome hints them and may colour their edges (ClearType); here they are smooth.
  Widths and places are the same, except Cambria in small sizes. Fonts of apps from the Microsoft Store are not found.
- Letters in a picture that is being enlarged or moved slide smoothly; in Chrome they jump from pixel to pixel.
- Emoji in colour are drawn by Remotion's browser.
- HDR videos in PQ (HDR10): Remotion 4 shows them without tone mapping, pale and grey; here they get the tones that HLG videos get in both.

## State

Tested on Windows 11 with Remotion 4.0.548, React 18.3 and 19.3. It should work on Linux and macOS, but nobody has tried it there; reports are welcome.

`npm test` runs the tests, `npm run example` renders [example/index.tsx](example/index.tsx), and
`REMOTION_IN=<a project with Remotion> node test/chrome/check.mjs` draws the sheets beside Chrome.

## How it works

1. `core/bundle.mjs` packs a composition with esbuild and puts small stand-ins where `remotion` and the browser were; the functions of
   time stay Remotion's own.
2. `core/frame-worker.mjs`, on several threads, runs the components until they come to rest (`react.mjs`, `settle.mjs`), works out styles and places
   (`css.mjs`, `layout.mjs`, `text.mjs`) and turns the result into edges, paints and filter steps (`svg.mjs`, `html.mjs`, `raster.mjs`).
3. `native/worker.rs` draws them in tiles of 32 x 16 pixels on all cores and feeds FFmpeg.
4. `core/sound.mjs` mixes the sounds; `core/browser.mjs` asks Remotion for the frames that are left.

## License

[Apache 2.0](LICENSE), see [NOTICE](NOTICE). Remotion is used from your own project and has
[its own license](https://www.remotion.dev/license): companies above a certain size need a paid one.
