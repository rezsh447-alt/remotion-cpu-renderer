/** Text as outlines: HarfBuzz shaping, bidirectional runs, the project's @fontsource fonts. */
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import zlib from 'node:zlib';
import bidiFactory from 'bidi-js';
import * as hb from 'harfbuzzjs';
import {Cache} from './cache.mjs';
import {flatten, parsePath, Poly, stroke} from './geom.mjs';

const bidi = bidiFactory();
const MODULES = path.resolve(path.dirname(createRequire(path.join(process.cwd(), 'package.json')).resolve('react/package.json')), '..');

function sfnt(woff) {
  if (woff.toString('latin1', 0, 4) !== 'wOFF') return woff;
  const n = woff.readUInt16BE(12), out = [], head = Buffer.alloc(12 + 16 * n);
  woff.copy(head, 0, 4, 8);
  head.writeUInt16BE(n, 4);
  let at = head.length;
  for (let i = 0; i < n; i++) {
    const e = 44 + 20 * i, off = woff.readUInt32BE(e + 4), comp = woff.readUInt32BE(e + 8), size = woff.readUInt32BE(e + 12);
    const raw = woff.subarray(off, off + comp), data = comp < size ? zlib.inflateSync(raw) : raw;
    woff.copy(head, 12 + 16 * i, e, e + 4);
    head.writeUInt32BE(woff.readUInt32BE(e + 16), 12 + 16 * i + 4);
    head.writeUInt32BE(at, 12 + 16 * i + 8);
    head.writeUInt32BE(size, 12 + 16 * i + 12);
    const pad = Buffer.alloc((size + 3) & ~3);
    data.copy(pad);
    out.push(pad);
    at += pad.length;
  }
  return Buffer.concat([head, ...out]);
}

/** The weights that the film loads, by family. */
let loaded = {}, state = '';
export function useFonts(fonts = {}) {
  const now = JSON.stringify(fonts);
  if (now === state) return;
  state = now;
  loaded = fonts;
  lines.clear();
}
/** The weight a browser takes when the wanted one is not loaded (CSS Fonts, font matching). */
function nearest(list, w) {
  if (list.includes(w)) return w;
  const up = list.filter((v) => v > w).sort((a, b) => a - b), down = list.filter((v) => v < w).sort((a, b) => b - a);
  if (w >= 400 && w <= 500 && up[0] <= 500) return up[0];
  return w > 500 ? up[0] ?? down[0] : down[0] ?? up[0];
}

const faces = new Map(), parts = new Map(), FIRST = ['arabic', 'latin', 'latin-ext'], rank = (s) => (FIRST.includes(s) ? FIRST.indexOf(s) : 3);
/** The files a family comes in: arabic, latin and latin-ext first, then whatever else there is (cyrillic, greek ...). */
function subsets(family) {
  let v = parts.get(family);
  if (!v) {
    const dir = path.join(MODULES, '@fontsource', family, 'files'), names = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
    v = [...new Set(names.map((n) => n.match(/^(.+)-\d+-normal\.woff$/)?.[1].slice(family.length + 1)).filter(Boolean))].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1));
    parts.set(family, v);
  }
  return v;
}
const ranges = new Map();
/** The signs that a browser takes from this file of a family (its unicode-range), or null for all it has. */
function rangeOf(family, subset) {
  let all = ranges.get(family);
  if (!all) {
    const file = path.join(MODULES, '@fontsource', family, 'unicode.json');
    all = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    for (const k in all) all[k] = String(all[k]).split(',').map((q) => q.trim().replace(/^U\+/i, '').split('-').map((v) => parseInt(v, 16))).map(([a, b = a]) => [a, b]);
    ranges.set(family, all);
  }
  return all[subset] || null;
}
/** `italic`: the family's own slanted letters, when the film loads them. */
function face(family, weight, subset, italic) {
  const own = italic && loaded[`${family}-italic`], w = nearest(own || loaded[family] || loaded[`${family}-italic`], weight), style = own || !loaded[family] ? 'italic' : 'normal';
  const file = path.join(MODULES, '@fontsource', family, 'files', `${family}-${subset}-${w}-${style}.woff`);
  return faces.has(file) || fs.existsSync(file) ? Object.assign(open(file, w, (f) => sfnt(fs.readFileSync(f))), {slanted: style === 'italic', range: rangeOf(family, subset)}) : null;
}
function open(key, weight, read, index = 0) {
  let f = faces.get(key);
  if (f) return f;
  const data = read(key);
  const hbFace = new hb.Face(new hb.Blob(new Uint8Array(data)), index);
  f = {font: new hb.Font(hbFace), upem: hbFace.upem, weight, glyphs: new Map(), known: new Map()};
  const e = f.font.hExtents();
  f.ascent = e.ascender / f.upem;
  f.descent = -e.descender / f.upem;
  faces.set(key, f);
  return f;
}

function run(f, text, rtl) {
  const b = new hb.Buffer();
  b.addText(text);
  b.guessSegmentProperties();
  b.setDirection(rtl ? hb.Direction.RTL : hb.Direction.LTR);
  hb.shape(f.font, b);
  return b.getGlyphInfosAndPositions();
}
const has = (f, ch) => {
  let v = f.known.get(ch);
  if (v === undefined) f.known.set(ch, (v = (!f.range || f.range.some(([a, b]) => ch.codePointAt(0) >= a && ch.codePointAt(0) <= b)) && run(f, ch, false).every((g) => g.codepoint !== 0)));
  return v;
};
const glyph = (f, id) => {
  let g = f.glyphs.get(id);
  if (!g) f.glyphs.set(id, (g = parsePath(f.font.glyphToPath(id))));
  return g;
};
/** A letter of a font without a bold face, `px` pixels large, as Chrome makes it bold on Windows. Most fonts get a line
 *  round the letter, 1/24 of its size wide up to 9 pixels and 1/32 from 36 on (Skia). `widen`: the edges that look right
 *  and up move by whole pixels instead (DirectWrite). */
const bolder = (f, id, px) => {
  const key = `${id}*${px}`, unit = f.upem / px;
  let g = f.glyphs.get(key);
  if (g) return g;
  const own = glyph(f, id), p = flatten(own, [1, 0, 0, 1, 0, 0], new Poly(), f.upem / 2000), rings = (q, each) => q.ends.forEach((e, k) => each(k ? q.ends[k - 1] : 0, e));
  const area = (q) => {
    let a = 0;
    rings(q, (s, e) => { for (let i = s, j = e - 1; i < e; j = i++) a += q.x[j] * q.y[i] - q.x[i] * q.y[j]; });
    return a;
  };
  if (f.widen) {
    const side = area(p) > 0 ? 1 : -1, up = (Math.floor(px / 50) * unit) / 2, right = up + unit / 2, clamp = (v) => Math.max(-1, Math.min(1, v));
    g = [];
    rings(p, (s, e) => {
      const x = [], y = [];
      for (let i = s; i < e; i++) if (i === s || Math.abs(p.x[i] - x[x.length - 1]) + Math.abs(p.y[i] - y[y.length - 1]) > 1e-6) x.push(p.x[i]), y.push(p.y[i]);
      while (x.length > 1 && Math.abs(x[0] - x[x.length - 1]) + Math.abs(y[0] - y[y.length - 1]) < 1e-6) x.pop(), y.pop();
      const n = x.length, out = x.map((v, i) => {
        const j = (i + 1) % n, dx = x[j] - v, dy = y[j] - y[i], l = Math.hypot(dx, dy) || 1;
        return [(side * dy) / l, (-side * dx) / l];
      });
      for (let i = 0; i < n; i++) {
        const [a, b] = out[(i + n - 1) % n], [c, d] = out[i], q = Math.max(1e-3, 1 + a * c + b * d);
        g.push(i ? 1 : 0, x[i] + right * (1 + clamp((a + c) / q)), y[i] + up * (1 + clamp((b + d) / q)));
      }
      g.push(3);
    });
  } else {
    const k = 1 / 24 - ((1 / 24 - 1 / 32) * (Math.min(36, Math.max(9, px)) - 9)) / 27, edge = stroke(p, f.upem * k, 'butt', 'miter', 4, f.upem / 2000, new Poly());
    // the line runs the way the letter's outer edge does, so that together they are one shape
    const turn = area(p) * area(edge) < 0;
    g = [...own];
    rings(edge, (s, e) => {
      for (let i = s; i < e; i++) {
        const j = turn ? e - 1 - (i - s) : i;
        g.push(i === s ? 0 : 1, edge.x[j], edge.y[j]);
      }
      g.push(3);
    });
  }
  f.glyphs.set(key, g);
  return g;
};

/** Fonts of Windows that a film may name, by weight, and the general names as Chrome reads them. */
const WINDOWS = {
  arial: {400: 'arial.ttf', 700: 'arialbd.ttf', 900: 'ariblk.ttf'}, 'segoe ui': {300: 'segoeuil.ttf', 400: 'segoeui.ttf', 600: 'seguisb.ttf', 700: 'segoeuib.ttf', 900: 'seguibl.ttf'},
  tahoma: {400: 'tahoma.ttf', 700: 'tahomabd.ttf'}, 'times new roman': {400: 'times.ttf', 700: 'timesbd.ttf'}, 'courier new': {400: 'cour.ttf', 700: 'courbd.ttf'},
  'cambria math': {400: 'cambria.ttc', index: 1, widen: true}, 'segoe ui symbol': {400: 'seguisym.ttf'}, 'ms pgothic': {400: 'msgothic.ttc', index: 2, widen: true}, 'lucida sans unicode': {400: 'l_10646.ttf'},
};
const GENERAL = {'sans-serif': 'arial', serif: 'times new roman', monospace: 'courier new', 'system-ui': 'segoe ui', helvetica: 'arial', times: 'times new roman', courier: 'courier new'};
const SLANTED = {arial: {400: 'ariali.ttf', 700: 'arialbi.ttf'}, 'segoe ui': {400: 'segoeuii.ttf', 700: 'segoeuiz.ttf'}, 'times new roman': {400: 'timesi.ttf', 700: 'timesbi.ttf'}, 'courier new': {400: 'couri.ttf', 700: 'courbi.ttf'}};
function system(name, weight, italic) {
  const files = (italic && SLANTED[name]) || WINDOWS[name];
  if (!files || process.platform !== 'win32') return null;
  const {index, widen = false, ...by} = files, w = nearest(Object.keys(by).map(Number), weight), file = path.join(process.env.WINDIR || 'C:/Windows', 'Fonts', by[w]);
  if (!faces.has(file) && !fs.existsSync(file)) return null;
  const f = open(file, w, (q) => fs.readFileSync(q), index);
  return Object.assign(f, {system: true, widen, slanted: files === SLANTED[name]});
}
/** The font that Chrome takes on Windows for a sign that no font of the list has: asked of Chrome itself, sign by sign. */
function spare(ch, weight) {
  const c = ch.codePointAt(0), from = (a, b) => c >= a && c <= b;
  const name = /\p{Emoji}/u.test(ch) ? '' : from(0x2460, 0x24fe) ? 'ms pgothic' : from(0x2400, 0x2424) || from(0x2500, 0x2595) ? 'lucida sans unicode'
    : from(0x2190, 0x23ff) || from(0x25a0, 0x25ff) || from(0x27c0, 0x27ff) || from(0x2900, 0x2aff) ? 'cambria math' : '';
  for (const q of [name, 'segoe ui symbol', 'segoe ui']) {
    const f = q && system(q, weight);
    if (f && has(f, ch)) return f;
  }
  return null;
}

const weightOf = (w) => (w === 'bold' ? 700 : !w || w === 'normal' ? 400 : +w || 400);
/** The faces that a font-family list stands for, in the order in which a letter is looked for in them. */
function chain(family, weight, italic) {
  const out = [];
  let unread = '';
  for (const q of String(family || '').split(',')) {
    const k = q.trim().replace(/['"]/g, '').toLowerCase(), dir = k.replace(/\s+/g, '-');
    if (loaded[dir] || loaded[`${dir}-italic`]) out.push(...subsets(dir).map((s) => face(dir, weight, s, italic)));
    else out.push(system(GENERAL[k] || k, weight, italic));
    if (!out.some(Boolean) && installed(k)) unread ||= k;
  }
  // a browser ends every list with its standard font
  const found = [...out, system('times new roman', weight, italic)].filter(Boolean);
  // without a font of Windows, any font that the film loads is better than none
  if (!found.length) found.push(...Object.keys(loaded).filter((dir) => !dir.endsWith('-italic')).flatMap((dir) => subsets(dir).map((s) => face(dir, weight, s, italic))).filter(Boolean));
  if (!found.length) throw new Error(`No font for "${family}": import one, for example '@fontsource/inter/400.css'`);
  return Object.assign(found, {unread});
}
let there = null;
/** True when Windows seems to have the font `name`: a browser would draw with it, this file does not know it. */
function installed(name) {
  there ||= [path.join(process.env.WINDIR || 'C:/Windows', 'Fonts'), path.join(process.env.LOCALAPPDATA || '', 'Microsoft/Windows/Fonts')].flatMap((d) => (fs.existsSync(d) ? fs.readdirSync(d) : [])).map((f) => f.toLowerCase().replace(/[\s_-]/g, ''));
  const k = name.replace(/[\s_-]/g, '');
  return k.length > 2 && there.some((f) => f.startsWith(k));
}
const lines = new Cache(1e6, (L) => L.ops.length + 40);

/** Puts pieces with bidirectional levels in the order they are seen, from left to right. */
function reorder(runs) {
  for (let l = Math.max(0, ...runs.map((r) => r.level)); l > 0; l--)
    for (let a = 0; a < runs.length; a++) {
      if (runs[a].level < l) continue;
      let b = a;
      while (b + 1 < runs.length && runs[b + 1].level >= l) b++;
      runs.splice(a, b - a + 1, ...runs.slice(a, b + 1).reverse());
      a = b;
    }
  return runs;
}
/** The words of one line, {w} or {space}, from left to right. A word in a box of its own counts as one neutral sign. */
export function inOrder(row, rtl) {
  if (row.length < 2) return row;
  const parts = row.map((i) => (i.space ? ' ' : i.p.display === 'inline-block' ? '\ufffc' : i.w)), {levels} = bidi.getEmbeddingLevels(parts.join(''), rtl ? 'rtl' : 'ltr');
  let at = 0;
  return reorder(row.map((i, k) => {
    const level = levels[at];
    at += parts[k].length;
    return Object.assign(i, {level});
  }));
}

/** One line of text as path ops with its baseline at (0, 0) and its left edge at x = 0. `scale`: pixels for one unit. */
export function layout(text, {family, weight, size, rtl = false, italic = false, spacing = 0, scale = 1}) {
  const w = weightOf(weight), px = Math.max(1, Math.round(size * scale));
  let key = `${family}|${w}|${italic ? 'i' : ''}|${size}|${rtl}|${spacing}|${text}`, out = lines.get(key);
  if (out && out.bold && out.bold !== px) out = lines.get((key += `|${px}`));
  if (out) return out;
  const faces = chain(family, w, italic), [main] = faces;
  const levels = bidi.getEmbeddingLevels(text, rtl ? 'rtl' : 'ltr').levels;
  const runs = [];
  // the font that is found for the first sign that is missing serves the next ones too, if it has them
  let i = 0, missing = '', colour = '', bold = 0;
  const more = [];
  for (const ch of text) {
    let f = faces.find((q) => has(q, ch)) || more.find((q) => has(q, ch));
    if (!f && (f = spare(ch, w))) more.push(f);
    if (!f) {
      f = main;
      missing += ch;
    }
    if (/\p{Emoji_Presentation}/u.test(ch)) colour += ch;
    const last = runs[runs.length - 1];
    // a space goes with the word before it, but its width is that of the film's own font
    if (last && last.level === levels[i] && (last.f === f || (/\s/.test(ch) && !last.f.system && !f.system))) last.text += ch;
    else runs.push({f, level: levels[i], text: ch});
    i += ch.length;
  }
  reorder(runs);
  const ops = [], marks = [];
  let x = 0;
  for (const r of runs) {
    const k = size / r.f.upem, heavy = r.f.system ? w > r.f.weight + 200 : w >= 600 && r.f.weight < 600;
    // without slanted letters a browser leans the upright ones
    const slant = italic && !r.f.slanted ? 0.25 : 0;
    // letters that join are not set apart: a browser leaves out the spacing there
    const joined = spacing && /\p{Script=Arabic}/u.test(r.text);
    if (heavy) bold = px;
    for (const g of run(r.f, r.text, r.level % 2 === 1)) {
      const src = heavy ? bolder(r.f, g.codepoint, px) : glyph(r.f, g.codepoint), dx = x + g.xOffset * k, dy = -g.yOffset * k, from = ops.length;
      for (let q = 0; q < src.length; ) {
        const op = src[q++];
        ops.push(op);
        for (let c = op === 2 ? 3 : op === 3 ? 0 : 1; c > 0; c--, q += 2) ops.push(dx + (src[q] + slant * src[q + 1]) * k, dy - src[q + 1] * k);
      }
      if (dy) marks.push([from, ops.length, dy]);
      x += g.xAdvance * k + (g.xAdvance && !joined ? spacing : 0);
    }
  }
  out = {ops, marks, width: x, ascent: main.ascent * size, descent: main.descent * size, missing, colour, bold, unread: faces.unread};
  lines.set(key, out);
  return out;
}
