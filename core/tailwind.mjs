/** The project's own Tailwind (version 3 or 4) turns its CSS files into plain CSS for the class names of the film. */
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

/** Every word of the bundled film that may be a class name. Tailwind passes over those that are none. */
function words(text) {
  const out = new Set();
  for (const re of [/[^\s"'`<>{}\\]+/g, /[^\s"`\\]+/g, /[^\s'`\\]+/g]) for (const [w] of text.matchAll(re)) if (w.length < 200 && /^[!@*\w\-[(:]/.test(w) && /[a-z]/.test(w)) out.add(w);
  return [...out];
}
const uses = /@import\s+(url\()?["']tailwindcss|@tailwind\b|@theme\b|@apply\b|@utility\b|@source\b|@custom-variant\b|@reference\b/;
const load = (file) => import(pathToFileURL(file).href).then((m) => m.default ?? m);

/** `files`: the CSS files that the film imports, in order; `text`: the bundled film; `home`: the project's folder. */
export async function compile(files, text, home) {
  const out = [];
  for (const file of files) {
    const css = fs.readFileSync(file, 'utf8');
    if (!uses.test(css)) out.push(inline(css, path.dirname(file)));
    else {
      const need = createRequire(file), at = createRequire(path.join(home, 'package.json'));
      let pack;
      for (const r of [need, at]) try {
        pack ||= path.join(path.dirname(r.resolve('tailwindcss/package.json')), 'package.json');
      } catch { /* looked for in the next place */ }
      if (!pack) throw new Error(`${path.relative(home, file)} is made for Tailwind, which is not installed in this project`);
      const version = JSON.parse(fs.readFileSync(pack, 'utf8')).version;
      out.push(await (parseInt(version, 10) >= 4 ? four : three)(css, file, pack, text, home));
    }
  }
  return out.join('\n');
}
/** Plain CSS with the local files that it imports. */
function inline(css, dir, depth = 0) {
  return css.replace(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?\s*(?:layer\(([^)]*)\)|(layer)(?=[\s;]))?([^;]*);/g, (all, id, layer, bare, rest) => {
    if (/^(https?:)?\/\//.test(id) || /^@fontsource/.test(id) || depth > 20) return /^@fontsource/.test(id) ? '' : all;
    const file = id.startsWith('.') || fs.existsSync(path.join(dir, id)) ? path.join(dir, id) : createRequire(path.join(dir, 'x.js')).resolve(id);
    let text = inline(fs.readFileSync(file, 'utf8'), path.dirname(file), depth + 1);
    if (rest.trim()) text = `@media ${rest.trim()} {${text}}`;
    return layer !== undefined || bare ? `@layer ${layer || ''} {${text}}` : text;
  });
}

async function four(css, file, pack, text) {
  const own = path.dirname(pack), {compile: make} = await load(path.join(own, 'dist/lib.mjs')).then((m) => (m.compile ? m : import(pathToFileURL(path.join(own, 'dist/lib.mjs')).href)));
  const find = (id, base) => {
    if (id === 'tailwindcss') return path.join(own, 'index.css');
    if (id.startsWith('tailwindcss/')) return path.join(own, `${id.slice(12).replace(/\.css$/, '')}.css`);
    if (id.startsWith('.') || path.isAbsolute(id)) return path.resolve(base, id);
    const need = createRequire(path.join(base, 'x.js'));
    try {
      const p = need.resolve(`${id}/package.json`), {style, exports: e} = JSON.parse(fs.readFileSync(p, 'utf8'));
      const main = (e && e['.'] && e['.'].style) || style;
      if (main) return path.join(path.dirname(p), main);
    } catch { /* a file of a package */ }
    return need.resolve(id);
  };
  const t = await make(css, {
    base: path.dirname(file), from: file,
    loadStylesheet: async (id, base) => {
      if (/^(https?:)?\/\//.test(id) || /^@fontsource/.test(id)) return {path: id, base, content: ''};
      const f = find(id, base);
      return {path: f, base: path.dirname(f), content: fs.readFileSync(f, 'utf8')};
    },
    loadModule: async (id, base) => {
      const f = id.startsWith('tailwindcss/') ? path.join(own, 'dist', `${{defaultTheme: 'default-theme', 'lib/util/flattenColorPalette': 'flatten-color-palette'}[id.slice(12)] || id.slice(12)}.mjs`) : createRequire(path.join(base, 'x.js')).resolve(id);
      return {path: f, base: path.dirname(f), module: await load(f)};
    },
  });
  return t.build(words(text));
}

async function three(css, file, pack, text, home) {
  const need = createRequire(pack), postcss = need('postcss'), tailwind = need('./lib/index.js');
  const config = ['js', 'cjs', 'mjs', 'ts'].map((e) => path.join(home, `tailwind.config.${e}`)).find((f) => fs.existsSync(f));
  const own = config ? need('./loadConfig.js')(config) : {}, run = (typeof tailwind === 'function' ? tailwind : tailwind.default)({...own, content: [{raw: words(text).join('\n'), extension: 'txt'}]});
  return (await postcss([run]).process(inline(css, path.dirname(file)), {from: file})).css;
}
