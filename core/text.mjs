/** Text as outlines: HarfBuzz shaping, bidirectional runs, and which font each sign is taken from. */
import bidiFactory from 'bidi-js';
import * as hb from 'harfbuzzjs';
import {Cache} from './cache.mjs';
import {any, own, system, useRules, wideOf} from './fonts.mjs';
import {flatten, parsePath, Poly, stroke} from './geom.mjs';

const bidi = bidiFactory();
/** The fonts that count from here on (see rule() in fonts.mjs). */
export const useFonts = (rules) => void (useRules(rules) && lines.clear());

const sets = new Map();
/** The OpenType features of a text: "tnum=1,liga=0". */
function features(tags) {
  let v = sets.get(tags);
  if (!v) sets.set(tags, (v = tags.split(',').filter(Boolean).map((t) => new hb.Feature(t.slice(0, 4), Number(t.slice(5))))));
  return v;
}
/** What the old `kern` table of a font says of letters that stand side by side: a Map from both to how much closer they go. Null when its newer
 *  table (GPOS) has a word on that for the writing of the text. HarfBuzz is built without this here. */
function pairs({face, near}, text) {
  const kind = [['latn', /\p{Script=Latin}/u], ['cyrl', /\p{Script=Cyrillic}/u], ['grek', /\p{Script=Greek}/u], ['arab', /\p{Script=Arabic}/u], ['hebr', /\p{Script=Hebrew}/u]].map(([k, is]) => [k, text.search(is)]).filter(([, at]) => at >= 0).sort((a, b) => a[1] - b[1])[0]?.[0] ?? 'DFLT';
  if (near.has(kind)) return near.get(kind);
  let out = null;
  const t = face.referenceTable('kern'), v = t?.length ? new DataView(t.buffer, t.byteOffset, t.byteLength) : null, scripts = face.getTableScriptTags('GPOS'), i = [kind, 'DFLT', 'dflt', 'latn'].map((k) => scripts.indexOf(k)).find((k) => k >= 0);
  if (v && v.getUint16(0) === 0 && (i === undefined || !face.getLanguageFeatureTags('GPOS', i, 0xffff).includes('kern'))) {
    out = new Map();
    for (let k = 0, at = 4; k < v.getUint16(2) && at + 14 <= t.length; k++) {
      // from left to right, a value for each pair
      if ((v.getUint16(at + 4) & 0xff07) === 1) for (let n = v.getUint16(at + 6), o = at + 14; n-- > 0 && o + 6 <= t.length; o += 6) out.set(v.getUint32(o), (out.get(v.getUint32(o)) || 0) + v.getInt16(o + 4));
      at += v.getUint16(at + 2);
    }
  }
  near.set(kind, out);
  return out;
}
function run(f, text, rtl, tags) {
  const b = new hb.Buffer();
  b.addText(text);
  b.guessSegmentProperties();
  b.setDirection(rtl ? hb.Direction.RTL : hb.Direction.LTR);
  hb.shape(f.font, b, tags ? features(tags) : undefined);
  const out = b.getGlyphInfosAndPositions(), closer = out.length > 1 && !/kern=0/.test(tags) && pairs(f.own, text);
  if (closer) for (let i = 0, k; i < out.length - 1; i = k) {
    for (k = i + 1; k < out.length - 1 && !out[k].xAdvance; ) k++;
    out[i].xAdvance += closer.get(out[i].codepoint * 65536 + out[k].codepoint) || 0;
  }
  return out;
}
const has = (f, ch) => {
  let v = f.known.get(ch);
  if (v === undefined) f.known.set(ch, (v = (!f.range || f.range.some(([a, b]) => ch.codePointAt(0) >= a && ch.codePointAt(0) <= b)) && !!f.font && run(f, ch, false).every((g) => g.codepoint !== 0)));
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

/** Fonts with many signs, on computers without Windows. */
const ELSEWHERE = process.platform === 'win32' ? [] : ['dejavu sans', 'noto sans', 'noto sans arabic', 'geeza pro', 'arial unicode ms'];
/** The font that Chrome takes on Windows for a sign that no font of the list has: asked of Chrome itself, sign by sign. */
function spare(ch, weight) {
  const c = ch.codePointAt(0), from = (a, b) => c >= a && c <= b;
  const name = /\p{Emoji}/u.test(ch) ? '' : from(0x2460, 0x24fe) ? 'ms pgothic' : from(0x2400, 0x2424) || from(0x2500, 0x2595) ? 'lucida sans unicode'
    : from(0x2190, 0x23ff) || from(0x25a0, 0x25ff) || from(0x27c0, 0x27ff) || from(0x2900, 0x2aff) ? 'cambria math' : '';
  for (const q of [name, 'segoe ui symbol', 'segoe ui', ...ELSEWHERE]) {
    const f = q && system(q, weight);
    if (f && has(f, ch)) return f;
  }
  return null;
}

const weightOf = (w) => (w === 'bold' ? 700 : !w || w === 'normal' ? 400 : +w || 400);
/** The fonts that a font-family list stands for, in the order in which a sign is looked for in them. */
function chain(family, weight, italic, wide) {
  const out = [];
  for (const q of String(family || '').split(',')) {
    const k = q.trim().replace(/['"]/g, '').toLowerCase();
    if (k) out.push(...(own(k, weight, italic, wide) || [system(k, weight, italic, wide)]));
  }
  // a browser ends every list with its standard font
  const found = [...out, system('serif', weight, italic, wide)].filter(Boolean);
  // without a font of the computer, any font of the film is better than none
  if (!found.length) found.push(...any(weight, italic));
  if (!found.length) throw new Error(`No font for "${family}": import one, for example '@fontsource/inter/400.css'`);
  return found;
}
/** What a style says about the features and axes of its font. */
const tunes = new Map(), NUMBERS = {'tabular-nums': 'tnum', 'proportional-nums': 'pnum', 'lining-nums': 'lnum', 'oldstyle-nums': 'onum', 'slashed-zero': 'zero', ordinal: 'ordn', 'diagonal-fractions': 'frac', 'stacked-fractions': 'afrc',
  'small-caps': 'smcp', 'all-small-caps': 'smcp', 'petite-caps': 'pcap', unicase: 'unic', 'titling-caps': 'titl'};
export function tune(s, spacing) {
  const say = [s.fontVariant, s.fontVariantNumeric, s.fontVariantCaps, s.fontVariantLigatures, s.fontKerning === 'none' ? 'no-kern' : '', s.fontFeatureSettings, s.fontVariationSettings, s.fontStretch, s.fontSynthesis];
  if (!spacing && !say.some((v) => v && v !== 'normal')) return NONE;
  const key = `${spacing ? 1 : 0}|${say.join('|')}`;
  let v = tunes.get(key);
  if (!v) {
    // letters that are set apart do not join into one sign
    const tags = spacing ? {liga: 0, clig: 0} : {};
    for (const w of say.slice(0, 5).join(' ').split(/\s+/)) {
      if (NUMBERS[w]) tags[NUMBERS[w]] = 1;
      if (w === 'all-small-caps') tags.c2sc = 1;
      if (w === 'none' || w === 'no-common-ligatures') tags.liga = tags.clig = 0;
      if (w === 'common-ligatures') tags.liga = tags.clig = 1;
      if (w === 'none' || w === 'no-contextual') tags.calt = 0;
      if (w === 'discretionary-ligatures') tags.dlig = 1;
      if (w === 'no-kern') tags.kern = 0;
    }
    for (const [, tag, on] of String(s.fontFeatureSettings || '').matchAll(/["'](\w{4})["']\s*(on|off|\d+)?/g)) tags[tag] = on === 'off' ? 0 : on === 'on' || on === undefined ? 1 : Number(on);
    v = {tags: Object.entries(tags).map(([k, n]) => `${k}=${n}`).join(','), axes: /["']/.test(s.fontVariationSettings || '') ? s.fontVariationSettings : '', wide: wideOf(s.fontStretch), fake: String(s.fontSynthesis || 'weight style')};
    tunes.set(key, v);
  }
  return v;
}
const NONE = {tags: '', axes: '', wide: 100, fake: 'weight style'};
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

/** One line of text as path ops with its baseline at (0, 0) and its left edge at x = 0. `scale`: pixels for one unit; `apart`: every word and
 *  every space for itself, so that a letter does not move closer to a space; `words`: how much wider every space is; `each`: is told the ops of every sign, where it stands and its font. */
export function layout(text, {family, weight, size, rtl = false, italic = false, spacing = 0, words = 0, scale = 1, tags = '', axes = '', wide = 100, fake = 'weight style', apart = false, each}) {
  const w = weightOf(weight), px = Math.max(1, Math.round(size * scale));
  let key = `${family}|${w}|${italic ? 'i' : ''}|${size}|${rtl}|${spacing}|${words}|${tags}|${axes}|${wide}|${fake}|${apart ? 1 : ''}|${text}`, out = lines.get(key);
  if (out && out.bold && out.bold !== px) out = lines.get((key += `|${px}`));
  if (out && !each) return out;
  // the font that a space comes from gives the line its height
  const faces = chain(family, w, italic, wide), main = faces.find((f) => has(f, ' ')) || faces.find((f) => f.font) || faces[0];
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
    if (last && last.level === levels[i] && last.f === f) last.text += ch;
    else runs.push({f, level: levels[i], text: ch});
    i += ch.length;
  }
  reorder(runs);
  const ops = [], marks = [], starts = [], at = [];
  let x = 0;
  for (const r of runs) {
    r.f = r.f.at(size, axes);
    const k = size / r.f.upem, heavy = w >= 600 && r.f.weight < 600 && fake.includes('weight');
    // without slanted letters a browser leans the upright ones
    const slant = italic && !r.f.slanted && fake.includes('style') ? 0.25 : 0;
    // letters that join are not set apart: a browser leaves out the spacing there
    const joined = spacing && /\p{Script=Arabic}/u.test(r.text);
    if (heavy) bold = px;
    const back = r.level % 2 === 1, pieces = apart ? r.text.split(/(\s)/).filter(Boolean) : [r.text], blank = words && /[\s\u00a0]/.test(r.text) ? run(r.f, ' ', false)[0]?.codepoint : -1;
    for (const g of (back ? pieces.reverse() : pieces).flatMap((q) => run(r.f, q, back, tags))) {
      const src = heavy ? bolder(r.f, g.codepoint, px) : glyph(r.f, g.codepoint), dx = x + g.xOffset * k, dy = -g.yOffset * k, from = ops.length;
      starts.push(from);
      at.push(dx);
      for (let q = 0; q < src.length; ) {
        const op = src[q++];
        ops.push(op);
        for (let c = op === 2 ? 3 : op === 3 ? 0 : 1; c > 0; c--, q += 2) ops.push(dx + (src[q] + slant * src[q + 1]) * k, dy - src[q + 1] * k);
      }
      if (dy) marks.push([from, ops.length, dy]);
      if (each) each(ops.slice(from), dx, dy, r.f);
      x += (g.xAdvance + (heavy && r.f.widen && src.length ? Math.round(r.f.upem / 50) : 0)) * k + (g.xAdvance && !joined ? spacing : 0) + (g.codepoint === blank ? words : 0);
    }
  }
  // {up, down, between} of the fonts that its letters come from: a line that is as high as they need asks for all of them
  const high = [...new Set([main, ...runs.map((r) => r.f)])].map((f) => ({up: f.ascent * size, down: f.descent * size, between: f.gap * size}));
  // `starts`, `at`: where each sign begins in `ops`, and where it stands
  out = {ops, marks, starts, at, main, width: x, ascent: high[0].up, descent: high[0].down, high, missing, colour, bold};
  lines.set(key, out);
  return out;
}
