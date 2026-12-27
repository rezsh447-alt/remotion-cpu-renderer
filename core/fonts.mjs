/** The fonts that a film may use: its @font-face rules and FontFace objects with the files behind them, and the fonts of the computer. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as hb from 'harfbuzzjs';
import {fileOf} from './media.mjs';
import {Waiting} from './remote.mjs';
import {split} from './values.mjs';
import {unpack} from './woff2.mjs';

const files = new Map();
/** The font in a file: read once, however many rules and weights use it. */
function read(key, bytes, index = 0) {
  const k = `${key}#${index}`;
  let v = files.get(k);
  if (!v) {
    const face = new hb.Face(new hb.Blob(new Uint8Array(unpack(bytes()))), index);
    if (!face.upem || !face.referenceTable('cmap')?.length) throw new Error('it is no font');
    files.set(k, (v = {face, upem: face.upem, axes: face.getAxisInfos(), near: new Map()}));
  }
  return v;
}
/** How high the letters of a font go above and below the line and what lies between two lines, in its own units. Windows
 *  itself (DirectWrite) reads other numbers of the fonts that are installed there than those of a font that comes with a film. */
function heights({face}, font, installed) {
  const e = font.hExtents(), [o, h] = installed && process.platform === 'win32' ? ['OS/2', 'hhea'].map((t) => face.referenceTable(t)).map((t) => t?.length && new DataView(t.buffer, t.byteOffset, t.byteLength)) : [];
  if (!o || !h || o.byteLength < 78) return [e.ascender, -e.descender, Math.max(0, e.lineGap || 0)];
  if (o.getUint16(62) & 128) return [o.getInt16(68), -o.getInt16(70), Math.max(0, o.getInt16(72))];
  const up = o.getUint16(74), down = o.getUint16(76);
  return [up, down, Math.max(0, h.getInt16(8) - (up + down - h.getInt16(4) + h.getInt16(6)))];
}
/** One font at one weight. What is in its file is read when it is first asked for. */
export class Font {
  /** `sources`: functions that give [key, bytes, index, installed], tried in turn; `weight`: how heavy its letters are, `wide`: how wide, in percent;
   *  `range`: the only signs it is taken for; `up`, `down`, `between`, `grow`: what a rule says instead of the font. */
  constructor(sources, {weight = 400, wide = 100, range = null, slanted = false, up, down, between, grow = 1, axes = '', ...more} = {}) {
    Object.assign(this, {sources, weight, wide, range, slanted, up, down, between, grow, axes, ...more, glyphs: new Map(), known: new Map(), sizes: new Map()});
  }
  load() {
    let own, last, installed = false;
    for (const s of this.sources) try {
      const [key, bytes, index, here] = s();
      own = read(key, bytes, index);
      installed = !!here;
      break;
    } catch (e) {
      if (e instanceof Waiting) throw e;
      last = e;
    }
    const font = own ? new hb.Font(own.face) : null, set = (k, value) => Object.defineProperty(this, k, {value, writable: true, configurable: true});
    if (font && Object.keys(own.axes).length) {
      const at = {wght: this.weight, wdth: this.wide};
      for (const [, tag, v] of String(this.axes).matchAll(/["']?(\w{4})["']?\s+(-?[\d.]+)/g)) at[tag] = Number(v);
      if (this.slanted && !('slnt' in at) && own.axes.slnt && !own.axes.ital) at.slnt = own.axes.slnt.min;
      if (this.slanted && !('ital' in at) && own.axes.ital) at.ital = 1;
      font.setVariations(Object.entries(at).filter(([k]) => own.axes[k]).map(([k, v]) => new hb.Variation(k, Math.min(own.axes[k].max, Math.max(own.axes[k].min, v)))));
    }
    const [up, down, between] = font ? heights(own, font, installed) : [0, 0, 0];
    set('font', font);
    set('fault', last?.message);
    // Windows makes the letters of a font that also holds them as small pictures bold in a way of its own (see text.mjs)
    set('widen', installed && process.platform === 'win32' && !!own.face.referenceTable('EBLC')?.length);
    set('own', own);
    set('upem', (own?.upem || 1000) / this.grow);
    set('ascent', this.up === undefined ? up / this.upem : this.up * this.grow);
    set('descent', this.down === undefined ? down / this.upem : this.down * this.grow);
    set('gap', this.between === undefined ? between / this.upem : this.between * this.grow);
    return this;
  }
  /** The same font with its axes set as asked for, or as its letters' size asks for. */
  at(size, axes) {
    if (this.system || !this.own || !(axes || this.own.axes.opsz)) return this;
    const all = `${this.own.axes.opsz && !/opsz/.test(axes) ? `"opsz" ${Math.round(size * 10) / 10} ` : ''}${axes}`;
    let f = this.sizes.get(all);
    if (!f) {
      f = new Font(this.sources, {...this, axes: all, weight: this.weight});
      this.sizes.set(all, f);
    }
    return f;
  }
}
for (const k of ['font', 'fault', 'widen', 'own', 'upem', 'ascent', 'descent', 'gap']) Object.defineProperty(Font.prototype, k, {get() { return this.load()[k]; }});

/* ------------------------------------------------------------------------------------------------- the film's own fonts */

const READ = /^(woff2?|truetype|opentype|collection|(woff2?|truetype|opentype)-variations)$/i;
const WIDE = {'ultra-condensed': 50, 'extra-condensed': 62.5, condensed: 75, 'semi-condensed': 87.5, normal: 100, 'semi-expanded': 112.5, expanded: 125, 'extra-expanded': 150, 'ultra-expanded': 200};
/** How wide letters are to be, in percent: "condensed", "75%". */
export const wideOf = (v) => WIDE[v] ?? (/%/.test(v || '') ? parseFloat(v) : 100);
/** The signs that "U+0-7f, U+4??" names; null for all, which is also what a range means that is written wrongly. */
function signs(range) {
  const all = String(range || '').split(',').map((q) => q.trim().match(/^u\+(?:([\da-f]{1,6})(?:-([\da-f]{1,6}))?|(?=[\da-f?]{1,6}$)([\da-f]*)(\?+))$/i)).map((m) => m && (m[4] ? ['0', 'f'].map((c) => parseInt(m[3] + c.repeat(m[4].length), 16)) : [parseInt(m[1], 16), parseInt(m[2] ?? m[1], 16)]));
  return all.some((q) => !q || q[0] > q[1] || q[0] > 0x10ffff) || (all.length === 1 && !all[0][0] && all[0][1] >= 0x10ffff) ? null : all;
}
/** What a rule says, or a FontFace object, worked out: {family, lo, hi, thin, broad, slanted, range, sources, up, down, between, grow}. `src` may also be the bytes of a file. */
export function rule({family, src, weight = 'normal', style = 'normal', stretch = 'normal', range, up, down, between, grow}, publicDir) {
  const [lo, hi = lo] = String(weight).trim().split(/\s+/).map((v) => (v === 'bold' ? 700 : Number(v) || 400)), [thin, broad = thin] = String(stretch).trim().split(/\s+/).map(wideOf), share = (v) => (/%/.test(v || '') ? parseFloat(v) / 100 : undefined);
  const sources = typeof src !== 'string' ? [() => [src, () => Buffer.from(src.buffer ?? src, src.byteOffset ?? 0, src.byteLength)]] : split(src, ',').flatMap((s) => {
    const url = s.match(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/), own = s.match(/local\(\s*["']?([^"')]*)["']?\s*\)/), kind = s.match(/format\(\s*["']?([\w-]+)/);
    if (own) return [() => {
      const f = computer().find((q) => q.full === own[1].toLowerCase() || q.post === own[1].toLowerCase());
      if (!f) throw new Error('it is not installed');
      return [f.file, () => fs.readFileSync(f.file), f.index, true];
    }];
    const at = url && (url[1] ?? url[2] ?? url[3]);
    if (!at || (kind ? !READ.test(kind[1]) : /\.(eot|svg)([?#]|$)/i.test(at))) return [];
    return [() => {
      const file = fileOf(at.replace(/[?#].*$/, (q) => (/^(https?:)?\/\//.test(at) ? q.replace(/#.*$/, '') : '')), publicDir);
      return [file, () => fs.readFileSync(file)];
    }];
  });
  return {family: String(family).trim().replace(/^["']|["']$/g, '').toLowerCase(), lo, hi, thin, broad, slanted: /italic|oblique/.test(style), sources, up: share(up), down: share(down), between: share(between), grow: share(grow) || 1, open: new Map(), range: signs(range)};
}
let families = new Map(), now = [], state = 0;
/** Sets the rules that count from here on. Returns true when they are not the ones that counted before. */
export function useRules(list) {
  if (list.length === now.length && list.every((r, i) => r === now[i])) return false;
  now = [...list];
  state++;
  families = new Map();
  // of several rules for the same sign the last one counts
  for (const r of [...list].reverse()) (families.get(r.family) || families.set(r.family, []).get(r.family)).push(r);
  return true;
}
/** How far a weight that is there lies from the wanted one, as a browser sees it (CSS Fonts, font matching). */
function far(lo, hi, w) {
  if (lo <= w && w <= hi) return 0;
  const heavier = lo > w, d = heavier ? lo - w : w - hi;
  if (w >= 400 && w <= 500) return heavier && lo <= 500 ? d : heavier ? 2000 + d : 1000 + d;
  return heavier === w > 500 ? d : 1000 + d;
}
const off = (lo, hi, w) => (lo <= w && w <= hi ? 0 : lo > w === w > 100 ? Math.max(lo - w, w - hi) : 1000 + Math.max(lo - w, w - hi));
/** Those of a list that are nearest by width, then by slant, then by weight. */
function near(all, weight, italic, wide) {
  const least = (list, of) => {
    const best = Math.min(...list.map(of));
    return list.filter((r) => of(r) === best);
  };
  return least(least(least(all, (r) => off(r.thin, r.broad, wide)), (r) => (r.slanted === italic ? 0 : 1)), (r) => far(r.lo, r.hi, weight));
}
const within = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/** The fonts of a family of the film for a weight, one for each part of its signs; null when the film has no such family. */
export function own(family, weight, italic, wide = 100) {
  const all = families.get(family);
  return all ? near(all, weight, italic, wide).map((r) => {
    const w = within(weight, r.lo, r.hi), b = within(wide, r.thin, r.broad), key = `${w}|${b}`;
    if (!r.open.has(key)) r.open.set(key, new Font(r.sources, {weight: w, wide: b, range: r.range, slanted: r.slanted, up: r.up, down: r.down, between: r.between, grow: r.grow, family}));
    return r.open.get(key);
  }) : null;
}
/** Any font of the film at all, for a computer without fonts of its own. */
export const any = (weight, italic) => [...families.keys()].flatMap((f) => own(f, weight, italic));

/* ----------------------------------------------------------------------------------------------- the computer's fonts */

/** What stands for the general names of CSS: the first of these that is installed. */
const GENERAL = {
  'sans-serif': ['arial', 'helvetica', 'liberation sans', 'arimo', 'dejavu sans', 'noto sans'], serif: ['times new roman', 'times', 'liberation serif', 'tinos', 'dejavu serif', 'noto serif'],
  monospace: ['courier new', 'courier', 'liberation mono', 'cousine', 'dejavu sans mono', 'noto sans mono'], 'system-ui': ['segoe ui', '.sf ns', 'ubuntu', 'cantarell', 'noto sans', 'dejavu sans'],
  fantasy: ['impact'], 'ms sans serif': ['microsoft sans serif', 'ms sans serif'], 'ms serif': ['times new roman', 'ms serif'],
  helvetica: ['arial', 'helvetica', 'liberation sans', 'arimo'], times: ['times new roman', 'times', 'liberation serif', 'tinos'], courier: ['courier new', 'courier', 'liberation mono', 'cousine'],
};
if (process.platform === 'darwin') Object.assign(GENERAL, {helvetica: ['helvetica'], times: ['times'], courier: ['courier'], 'sans-serif': ['helvetica', 'arial'], serif: ['times', 'times new roman'], monospace: ['courier', 'courier new'], cursive: ['apple chancery'], fantasy: ['papyrus'], '-apple-system': ['.sf ns'], blinkmacsystemfont: ['.sf ns']});
const met = new Map();
/** A font of this computer, or null. */
export function system(name, weight, italic = false, wide = 100) {
  if (GENERAL[name]) {
    for (const q of GENERAL[name]) {
      const f = system(q === name ? `${q} ` : q, weight, italic, wide);
      if (f) return f;
    }
    return null;
  }
  const key = `${name}|${weight}|${italic}|${wide}`;
  if (!met.has(key)) met.set(key, find(name.trim(), weight, italic, wide));
  return met.get(key);
}
/** Windows takes the nearest font of a family, with width, slant and weight as three directions: a step of width counts 11, an italic 14, letters that
 *  are only leaned 7, and 100 of weight 5. Of two that are as near it takes the one that lies further out in the wanted direction. A family whose
 *  italics are all light has one of them made bold besides. */
function nearest(every, weight, italic, wide) {
  // what is wanted heavier than extra bold is looked for among the black ones first
  const black = weight > 800 ? every.filter((f) => f.lo > 800) : [], all = black.length ? black : every;
  const step = (v) => 11 * ([50, 62.5, 75, 87.5, 100, 112.5, 125, 150, 200].findIndex((q) => q >= v - 1) - 4), want = [step(wide), italic ? 14 : 0, (weight - 400) / 20];
  let best = null, by = null;
  const light = italic && !all.some((f) => f.slanted && f.lo >= 600);
  for (const f of all) for (const [lean, w] of f.slanted ? [[14, f.lo], ...(light ? [[14, 700]] : [])] : [[0, f.lo], ...(italic ? [[7, f.lo]] : [])]) {
    const v = [step(f.thin), lean, (w - 400) / 20], d = [-sum(v.map((q, i) => (q - want[i]) ** 2)), sum(v.map((q, i) => q * want[i])), ...v], i = by ? d.findIndex((q, k) => q !== by[k]) : 0;
    if (i >= 0 && (!by || d[i] > by[i])) [best, by] = [f, d];
  }
  return best;
}
const sum = (a) => a.reduce((x, y) => x + y, 0);
/** Weights that stand in a name: "Candara Light" is light, whatever the numbers in its file say. */
const SAID = [[/ (extra|ultra)-?light$/, 200], [/ semi-?light$/, 350], [/ light$/, 300], [/ thin$/, 100], [/ medium$/, 500], [/ (semi|demi)-?bold$/, 600], [/ (extra|ultra)-?bold$/, 800], [/ (black|heavy)$/, 900], [/ bold$/, 700]];
/** The family that a font of Windows belongs to when its name has a weight or a width at the end: "Segoe UI Light", "Arial Narrow". */
const kin = (name) => name.replace(/( (thin|(extra|ultra|semi|demi)?-?(light|bold)|medium|black|heavy|narrow|(ultra|extra|semi)?-?(condensed|expanded)))+$/, '');
function find(name, weight, italic, wide) {
  const windows = process.platform === 'win32', narrow = windows && name.match(/^(.+) ((ultra|extra|semi)?-?(condensed|expanded)|narrow)$/), all = computer().filter((f) => f.names.includes(narrow ? narrow[1] : name));
  if (narrow && all.length) wide = WIDE[narrow[2].replace(/^(ultra|extra|semi)-?/, '$1-').replace('narrow', 'condensed')];
  if (!all.length) {
    const said = windows && SAID.find(([is]) => is.test(name));
    return said ? find(name.replace(said[0], ''), said[1], italic, wide) : null;
  }
  const [f] = windows ? [nearest(all, weight, italic, wide)] : near(all, weight, italic, wide);
  return new Font([() => [f.file, () => fs.readFileSync(f.file), f.index, true]], {weight: within(weight, f.lo, f.hi), wide: within(wide, f.thin, f.broad), axes: f.axes, system: true, slanted: f.slanted});
}

const HOMES = {
  win32: [path.join(process.env.WINDIR || 'C:/Windows', 'Fonts'), path.join(process.env.LOCALAPPDATA || '', 'Microsoft/Windows/Fonts')],
  darwin: ['/System/Library/Fonts', '/Library/Fonts', path.join(os.homedir(), 'Library/Fonts')],
}[process.platform] || ['/usr/share/fonts', '/usr/local/share/fonts', path.join(os.homedir(), '.fonts'), path.join(os.homedir(), '.local/share/fonts')];
let list = null;
/** Every font that is installed: {file, index, names, full, post, lo, hi, thin, broad, slanted, axes}. Looked through once and remembered on the disk. */
export function computer() {
  if (list) return list;
  const dirs = [], walk = (d) => {
    let all;
    try {
      all = fs.readdirSync(d, {withFileTypes: true});
      dirs.push([d, fs.statSync(d).mtimeMs]);
    } catch {
      return [];
    }
    return all.flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.(ttf|otf|ttc|otc)$/i.test(e.name) ? [path.join(d, e.name)] : []));
  };
  const found = HOMES.flatMap(walk), key = JSON.stringify([4, dirs]), store = path.join(process.cwd(), 'node_modules', '.cache', 'remotion-cpu-renderer', 'fonts.json');
  try {
    const old = JSON.parse(fs.readFileSync(store, 'utf8'));
    if (old.key === key) return (list = old.list);
  } catch { /* looked through for the first time */ }
  list = found.flatMap((f) => {
    try {
      return describe(f);
    } catch {
      return [];
    }
  });
  fs.mkdirSync(path.dirname(store), {recursive: true});
  const part = `${store}.${process.pid}.${Math.random().toString(36).slice(2)}`;
  fs.writeFileSync(part, JSON.stringify({key, list}));
  try {
    fs.renameSync(part, store);
  } catch {
    fs.rmSync(part, {force: true}); // another thread was first
  }
  return list;
}
/** What the fonts in a file are called, without reading all of it. */
function describe(file) {
  const h = fs.openSync(file, 'r'), at = (from, n) => {
    const b = Buffer.alloc(n);
    fs.readSync(h, b, 0, n, from);
    return b;
  };
  try {
    const top = at(0, 12), many = top.toString('latin1', 0, 4) === 'ttcf', places = many ? Array.from({length: top.readUInt32BE(8)}, (_, i) => at(12 + 4 * i, 4).readUInt32BE(0)) : [0];
    return places.flatMap((from, index) => {
      const n = at(from, 12).readUInt16BE(4), dir = at(from + 12, 16 * n), tables = Object.fromEntries(Array.from({length: n}, (_, i) => [dir.toString('latin1', 16 * i, 16 * i + 4), [dir.readUInt32BE(16 * i + 8), dir.readUInt32BE(16 * i + 12)]]));
      const names = at(...tables.name), os2 = tables['OS/2'] ? at(tables['OS/2'][0], 64) : null, out = {file, index, names: [], full: '', post: '', slanted: !!os2 && (os2.readUInt16BE(62) & 1) === 1};
      out.lo = out.hi = os2?.readUInt16BE(4) || 400;
      out.thin = out.broad = [50, 62.5, 75, 87.5, 100, 112.5, 125, 150, 200][(os2?.readUInt16BE(6) || 5) - 1] ?? 100;
      const said = {};
      for (let i = 0; i < names.readUInt16BE(2); i++) {
        const [who, , , id, size, off] = Array.from({length: 6}, (_, k) => names.readUInt16BE(6 + 12 * i + 2 * k));
        if (![1, 4, 6, 16, 21].includes(id) && (id < 256 || !tables.fvar)) continue;
        const raw = names.subarray(names.readUInt16BE(4) + off, names.readUInt16BE(4) + off + size), text = (who === 1 ? raw.toString('latin1') : Buffer.from(raw).swap16().toString('utf16le')).toLowerCase();
        if (id === 4) out.full ||= text;
        else if (id === 6) out.post ||= text;
        else if (id > 255) said[id] ??= text;
        else if (!out.names.includes(text)) out.names.push(text);
        if (id === 1 || id === 16) said[id] ??= text;
      }
      // a family that is not named apart from its weight: "Candara Light"
      const family = said[16] ? '' : kin(said[1] || '');
      if (family && !out.names.includes(family)) out.names.push(family);
      if (process.platform === 'win32' && out.lo === 400) out.lo = out.hi = SAID.find(([is]) => is.test(said[1] || ''))?.[1] ?? 400;
      if (!tables.fvar) return out;
      // a font with axes: Windows lists it as many fonts, one for each of its named places on them
      const v = at(...tables.fvar), count = v.readUInt16BE(8), size = v.readUInt16BE(10), first = v.readUInt16BE(4), each = v.readUInt16BE(14), axes = Array.from({length: count}, (_, i) => first + size * i).map((o) => [v.toString('latin1', o, o + 4), v.readInt32BE(o + 4) / 65536, v.readInt32BE(o + 12) / 65536]);
      for (const [tag, lo, hi] of axes) if (tag === 'wght') Object.assign(out, {lo, hi}); else if (tag === 'wdth') Object.assign(out, {thin: lo, broad: hi});
      const named = process.platform === 'win32' ? Array.from({length: v.readUInt16BE(12)}, (_, i) => Object.fromEntries(axes.map(([tag], k) => [tag, v.readInt32BE(first + size * count + each * i + 4 + 4 * k) / 65536]))) : [];
      // (Chrome does not find the narrowest letters of Bahnschrift by any name or width)
      return named.length ? named.filter((q) => !(q.wdth < 80)).map((q) => {
        const more = tables.STAT ? called(at(...tables.STAT), q, said) : '', w = q.wght ?? out.lo, b = q.wdth ?? out.thin;
        return {...out, names: more ? [`${said[16] ?? said[1]}${more}`] : out.names, lo: w, hi: w, thin: b, broad: b, slanted: out.slanted || q.ital === 1 || !!q.slnt, axes: Object.entries(q).map(([k, x]) => `"${k}" ${x}`).join(', ')};
      }) : out;
    });
  } finally {
    fs.closeSync(h);
  }
}
/** What a place on the axes of a font adds to the name of its family: "display" for the letters of Segoe UI Variable that are made for large sizes. */
function called(t, place, said) {
  const size = t.readUInt16BE(4), from = t.readUInt32BE(8), list = t.readUInt32BE(14), out = [];
  for (let i = 0; i < t.readUInt16BE(12); i++) {
    const o = list + t.readUInt16BE(list + 2 * i), a = from + size * t.readUInt16BE(o + 2), tag = t.toString('latin1', a, a + 4);
    if (t.readUInt16BE(o) > 3 || /^(wght|wdth|ital|slnt)$/.test(tag) || place[tag] === undefined) continue;
    const far = Math.abs(t.readInt32BE(o + 8) / 65536 - place[tag]), q = out.find((e) => e.tag === tag);
    if (!q) out.push({tag, far, name: said[t.readUInt16BE(o + 6)]});
    else if (far < q.far) Object.assign(q, {far, name: said[t.readUInt16BE(o + 6)]});
  }
  return out.filter((q) => q.name).map((q) => ` ${q.name}`).join('');
}
