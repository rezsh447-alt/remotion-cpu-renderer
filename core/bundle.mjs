/** Bundles a picture program (TSX/JSX and whatever it imports) into one module that shares the project's React. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import esbuild from 'esbuild';
import {compile} from './tailwind.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** The project that is rendered: the folder the command runs in. */
export const HOME = process.cwd();
export const CACHE = path.join(HOME, 'node_modules', '.cache', 'remotion-cpu-renderer');

const slash = (f) => f.replace(/\\/g, '/');

/** `source` is module text whose default export is {width, height, fps, frames, draw(frame)}. */
export async function bundle(source, resolveDir = HOME, name = 'program', entry = '') {
  const compat = (f) => path.join(ROOT, 'core/compat', f);
  // modules with large state (fonts) are shared with the renderer instead of copied into every program
  const shared = {name: 'shared', setup: (b) => b.onResolve({filter: /(core\/(text|geom)|^\.\.\/media)\.mjs$/}, (a) => (a.path.startsWith('../') && !a.importer.startsWith(ROOT) ? undefined : {path: pathToFileURL(path.join(ROOT, 'core', path.basename(a.path))).href, external: true}))};
  const geo = {name: 'geo', setup: (b) => b.onResolve({filter: /^d3-geo$/}, (a) => ({path: path.basename(a.importer) === 'geo.mjs' ? createRequire(import.meta.url).resolve('d3-geo') : compat('geo.mjs')}))};
  // a film's own files only define things, so whatever is not used is left out; the entry file calls registerRoot()
  const pure = {name: 'pure', setup: (b) => b.onResolve({filter: /^\./}, async (a) => {
    if (a.pluginData === 'done' || a.importer.includes('node_modules') || a.importer.startsWith(ROOT)) return undefined;
    const r = await b.resolve(a.path, {importer: a.importer, resolveDir: a.resolveDir, kind: a.kind, pluginData: 'done'});
    return r.errors.length ? r : {path: r.path, external: r.external, sideEffects: path.resolve(r.path) === path.resolve(entry || ROOT)};
  })};
  // Remotion's own functions, for the stand-in; and the fonts that the films load: a browser would have no others
  const itself = {name: 'itself', setup: (b) => {
    b.onResolve({filter: /^remotion-itself$/}, () => ({path: path.join(path.dirname(createRequire(path.join(HOME, 'package.json')).resolve('remotion')), '../esm/index.mjs'), sideEffects: false}));
    b.onResolve({filter: /^react-dom(\/|$)/}, () => ({path: 'react-dom', namespace: 'nothing'}));
    b.onLoad({filter: /.*/, namespace: 'nothing'}, () => ({contents: 'module.exports = {}'}));
  }};
  const fonts = {}, watch = {name: 'fonts', setup: (b) => b.onResolve({filter: /^@fontsource\//}, (a) => {
    const [, family, weight, italic] = a.path.match(/^@fontsource\/([\w-]+)(?:\/(?:[a-z][a-z-]*-)?(\d+)(-italic)?)?/);
    (fonts[`${family}${italic || ''}`] ||= new Set()).add(Number(weight || 400));
  })};
  // style sheets are gathered; pictures, sounds and videos are known by where they lie
  const sheets = [], assets = {name: 'assets', setup: (b) => {
    b.onResolve({filter: /\.css$/}, async (a) => {
      if (a.pluginData === 'done' || a.path.startsWith('@fontsource/')) return undefined;
      const r = await b.resolve(a.path, {importer: a.importer, resolveDir: a.resolveDir, kind: a.kind, pluginData: 'done'});
      if (r.errors.length) return r;
      if (!sheets.includes(r.path)) sheets.push(r.path);
      return {path: r.path, namespace: 'sheet', sideEffects: false};
    });
    b.onLoad({filter: /.*/, namespace: 'sheet'}, () => ({contents: 'export default new Proxy({}, {get: (_, k) => String(k)})'}));
    b.onLoad({filter: /\.(png|jpe?g|webp|gif|bmp|avif|svg|mp4|mov|webm|mkv|m4v|mp3|wav|aac|m4a|ogg|opus|flac)$/i}, (a) => ({contents: `export default ${JSON.stringify(pathToFileURL(a.path).href)}; // ${fs.statSync(a.path).size} ${fs.statSync(a.path).mtimeMs}`}));
  }};
  const out = await esbuild.build({
    stdin: {contents: source, resolveDir, loader: 'tsx', sourcefile: `${name}.program.tsx`},
    bundle: true, write: false, format: 'esm', platform: 'node', target: 'node22', supported: {'top-level-await': true}, jsx: 'automatic', logLevel: 'silent', charset: 'utf8', plugins: [shared, geo, assets, pure, itself, watch], metafile: true,
    alias: {remotion: compat('remotion.mjs'), '@remotion/media': compat('media.mjs'), '@remotion/media-utils': compat('media-utils.mjs'), 'react/jsx-runtime': compat('jsx.mjs'), 'react/jsx-dev-runtime': compat('jsx.mjs')}, external: ['react', 'color-name'], nodePaths: [path.join(HOME, 'node_modules')],
    loader: {'.css': 'empty', '.woff': 'empty', '.woff2': 'empty', '.md': 'text'}, define: {'process.env.NODE_ENV': '"production"'},
  });
  const code = out.outputFiles[0].text, list = Object.fromEntries(Object.keys(fonts).sort().map((f) => [f, [...fonts[f]].sort((a, b) => a - b)]));
  // in the order in which a browser would meet them
  const order = [], met = new Set(), visit = (f) => {
    if (met.has(f)) return;
    met.add(f);
    for (const i of (out.metafile.inputs[f] || {imports: []}).imports) visit(i.path);
    if (f.startsWith('sheet:')) order.push(path.resolve(HOME, f.slice(6)));
  };
  Object.keys(out.metafile.inputs).filter((f) => f.endsWith('.program.tsx')).forEach(visit);
  const css = sheets.length ? await compile([...new Set([...order, ...sheets.map((f) => path.resolve(f))])], code, HOME) : '';
  const text = `${code}\nexport const FONTS_ = ${JSON.stringify(list)};\nexport const CSS_ = ${JSON.stringify(css)};\n`, hash = crypto.createHash('sha256').update(text).digest('hex').slice(0, 20);
  const file = path.join(CACHE, 'programs', `${name}-${hash}.mjs`);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  if (fs.existsSync(file)) fs.utimesSync(file, new Date(), new Date()); // still in use: tidy() leaves it
  else fs.writeFileSync(file, text);
  return {file, url: pathToFileURL(file).href, hash};
}

/** The file that calls registerRoot(), where Remotion's templates put it. */
export function entryFile(given) {
  const all = given ? [given] : ['src/index.ts', 'src/index.tsx', 'src/index.js', 'src/index.jsx', 'src/index.mjs', 'remotion/index.ts', 'remotion/index.tsx', 'index.ts', 'index.tsx'];
  const found = all.map((f) => path.resolve(HOME, f)).find((f) => fs.existsSync(f));
  if (!found) throw new Error(given ? `There is no ${given}` : 'No entry file (the one that calls registerRoot): name it with --entry=<file>');
  return found;
}
/** [{id, width, height, fps, durationInFrames}] of a project. */
export async function compositions({entry} = {}) {
  const file = entryFile(entry), q = JSON.stringify(slash(file));
  const program = await bundle(`import ${q};\nimport {all_} from 'remotion';\nexport default (await all_()).map(({id, width, height, fps, durationInFrames}) => ({id, width, height, fps, durationInFrames}));`, path.dirname(file), 'list', file);
  return (await import(program.url)).default;
}
/** The composition `id` of a project, played without Remotion's renderer or a browser. `props` are added to its default ones. */
export async function composition(id, {entry, props = {}, publicDir = path.join(HOME, 'public')} = {}) {
  const file = entryFile(entry), q = JSON.stringify(slash(file));
  const program = await bundle(`import ${q};
import {heard, one_, public_, Root as Play_} from 'remotion';
public_(${JSON.stringify(slash(publicDir))});
const {component: Film_, props: props_, ...size_} = await one_(${JSON.stringify(id)}, ${JSON.stringify(props)});
export default {...size_, heard, frames: size_.durationInFrames, publicDir: ${JSON.stringify(slash(publicDir))}, draw: (f) => <Play_ frame={f} config={{...size_, props: props_, defaultProps: props_}}><Film_ {...props_} /></Play_>};
`, path.dirname(file), id.toLowerCase(), file);
  const {width, height, fps, frames} = (await import(program.url)).default;
  return {...program, id, width, height, fps, frames};
}
