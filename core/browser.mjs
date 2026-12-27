/** The way out for what this renderer cannot draw: the project's own Remotion does it, with the browser it has on the disk. Nothing
 *  is downloaded, neither the packages nor a browser. */
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {CACHE, entryFile, HOME} from './bundle.mjs';

const find = (dir, name) => (fs.existsSync(dir) ? fs.readdirSync(dir, {recursive: true}).map((f) => path.join(dir, String(f))).find((f) => name.test(path.basename(f)) && fs.statSync(f).isFile()) : undefined);
/** Remotion's packages and its browser, or an error that says what is missing. */
async function remotion({browserExecutable, chromeMode} = {}) {
  // REMOTION_IN names another folder with Remotion's packages and browser: the tests of this renderer use it
  const start = process.env.REMOTION_IN || HOME, own = createRequire(path.join(start, 'package.json')), from = [own];
  try {
    from.push(createRequire(own.resolve('@remotion/cli')));
  } catch {
    // not every project has the command line
  }
  const get = async (name) => {
    for (const r of from) {
      try {
        return await import(pathToFileURL(r.resolve(name)));
      } catch (e) {
        if (!/^(ERR_)?MODULE_NOT_FOUND$|ERR_PACKAGE_PATH/.test(e.code || '')) throw e;
      }
    }
    throw new Error(`${name} is not installed in this project (npm install ${name})`);
  };
  const bundler = await get('@remotion/bundler'), renderer = await get('@remotion/renderer');
  let browser = browserExecutable;
  for (let dir = path.resolve(start); !browser; dir = path.dirname(dir)) {
    const home = path.join(dir, 'node_modules/.remotion');
    browser = chromeMode === 'chrome-for-testing' ? find(path.join(home, 'chrome-for-testing'), /^(chrome|Google Chrome for Testing)(\.exe)?$/) : find(home, /^(chrome-)?headless[-_]shell(\.exe)?$/);
    if (dir === path.dirname(dir)) break;
  }
  if (!browser || !fs.existsSync(browser)) throw new Error('Remotion has no browser here yet (npx remotion browser ensure)');
  return {bundle: bundler.bundle ?? bundler.default.bundle, r: renderer.renderFrames ? renderer : renderer.default, browser: path.resolve(browser)};
}
/** null when Remotion can help, else why not. */
export const helpless = (o) => remotion(o).then(() => null, (e) => e.message);

const served = new Map();
/** The project, packed by Remotion's own bundler: once in a run. */
async function serve({bundle}, {entry, publicDir = path.join(HOME, 'public'), webpackOverride}) {
  const file = entryFile(entry), key = `${file}|${publicDir}`;
  if (!served.has(key) || served.get(key).webpackOverride !== webpackOverride) {
    const dir = path.join(CACHE, 'browser', `${process.pid}-${served.size}`);
    process.once('exit', () => fs.rmSync(dir, {recursive: true, force: true}));
    served.set(key, {webpackOverride, url: bundle({entryPoint: file, publicDir, outDir: dir, ...(webpackOverride ? {webpackOverride} : {})})});
  }
  return served.get(key).url;
}
const chrome = (o) => ({chromiumOptions: Object.fromEntries(['gl', 'userAgent', 'disableWebSecurity', 'ignoreCertificateErrors', 'darkMode', 'headless'].filter((k) => o[k] !== undefined && o[k] !== null).map((k) => [k, o[k]]).concat(Object.entries(o.chromiumOptions || {}))),
  ...(o.timeoutInMilliseconds ? {timeoutInMilliseconds: o.timeoutInMilliseconds} : {}), ...(o.chromeMode ? {chromeMode: o.chromeMode} : {}), logLevel: o.logLevel ?? 'error', envVariables: {...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('REMOTION_'))), ...o.envVariables}});
/** Everything that Remotion's functions want to know in common. */
async function ready(id, o) {
  const has = await remotion(o), serveUrl = await serve(has, o), inputProps = o.inputProps ?? o.props ?? {}, base = {serveUrl, inputProps, browserExecutable: has.browser, ...chrome(o)};
  if (id === undefined) return {...has, base};
  const c = o.resolved ?? (await has.r.selectComposition({...base, id})), size = Object.fromEntries(['width', 'height', 'fps', 'durationInFrames'].filter((k) => o[k] !== undefined && o[k] !== null).map((k) => [k, o[k]]));
  return {...has, base: {...base, composition: {...c, ...size}}};
}
const pass = (o, names) => Object.fromEntries(names.filter((k) => o[k] !== undefined && o[k] !== null).map((k) => [k, o[k]]));

export async function list(o) {
  const {r, base} = await ready(undefined, o);
  return r.getCompositions(base.serveUrl, base);
}
/** The composition as Remotion describes it. */
export const describe = async (id, o) => (await ready(id, o)).base.composition;
/** The whole film, as Remotion makes it. */
export async function media(id, out, {progress, ...o}) {
  const {r, base} = await ready(id, o);
  await r.renderMedia({...base, outputLocation: out, overwrite: true, onProgress: ({renderedFrames}) => progress?.(renderedFrames), ...pass(o, ['codec', 'audioCodec', 'crf', 'imageFormat', 'pixelFormat', 'jpegQuality', 'frameRange', 'everyNthFrame', 'concurrency', 'muted', 'enforceAudioTrack',
    'proResProfile', 'proResBitsPerMacroblock', 'x264Preset', 'gopSize', 'videoBitrate', 'audioBitrate', 'encodingMaxRate', 'encodingBufferSize', 'numberOfGifLoops', 'colorSpace', 'separateAudioTo', 'metadata', 'hardwareAcceleration', 'sampleRate', 'preferLossless', 'scale', 'cancelSignal', 'ffmpegOverride', 'licenseKey', 'isProduction'])});
  return base.composition;
}
export async function still(id, {frame, format, jpegQuality, scale, ...o}) {
  const {r, base} = await ready(id, o), {buffer} = await r.renderStill({...base, output: null, frame, imageFormat: format, scale, ...pass({jpegQuality: format === 'jpeg' ? jpegQuality : null, cancelSignal: o.cancelSignal}, ['jpegQuality', 'cancelSignal'])});
  return buffer;
}
/** Single frames: `each(bytes, frame)` for every one of the list. Neighbours are drawn in one go, with small gaps between them. */
export async function frames(id, all, {each, format = 'png', jpegQuality, scale, concurrency, ...o}) {
  const {r, base, browser} = await ready(id, o), want = new Set(all), rows = [];
  for (const f of [...want].sort((a, b) => a - b)) {
    const row = rows[rows.length - 1];
    if (row && f - row[1] <= 8) row[1] = f;
    else rows.push([f, f]);
  }
  const page = await r.openBrowser('chrome', {browserExecutable: browser, chromiumOptions: base.chromiumOptions, forceDeviceScaleFactor: scale, logLevel: 'error', ...pass(o, ['chromeMode'])});
  try {
    for (const [a, b] of rows) {
      await r.renderFrames({...base, puppeteerInstance: page, outputDir: null, imageFormat: format, scale, frameRange: [a, b], muted: true, concurrency: concurrency ?? null, ...(format === 'jpeg' && jpegQuality ? {jpegQuality} : {}), ...pass(o, ['cancelSignal']),
        onStart: () => {}, onFrameUpdate: () => {}, onFrameBuffer: (bytes, f) => (want.has(f) ? each(bytes, f) : undefined)});
    }
  } finally {
    // Remotion closes its pages without waiting for them
    await new Promise((r) => setTimeout(r, 300));
    await page.close({silent: true});
  }
}
