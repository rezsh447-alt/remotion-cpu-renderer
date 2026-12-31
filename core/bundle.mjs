/** Bundles a picture program (TSX/JSX and whatever it imports) into one module that shares the project's React. */
import './mode.mjs';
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

/** The names that stand for something else in the project's webpack settings (resolve.alias). */
async function aliases(override) {
  if (!override) return {};
  const c = await override({mode: 'production', entry: [], output: {}, resolve: {alias: {}, extensions: [], plugins: []}, module: {rules: []}, plugins: [], optimization: {}, experiments: {}}), all = c?.resolve?.alias || {};
  return Object.fromEntries((Array.isArray(all) ? all.map((q) => [q.name, q.alias]) : Object.entries(all)).filter(([k, v]) => typeof v === 'string' && !k.startsWith('.')).map(([k, v]) => [k.replace(/\$$/, ''), v]));
}
const lists = new Map();
/** The names that a module exports. */
const names = async (file) => {
  if (!lists.has(file)) lists.set(file, esbuild.build({entryPoints: [file], bundle: false, write: false, metafile: true, format: 'esm', outdir: 'x', logLevel: 'silent'}).then((r) => Object.values(r.metafile.outputs)[0].exports));
  return lists.get(file);
};
/** `source` is module text whose default export is {width, height, fps, frames, draw(frame)}. */
export async function bundle(source, resolveDir = HOME, name = 'program', entry = '', {webpackOverride} = {}) {
  const compat = (f) => path.join(ROOT, 'core/compat', f);
  // modules with large state (fonts) are shared with the renderer instead of copied into every program
  const shared = {name: 'shared', setup: (b) => b.onResolve({filter: /(core\/(text|geom)|^\.\.\/(media|dom|fonts|react|remote|stage|canvas|matrix))\.mjs$/}, (a) => (a.path.startsWith('../') && !a.importer.startsWith(ROOT) ? undefined : {path: pathToFileURL(path.join(ROOT, 'core', path.basename(a.path))).href, external: true}))};
  const geo = {name: 'geo', setup: (b) => b.onResolve({filter: /^d3-geo$/}, (a) => ({path: path.basename(a.importer) === 'geo.mjs' ? createRequire(import.meta.url).resolve('d3-geo') : compat('geo.mjs')}))};
  // a film's own files only define things, so whatever is not used is left out; the entry file calls registerRoot()
  const pure = {name: 'pure', setup: (b) => b.onResolve({filter: /^\./}, async (a) => {
    if (a.pluginData === 'done' || a.importer.includes('node_modules') || a.importer.startsWith(ROOT)) return undefined;
    const r = await b.resolve(a.path, {importer: a.importer, resolveDir: a.resolveDir, kind: a.kind, pluginData: 'done'});
    return r.errors.length ? r : {path: r.path, external: r.external, sideEffects: path.resolve(r.path) === path.resolve(entry || ROOT)};
  })};
  // the stand-in for Remotion, with the functions that are Remotion's own; and names that it does not know, for those who only import them
  const itself = {name: 'itself', setup: (b) => {
    const real = path.join(path.dirname(createRequire(path.join(HOME, 'package.json')).resolve('remotion')), '../esm/index.mjs');
    b.onResolve({filter: /^remotion-itself$/}, () => ({path: real, sideEffects: false}));
    b.onResolve({filter: /^remotion$/}, () => ({path: 'remotion', namespace: 'instead', sideEffects: false}));
    b.onLoad({filter: /^remotion$/, namespace: 'instead'}, async () => {
      const [all, own] = await Promise.all([real, compat('remotion.mjs')].map(names)), more = all.filter((n) => !own.includes(n) && n !== 'default'), same = more.filter((n) => /^(VERSION|HTML_IN|assertValid|absoluteFillSchema)/.test(n));
      return {resolveDir: ROOT, contents: `export * from ${JSON.stringify(slash(compat('remotion.mjs')))};\nimport {stub_} from ${JSON.stringify(slash(compat('remotion.mjs')))};\n${same.length ? `export {${same.join(', ')}} from 'remotion-itself';\n` : ''}${more.filter((n) => !same.includes(n)).map((n) => `export const ${n} = /* @__PURE__ */ stub_('${n}');`).join('\n')}`};
    });
    b.onResolve({filter: /^remotion\/no-react$/}, () => ({path: 'no-react', namespace: 'instead', sideEffects: false}));
    b.onLoad({filter: /^no-react$/, namespace: 'instead'}, () => {
      const own = JSON.stringify(slash(path.join(path.dirname(real), 'no-react.mjs')));
      return {resolveDir: ROOT, contents: `export * from ${own};\nimport {NoReactInternals as its} from ${own};\nimport {frameSource_} from ${JSON.stringify(slash(compat('remotion.mjs')))};\nexport const NoReactInternals = {...its, getOffthreadVideoSource: frameSource_};`};
    });
    b.onResolve({filter: /^media-utils-itself$/}, () => {
      for (const dir of [resolveDir, HOME, process.env.REMOTION_IN].filter(Boolean)) try {
        return {path: path.join(path.dirname(createRequire(path.join(dir, 'package.json')).resolve('@remotion/media-utils')), 'esm/index.mjs'), sideEffects: false};
      } catch { /* not there */ }
      return {path: 'none', namespace: 'none'};
    });
    b.onLoad({filter: /.*/, namespace: 'none'}, () => ({contents: 'export {}'}));
    b.onResolve({filter: /^react-dom(\/|$)/}, () => ({path: compat('react-dom.mjs'), sideEffects: false}));
  }};
  // style sheets are gathered; pictures, sounds, videos and fonts are known by where they lie
  const sheets = [], assets = {name: 'assets', setup: (b) => {
    b.onResolve({filter: /\.css$|^@fontsource(-variable)?\//}, async (a) => {
      if (a.pluginData === 'done') return undefined;
      const r = await b.resolve(a.path, {importer: a.importer, resolveDir: a.resolveDir, kind: a.kind, pluginData: 'done'});
      if (r.errors.length || !r.path.endsWith('.css')) return r;
      if (!sheets.includes(r.path)) sheets.push(r.path);
      return {path: r.path, namespace: 'sheet', sideEffects: false};
    });
    b.onLoad({filter: /.*/, namespace: 'sheet'}, () => ({contents: 'export default new Proxy({}, {get: (_, k) => String(k)})'}));
    b.onLoad({filter: /\.(png|jpe?g|webp|gif|bmp|avif|svg|mp4|mov|webm|mkv|m4v|mp3|wav|aac|m4a|ogg|opus|flac|woff2?|ttf|otf|glb|gltf|hdr|exr|ktx2|bin)$/i}, (a) => ({contents: `export default ${JSON.stringify(pathToFileURL(a.path).href)}; // ${fs.statSync(a.path).size} ${fs.statSync(a.path).mtimeMs}`}));
  }};
  const out = await esbuild.build({
    stdin: {contents: source, resolveDir, loader: 'tsx', sourcefile: `${name}.program.tsx`},
    bundle: true, write: false, format: 'esm', platform: 'node', mainFields: ['module', 'main'], target: 'node22', supported: {'top-level-await': true}, jsx: 'automatic', logLevel: 'silent', charset: 'utf8', plugins: [shared, geo, assets, pure, itself], metafile: true,
    inject: [compat('browser.mjs')],
    alias: {...(await aliases(webpackOverride)), '@remotion/media': compat('media.mjs'), '@remotion/media-utils': compat('media-utils.mjs'), 'its-fine': compat('fiber.mjs'), 'react/jsx-runtime': compat('jsx.mjs'), 'react/jsx-dev-runtime': compat('jsx.mjs')}, external: ['react', 'color-name'], nodePaths: [path.join(HOME, 'node_modules')],
    // packages of the older kind ask for React with require()
    banner: {js: `import {createRequire as require_} from 'node:module';\nconst require = require_(${JSON.stringify(path.join(HOME, 'package.json'))});`},
    loader: {'.md': 'text', '.txt': 'text'}, define: {'process.env.NODE_ENV': '"production"'},
  });
  const code = out.outputFiles[0].text;
  // in the order in which a browser would meet them
  const order = [], met = new Set(), visit = (f) => {
    if (met.has(f)) return;
    met.add(f);
    for (const i of (out.metafile.inputs[f] || {imports: []}).imports) visit(i.path);
    if (f.startsWith('sheet:')) order.push(path.resolve(HOME, f.slice(6)));
  };
  Object.keys(out.metafile.inputs).filter((f) => f.endsWith('.program.tsx')).forEach(visit);
  const css = sheets.length ? await compile([...new Set([...order, ...sheets.map((f) => path.resolve(f))])], code, HOME) : '';
  const text = `${code}\nexport const CSS_ = ${JSON.stringify(css)};\n`, hash = crypto.createHash('sha256').update(text).digest('hex').slice(0, 20);
  const file = path.join(CACHE, 'programs', `${name}-${hash}.mjs`);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  if (fs.existsSync(file)) fs.utimesSync(file, new Date(), new Date()); // still in use: tidy() leaves it
  else fs.writeFileSync(file, text);
  return {file, url: pathToFileURL(file).href, hash};
}

/** The file that calls registerRoot(), where Remotion's templates put it. */
export function entryFile(given) {
  const all = given ? [given] : ['src/index.ts', 'src/index.tsx', 'src/index.js', 'src/index.jsx', 'src/index.mjs', ...['remotion', 'src/remotion'].flatMap((d) => ['ts', 'tsx', 'js', 'mjs'].map((e) => `${d}/index.${e}`)), 'index.ts', 'index.tsx'];
  const found = all.map((f) => path.resolve(HOME, f)).find((f) => fs.existsSync(f));
  if (!found) throw new Error(given ? `There is no ${given}` : 'No entry file (the one that calls registerRoot): name it with --entry=<file>');
  return found;
}
/** Something that a program has to say before a film begins. */
async function ask(url, publicDir, what) {
  const [{default: p, CSS_: css}, {settle}, {setPage}, {forget}, {forgetRemote}] = await Promise.all([import(url), import('./settle.mjs'), import('./dom.mjs'), import('./react.mjs'), import('./remote.mjs')]);
  forget();
  forgetRemote();
  setPage({dir: publicDir, css, faces: () => (p.page ? p.page.fonts() : [])});
  return what(p, (make, more) => settle(make, {loaded: p.loaded, ...more}));
}
/** [{id, width, height, fps, durationInFrames, props, defaultProps, ...}] of a project. */
export async function compositions({entry, props = {}, publicDir = path.join(HOME, 'public'), webpackOverride} = {}) {
  const file = entryFile(entry), q = JSON.stringify(slash(file));
  const program = await bundle(`import ${q};\nimport {every_, loaded, public_} from 'remotion';\npublic_(${JSON.stringify(slash(publicDir))});\nexport default {loaded, all: (run) => every_(run, ${JSON.stringify(props)})};`, path.dirname(file), 'list', file, {webpackOverride});
  return ask(program.url, publicDir, (p, run) => p.all(run));
}
/** The composition `id` of a project, played without Remotion's renderer or a browser: what Remotion's selectComposition() gives, and the
 *  program that draws it. `props` are added to its default ones. `resolved`: what an earlier call gave, perhaps changed since; it is taken as it is. */
export async function composition(id, {entry, props = {}, publicDir = path.join(HOME, 'public'), webpackOverride, resolved} = {}) {
  const file = entryFile(entry), q = JSON.stringify(slash(file));
  const program = await bundle(`import ${q};
import {heard, left, loaded, load_, needs, one_, public_, Root as Play_, unseen_, view_} from 'remotion';
import {page_} from ${JSON.stringify(slash(path.join(ROOT, 'core/compat/browser.mjs')))};
public_(${JSON.stringify(slash(publicDir))});
let Film_, film_;
export default {heard, left, loaded, needs, unseen: unseen_, page: page_, view: view_, publicDir: ${JSON.stringify(slash(publicDir))},
  describe: (run) => one_(run, ${JSON.stringify(id)}, ${JSON.stringify(props)}),
  /** To be called once in every thread that draws, with what describe() gave. */
  begin: async (film, run) => void ([Film_, film_] = [await load_(run, ${JSON.stringify(id)}, ${JSON.stringify(props)}), film]),
  last: () => film_.durationInFrames - 1,
  draw: (f) => <Play_ frame={f} config={film_}><Film_ {...film_.props} /></Play_>};
`, path.dirname(file), id.toLowerCase(), file, {webpackOverride});
  const one = resolved ?? (await ask(program.url, publicDir, (p, run) => p.describe(run)));
  return {...program, ...one, frames: one.durationInFrames};
}
