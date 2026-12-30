/** Where the way to a graphics card may be: the ANGLE libraries that lie beside every Chrome and Edge, Remotion's own browser too, or the system's EGL. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {inflateRawSync} from 'node:zlib';

/** The name of the one that draws without a graphics card. */
export const PROCESSOR = 'the processor';
const WAYS = ['auto', 'on', 'off'];
/** --gpu: auto (a graphics card when there is one), on (nothing else will do) or off (the processor). */
export const way = (v) => {
  const w = v === undefined || v === null || v === '' ? 'auto' : v === true ? 'on' : v === false ? 'off' : String(v);
  if (!WAYS.includes(w)) throw Object.assign(new Error(`--gpu is auto, on or off, not ${v}`), {film: true});
  return w;
};
const has = (f) => {
  try {
    return fs.statSync(f).isFile();
  } catch {
    return false;
  }
};
const inside = (dir) => {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
};
const BUILD = fileURLToPath(new URL('../native/build/', import.meta.url));
/** A Chrome of Google that still has its graphics library in files of their own (newer ones have it inside the program), and where in its archive they
 *  lie: name, first byte, bytes there, SHA-256 of the file. */
const VERSION = '140.0.7339.80', HOME = path.join(BUILD, `angle-${VERSION}`);
const PARTS = {
  'win32-x64': ['win64', ['libEGL.dll', 94708955, 227825, '6c087d9c0a4032c5cfd5f88c645448d6f295f4c41538d5cbc907fe7d0db842c7'], ['libGLESv2.dll', 94936848, 3235832, 'f06e62427083e38619fd8be5d584045b54c4a9ea3d8f579731cd01705bd6ecfb']],
  'win32-ia32': ['win32', ['libEGL.dll', 88565780, 194569, '55fefbda6bfdb5f8d5e450e9dba8400ec6d5c08bb9d60b64506fd61973d7f8c8'], ['libGLESv2.dll', 88760417, 3076376, '4bd02faff7fed65908cdc31b869e9a3b2738aa2e3f7f4d49ba745c40c220ad6a']],
  'darwin-arm64': ['mac-arm64', ['libEGL.dylib', 83530553, 25269, 'dabf3dd3b7105918b88120f5784eac64960a4637bb5a541065572c02ddc43c21'], ['libGLESv2.dylib', 83555924, 2974217, '815fa588a2a3614d0b18e3ae6fe7fc0b8aeaca6824ec5ccd40ca91bda7a36a68']],
  'darwin-x64': ['mac-x64', ['libEGL.dylib', 92304279, 26586, '148c88c0ec1b9c5954f2312ff229cbaf9bdad4c53515446c9071811665176918'], ['libGLESv2.dylib', 92330965, 3289019, '272dbb6d37236cbf00de57b85d2be5106614588943a6286259ec9c66f430416f']],
  'linux-x64': ['linux64', ['libEGL.so', 97780082, 103423, '31691171caad6ab7a3d78acf5c5ae22b88280954f24e943968cd1f3dd54addfe'], ['libGLESv2.so', 97883602, 2735436, '35822e93df77dfcf876201bf151bff0384912001b712bc2a5028ada644333b70']],
}[`${process.platform}-${process.arch}`];
/** Whether Google's graphics library could still be fetched. */
export const wanting = () => !!PARTS && !PARTS.slice(1).every(([name]) => has(path.join(HOME, name)));
/** Fetches Google's graphics library, 3 MB of an archive of 110. Only when somebody has asked for it: see selftest.mjs. */
export async function fetchLibrary() {
  if (!wanting()) return;
  const [folder, ...files] = PARTS, url = `https://storage.googleapis.com/chrome-for-testing-public/${VERSION}/${folder}/chrome-headless-shell-${folder}.zip`;
  fs.mkdirSync(HOME, {recursive: true});
  for (const [name, at, size, sum] of files) {
    const r = await fetch(url, {headers: {range: `bytes=${at}-${at + size + 1023}`}});
    if (r.status !== 206) throw new Error(`Google's server answers ${r.status} instead of ${name}`);
    // an entry of a ZIP file: 30 bytes, the name, more, and the data
    const b = Buffer.from(await r.arrayBuffer()), from = 30 + b.readUInt16LE(26) + b.readUInt16LE(28), data = inflateRawSync(b.subarray(from, from + size));
    if (crypto.createHash('sha256').update(data).digest('hex') !== sum) throw new Error(`${name} is not the file that it should be`);
    const part = path.join(HOME, `${name}.${process.pid}`);
    fs.writeFileSync(part, data);
    fs.renameSync(part, path.join(HOME, name));
  }
}
/** What the last self-test has found: {card: its name, or null when there was none, use, why}; null when there has been no test. */
const VERDICT = path.join(BUILD, 'card.json');
export const verdict = () => {
  try {
    return JSON.parse(fs.readFileSync(VERDICT, 'utf8'));
  } catch {
    return null;
  }
};
export const judge = (v) => fs.writeFileSync(VERDICT, JSON.stringify(v));

const FILE = {win32: 'libEGL.dll', darwin: 'libEGL.dylib'}[process.platform] ?? 'libEGL.so';
/** The libraries, the likely ones first. `browser`: the browser that Remotion was told to use. */
export function doors(browser) {
  const {env} = process, out = [];
  const add = (f) => f && has(f) && !out.includes(f) && out.push(f);
  if (env.CPU_RENDERER_EGL) return [env.CPU_RENDERER_EGL];
  // what the system has goes first where that is usual
  if (process.platform === 'linux') out.push('libEGL.so.1');
  add(path.join(HOME, FILE));
  if (browser) add(path.join(path.dirname(browser), FILE));
  for (let dir = path.resolve(env.REMOTION_IN || process.cwd()); ; dir = path.dirname(dir)) {
    for (const kind of ['chrome-headless-shell', 'chrome-for-testing']) {
      const home = path.join(dir, 'node_modules/.remotion', kind);
      for (const a of inside(home)) for (const b of inside(path.join(home, a))) add(path.join(home, a, b, FILE));
    }
    if (dir === path.dirname(dir)) break;
  }
  const newest = (dir) => inside(dir).filter((n) => /^\d+(\.\d+)+$/.test(n)).sort((a, b) => b.localeCompare(a, 'en', {numeric: true})).slice(0, 2).map((n) => path.join(dir, n, FILE));
  if (process.platform === 'win32') {
    for (const root of [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA]) if (root) for (const app of ['Google/Chrome/Application', 'Microsoft/Edge/Application', 'BraveSoftware/Brave-Browser/Application', 'Chromium/Application']) newest(path.join(root, app)).forEach(add);
  } else if (process.platform === 'darwin') {
    for (const app of ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Chromium']) add(`/Applications/${app}.app/Contents/Frameworks/${app} Framework.framework/Versions/Current/Libraries/${FILE}`);
  } else for (const dir of ['/opt/google/chrome', '/opt/microsoft/msedge', '/usr/lib/chromium', '/usr/lib/chromium-browser']) add(path.join(dir, FILE));
  return out;
}
