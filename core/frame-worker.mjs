/** A thread that turns frames into data for the drawing process. */
import {parentPort} from 'node:worker_threads';
import {evaluate, forget} from './react.mjs';
import {Frame} from './svg.mjs';
import {useFonts} from './text.mjs';

const programs = new Map();
let count = 0;
parentPort.on('message', async ({id, url, frame, scale, background, room}) => {
  try {
    if (!programs.has(url)) programs.set(url, await import(url));
    const {default: p, FONTS_, CSS_} = programs.get(url), t = performance.now();
    if (p.heard) p.heard.length = 0;
    useFonts(FONTS_);
    if (++count % 48 === 0) forget();
    const tree = evaluate(typeof frame === 'number' ? p.draw(frame) : p.draw(frame.f, frame)), t1 = performance.now();
    // the data goes into a buffer that comes back from the main thread, when it fits
    const into = (n) => (room && room.byteLength >= n && room.byteLength <= 4 * n + 2 ** 22 ? new Uint8Array(room, 0, n) : new Uint8Array(Math.ceil(n * 1.2)).subarray(0, n));
    const {head, blob, warnings} = new Frame(p.width, p.height, scale, p.publicDir).render(tree, background, into, CSS_);
    parentPort.postMessage({id, head, blob, warnings, sounds: p.heard ? p.heard.slice() : [], ms: [t1 - t, performance.now() - t1]}, [blob.buffer]);
  } catch (e) {
    parentPort.postMessage({id, error: e.stack || String(e)});
  }
});
