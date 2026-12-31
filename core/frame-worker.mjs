/** A thread that turns frames into data for the drawing process. */
import {parentPort} from 'node:worker_threads';
import {pathToFileURL} from 'node:url';
import {murmurs} from './canvas.mjs';
import {setPage} from './dom.mjs';
import {asked, forget} from './react.mjs';
import {forgetRemote, Waiting} from './remote.mjs';
import {settle} from './settle.mjs';
import {choose, clear, drawnBy, fallen, lacking, risky} from './stage.mjs';
import {Frame} from './svg.mjs';

const programs = new Map(), none = [];
let now = null, line = Promise.resolve();
/** Everything that is the same for all frames of a job. `film` is what describe() gave, or lacks the props when they cannot be sent. */
async function begin(job) {
  const {url, film, scale, background, env, timeout, gpu, browser} = job;
  now = null;
  Object.assign(process.env, env);
  forget();
  clear();
  choose(gpu, browser);
  forgetRemote();
  murmurs.clear();
  if (!programs.has(url)) programs.set(url, await import(url));
  const {default: p, CSS_: css = ''} = programs.get(url), run = (make, more) => settle(make, {loaded: p.loaded, ms: timeout, ...more});
  if (p.begin) await p.begin(film.props ? film : {...(await p.describe(run)), ...film}, run);
  const width = film?.width ?? p.width, height = film?.height ?? p.height;
  if (p.view) p.view({width, height, scale});
  now = {job, p, css, scale, background, width, height, timeout, fonts: p.page ? p.page.fonts : () => none};
  setPage({width, height, scale, dir: p.publicDir, css, faces: now.fonts});
}
async function draw(m) {
  const {id, frame, room, blind, dry, picture} = m;
  const {p, css, scale, background, width, height, timeout, fonts} = now, t = performance.now(), lists = [p.heard, p.needs, p.left].filter(Boolean);
  if (p.loaded) await p.loaded(timeout);
  const at = (f) => settle(() => p.draw(f), {loaded: p.loaded, ms: timeout, again: () => lists.forEach((q) => (q.length = 0))});
  let tree = await at(frame);
  // there and back, so that everything is drawn anew
  if (p.unseen?.() && p.last() > 0) {
    await at(frame < p.last() ? frame + 1 : frame - 1);
    tree = await at(frame);
    p.unseen();
  }
  // the graphics card has given up: once more, by the processor
  if (fallen() !== null) {
    await begin({...now.job, gpu: 'off'});
    return draw(m);
  }
  const t1 = performance.now(), sounds = (p.heard || none).slice(), sheets = p.page ? p.page.left() : '', needs = [...new Set([...asked, ...(p.needs || none), ...lacking()])], left = p.left || none;
  if (blind) return {id, sounds, needs};
  // a picture of the whole frame that something else has drawn
  if (picture) tree = [{t: 'img', p: {src: pathToFileURL(picture).href, style: {position: 'absolute', left: 0, top: 0, width, height}}, c: []}];
  // the data goes into a buffer that comes back from the main thread, when it fits
  const into = (n) => (room && room.byteLength >= n && room.byteLength <= 4 * n + 2 ** 22 ? new Uint8Array(room, 0, n) : new Uint8Array(Math.ceil(n * 1.2)).subarray(0, n));
  for (;;) {
    let r;
    try {
      r = new Frame(width, height, scale, p.publicDir).render(tree, background, into, picture ? '' : [css, sheets].filter(Boolean).join('\n'), picture ? none : fonts());
    } catch (e) {
      if (!(e instanceof Waiting)) throw e;
      r = {waits: [e.ready]};
    }
    // what lies in the network is drawn when it is here
    if (r.waits.length) {
      await Promise.all(r.waits);
      continue;
    }
    if (fallen() !== null) {
      await begin({...now.job, gpu: 'off'});
      return draw(m);
    }
    const {head, blob, warnings} = r, all = picture ? warnings : [...new Set([...left, ...murmurs, ...warnings])];
    return dry ? {id, sounds, needs, warnings: all} : {id, head, blob, warnings: all, sounds, needs, by: drawnBy(), ms: [t1 - t, performance.now() - t1]};
  }
}
// one after the other: a frame may have to wait for something that it loads
parentPort.on('message', (m) => {
  line = line.then(async () => {
    try {
      if (m.begin) await begin(m.begin);
      const r = await draw(m).catch(async (e) => {
        if (!now || !risky()) throw e;
        await begin({...now.job, gpu: 'off'});
        return draw(m);
      });
      parentPort.postMessage(r, r.blob ? [r.blob.buffer] : []);
    } catch (e) {
      parentPort.postMessage({id: m.id, error: e.stack || String(e)});
    }
  });
});
