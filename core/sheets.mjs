/** Style sheets as they are written: with what they import put in, and their files named in full. */
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {local, remote, Waiting} from './remote.mjs';

const IMPORT = /@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?\s*(?:layer\(([^)]*)\)|(layer)(?=[\s;]))?([^;]*);/g, URLS = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s][^)]*?))\s*\)/gi;

/** The files that a sheet names, as addresses that hold everywhere. `base`: the folder or the address that the sheet comes from. */
export const grounded = (css, base) => css.replace(URLS, (all, a, b, c) => {
  const u = a ?? b ?? c;
  if (!u || /^([a-z][a-z\d+.-]+:|\/|#|var\()/i.test(u)) return u?.startsWith('/') && remote(base) ? `url("${new URL(u, base)}")` : all;
  if (remote(base)) return `url("${new URL(u, base)}")`;
  const [, name, tail] = u.match(/^([^?#]*)([\s\S]*)$/);
  return `url("${pathToFileURL(path.resolve(base, /%[\da-f]{2}/i.test(name) ? decodeURIComponent(name) : name)).href}${tail}")`;
});
/** A sheet with those that it imports in it. Throws a Waiting while one of them is on its way from the network. */
export function gathered(css, base, depth = 0) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  if (!/@import\b/.test(text)) return grounded(css, base);
  return grounded(text.replace(IMPORT, (all, id, layer, bare, rest) => {
    if (depth > 20) return '';
    let text;
    if (remote(id) || remote(base)) {
      const at = new URL(id, remote(base) ? base : 'https://x').href;
      text = gathered(fs.readFileSync(local(at), 'utf8'), at, depth + 1);
    } else {
      const file = id.startsWith('file:') ? fileURLToPath(id) : id.startsWith('.') || fs.existsSync(path.join(base, id)) ? path.join(base, id) : createRequire(path.join(base, 'x.js')).resolve(id);
      text = gathered(fs.readFileSync(file, 'utf8'), path.dirname(file), depth + 1);
    }
    if (rest.trim()) text = `@media ${rest.trim()} {${text}}`;
    return layer !== undefined || bare ? `@layer ${layer || ''} {${text}}` : text;
  }), base);
}
/** The same for those who can wait. */
export async function gather(css, base) {
  for (;;) try {
    return gathered(css, base);
  } catch (e) {
    if (!(e instanceof Waiting)) throw e;
    await e.ready;
  }
}
