/** CSS lengths and shorthands. Every property ends as the long names that core/layout.mjs and core/svg.mjs read. */
import {Cache} from './cache.mjs';

/** Splits at top-level commas, spaces or slashes, keeping brackets and quotes whole. */
export const split = (s, sep = ' ') => {
  const out = [];
  let depth = 0, cur = '', quote = '';
  for (const c of String(s)) {
    if (quote) quote = c === quote ? '' : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    if (!depth && !quote && (sep === ' ' ? /\s/.test(c) : c === sep)) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
};

/** The size of the picture, for vw and vh. */
let view = [1920, 1080];
export const setView = (w, h) => void (view = [w, h]);

const PX = {px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6, rem: 16};
const LINEAR = {'%': (n, rel) => (n * rel) / 100, em: (n, _, size) => n * size, ch: (n, _, size) => (n * size) / 2, ex: (n, _, size) => (n * size) / 2, lh: (n, _, size) => n * size * 1.2,
  vw: (n) => (n * view[0]) / 100, vh: (n) => (n * view[1]) / 100, vmin: (n) => (n * Math.min(...view)) / 100, vmax: (n) => (n * Math.max(...view)) / 100};
for (const k of ['s', 'l', 'd']) for (const q of ['vw', 'vh', 'vmin', 'vmax']) LINEAR[k + q] = LINEAR[q];
LINEAR.cqw = LINEAR.vw;
LINEAR.cqh = LINEAR.vh;

/** An expression as {f(rel, size), unit}: unit '' is a bare number, 'px' an absolute length, 'mix' anything that depends on
 *  where it stands. Null when it is no expression. */
function parse(text) {
  const t = text.match(/[a-z-]+\(|infinity|pi\b|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?(?:%|[a-z]+)?|[-+*/(),]/gi);
  if (!t || t.join('').length !== text.replace(/\s+/g, '').length) return null;
  let i = 0;
  const both = (a, b, f) => ({f: (r, s) => f(a.f(r, s), b.f(r, s)), unit: a.unit === b.unit ? a.unit : a.unit === '' || b.unit === '' ? a.unit || b.unit : 'mix'});
  const atom = () => {
    const q = t[i++];
    if (q === undefined) throw 0;
    if (q === '-' || q === '+') {
      const a = atom();
      return q === '-' ? {f: (r, s) => -a.f(r, s), unit: a.unit} : a;
    }
    if (q === '(' || q.endsWith('(')) {
      const name = q.slice(0, -1).toLowerCase(), args = [sum()];
      while (t[i] === ',') i++, args.push(sum());
      if (t[i++] !== ')') throw 0;
      if (!name || name === 'calc' || name === '-webkit-calc') return args[0];
      const F = {min: Math.min, max: Math.max, clamp: (a, b, c) => Math.max(a, Math.min(b, c)), abs: Math.abs, round: (a, b = 1) => Math.round(a / b) * b, mod: (a, b) => a - b * Math.floor(a / b), sqrt: Math.sqrt, pow: Math.pow, sin: Math.sin, cos: Math.cos}[name];
      if (!F) throw 0;
      return {f: (r, s) => F(...args.map((a) => a.f(r, s))), unit: args.reduce((u, a) => (a.unit === u ? u : 'mix'), args[0].unit)};
    }
    if (/^infinity$/i.test(q)) return {f: () => 1e9, unit: ''};
    if (/^pi$/i.test(q)) return {f: () => Math.PI, unit: ''};
    const m = q.match(/^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(.*)$/i);
    if (!m) throw 0;
    const n = +m[1], u = m[2].toLowerCase();
    if (!u) return {f: () => n, unit: ''};
    if (PX[u]) return {f: () => n * PX[u], unit: 'px'};
    if (LINEAR[u]) return {f: (r, s) => LINEAR[u](n, r, s), unit: 'mix'};
    if (/^(deg|turn|rad|grad|s|ms)$/.test(u)) return {f: () => n, unit: u};
    throw 0;
  };
  const product = () => {
    let a = atom();
    while (t[i] === '*' || t[i] === '/') {
      const o = t[i++], b = atom();
      a = both(a, b, o === '*' ? (x, y) => x * y : (x, y) => x / y);
    }
    return a;
  };
  const sum = () => {
    let a = product();
    // "a -5px": a sign that belongs to the number is a minus as well
    while (i < t.length && t[i] !== ')' && t[i] !== ',') {
      const o = t[i] === '-' ? -1 : 1;
      if (t[i] === '+' || t[i] === '-') i++;
      else if (!/^[-+]/.test(t[i])) throw 0;
      a = both(a, product(), (x, y) => x + o * y);
    }
    return a;
  };
  try {
    const v = sum();
    return i === t.length ? v : null;
  } catch {
    return null;
  }
}
const parsed = new Cache(5000);
const read = (v) => {
  let q = parsed.get(v);
  if (q === undefined) q = parsed.set(v, parse(v.trim()));
  return q;
};

/** A length in pixels. `rel`: what 100% is (undefined: not known, and a percentage is then no length), `size`: 1em.
 *  Undefined for auto, for words and for what is not given. */
export function len(v, rel, size = 16) {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string') return undefined;
  const q = read(v);
  if (!q) return undefined;
  const n = q.f(rel, size);
  return Number.isNaN(n) ? undefined : Math.max(-1e7, Math.min(1e7, n));
}
/** calc() and the like inside a longer value, as plain numbers where they do not depend on where they stand. */
export function simplify(v) {
  if (typeof v !== 'string' || !/\b(calc|min|max|clamp|round|infinity)\(/.test(v)) return v;
  let out = '', i = 0;
  const re = /(^|[\s,(])(calc|min|max|clamp|round)\(/g;
  for (let m; (m = re.exec(v)); ) {
    const from = m.index + m[1].length;
    let depth = 0, j = from;
    for (; j < v.length; j++) if (v[j] === '(') depth++; else if (v[j] === ')' && !--depth) break;
    const q = read(v.slice(from, j + 1));
    if (!q || q.unit === 'mix') continue;
    out += v.slice(i, from) + `${+Math.max(-1e7, Math.min(1e7, q.f(0, 0))).toFixed(10)}${q.unit}`;
    i = re.lastIndex = j + 1;
  }
  return out + v.slice(i);
}

const SIDES = ['Top', 'Right', 'Bottom', 'Left'], CORNERS = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'];
const four = (v) => {
  const a = typeof v === 'string' ? split(v) : [v];
  return [a[0], a[1] ?? a[0], a[2] ?? a[0], a[3] ?? a[1] ?? a[0]];
};
const LINE = /^(none|hidden|solid|dashed|dotted|double|groove|ridge|inset|outset)$/, isLen = (v) => typeof v === 'number' || /^([-+.\d]|calc\(|min\(|max\(|clamp\()/.test(v) || /^(thin|medium|thick)$/.test(v);
const thick = (v) => ({thin: 1, medium: 3, thick: 5}[v] ?? v);
/** "2px solid red" in any order. */
const line = (v) => {
  const o = {w: 'medium', s: 'none', c: 'currentColor'};
  for (const q of typeof v === 'string' ? split(v) : [v]) if (LINE.test(q)) o.s = q; else if (isLen(q)) o.w = q; else o.c = q;
  return o;
};
const TWO = {Inline: ['Left', 'Right'], Block: ['Top', 'Bottom']};
const PLACE = {placeItems: ['alignItems', 'justifyItems'], placeContent: ['alignContent', 'justifyContent'], placeSelf: ['alignSelf', 'justifySelf']};
const SIZE = {inlineSize: 'width', blockSize: 'height', minInlineSize: 'minWidth', maxInlineSize: 'maxWidth', minBlockSize: 'minHeight', maxBlockSize: 'maxHeight'};
const RULES = /^(none|underline|overline|line-through|blink)$/, WAYS = /^(solid|double|dotted|dashed|wavy)$/;
const REPEAT = /^(repeat|no-repeat|repeat-x|repeat-y|space|round)$/, BOX = /^(border|padding|content)-box$|^text$/;

const EACH = (name, tail) => SIDES.map((s) => `${name}${s}${tail}`), ROUND = CORNERS.map((c) => `border${c}Radius`), BIG = ['width', 'height', 'minWidth', 'maxWidth', 'minHeight', 'maxHeight', 'fontSize', 'rowGap', 'columnGap', 'flexBasis', 'outlineWidth', 'perspective', ...EACH('padding', ''), ...EACH('border', 'Width'), ...ROUND];
/** What has to be a length, and what may not be below nothing. A browser leaves out a line of CSS that says otherwise. */
const LENGTHS = new Set([...BIG, 'top', 'right', 'bottom', 'left', ...EACH('margin', ''), 'letterSpacing', 'wordSpacing', 'textIndent', 'outlineOffset']), ABOVE = new Set([...BIG, 'flexGrow', 'flexShrink', 'lineHeight']);
const below = (v) => (typeof v === 'number' ? v < 0 : typeof v === 'string' && /^-[\d.]*[1-9]/.test(v)), bare = (v) => typeof v === 'string' && /^[-+]?[\d.]+(e[-+]?\d+)?$/i.test(v) && Number(v) !== 0;
const wrong = (k, v) => (below(v) && ABOVE.has(k)) || (bare(v) && LENGTHS.has(k)) || (typeof v === 'number' && !Number.isFinite(v));
/** Names from before a property was settled that mean the same: WebkitClipPath. */
const OLD = /^Webkit(ClipPath|Filter|Transform\w*|BoxShadow|BoxSizing|Border(?:Top|Bottom)?(?:Left|Right)?Radius|Flex\w*|Align\w+|Justify\w+|Order|Background(?:Size|Origin|Clip)|Opacity|Perspective\w*|BackfaceVisibility)$/;
export const today = (k) => {
  const m = k.charCodeAt(0) === 87 && k.match(OLD);
  return m ? m[1][0].toLowerCase() + m[1].slice(1) : k;
};

function put(out, k, v, rtl) {
  const set = (q, x) => {
    if (typeof x === 'number' ? !(x >= 0 && x < Infinity) && wrong(q, x) : typeof x === 'string' && x.charCodeAt(0) < 58 && wrong(q, x)) return;
    delete out[q]; // the last one that is said stands last
    out[q] = x;
  };
  // one wrong length spoils the whole line
  if ((typeof v === 'string' ? v.charCodeAt(0) < 58 : v < 0) && /^(padding|border|gap|gridGap|flex)/.test(k) && (typeof v === 'string' ? split(v.replace(/\//g, ' ')) : [v]).some((q) => below(q) || (k !== 'flex' && !/Color$|^flex/.test(k) && bare(q)))) return undefined;
  const sides = (name, tail, list) => SIDES.forEach((s, i) => set(name ? `${name}${s}${tail}` : s.toLowerCase(), list[i]));
  const side = (s) => (s === 'InlineStart' ? (rtl ? 'Right' : 'Left') : s === 'InlineEnd' ? (rtl ? 'Left' : 'Right') : s === 'BlockStart' ? 'Top' : 'Bottom');
  let m;
  if (k === 'padding' || k === 'margin') return sides(k, '', four(v));
  if (k === 'inset') return sides('', '', four(v));
  if ((m = k.match(/^(padding|margin|inset)(Inline|Block)(Start|End)?$/))) {
    const own = (s) => (m[1] === 'inset' ? s.toLowerCase() : m[1] + s);
    if (m[3]) return set(own(side(m[2] + m[3])), v);
    const [a, b = a] = typeof v === 'string' ? split(v) : [v], [p, q] = TWO[m[2]];
    set(own(rtl && m[2] === 'Inline' ? q : p), a);
    return set(own(rtl && m[2] === 'Inline' ? p : q), b);
  }
  if (k === 'border' || (m = k.match(/^border(Top|Right|Bottom|Left|Inline|Block|InlineStart|InlineEnd|BlockStart|BlockEnd)$/))) {
    const o = line(v ?? 'none');
    for (const s of k === 'border' ? SIDES : TWO[m[1]] || (SIDES.includes(m[1]) ? [m[1]] : [side(m[1])])) set(`border${s}Width`, thick(o.w)), set(`border${s}Style`, o.s), set(`border${s}Color`, o.c);
    return undefined;
  }
  if ((m = k.match(/^border(Inline|Block)(Start|End)?(Width|Style|Color)$/))) {
    const [a, b = a] = typeof v === 'string' ? split(v) : [v], list = m[2] ? [side(m[1] + m[2])] : TWO[m[1]];
    return list.forEach((s, i) => set(`border${s}${m[3]}`, thick(i ? b : a)));
  }
  if ((m = k.match(/^border(Width|Style|Color)$/))) return sides('border', m[1], four(v).map(thick));
  if (k === 'borderRadius') {
    const [a, b = a] = typeof v === 'string' ? split(v, '/') : [v], x = four(a), y = four(b);
    return CORNERS.forEach((c, i) => set(`border${c}Radius`, x[i] === y[i] ? x[i] : `${x[i]} ${y[i]}`));
  }
  if ((m = k.match(/^border(Start|End)(Start|End)Radius$/))) return set(`border${m[1] === 'Start' ? 'Top' : 'Bottom'}${(m[2] === 'Start') !== !!rtl ? 'Left' : 'Right'}Radius`, v);
  if (k === 'gap' || k === 'gridGap') {
    const [a, b = a] = typeof v === 'string' ? split(v) : [v];
    set('rowGap', a);
    return set('columnGap', b);
  }
  if (PLACE[k]) {
    const [a, b = a] = split(v);
    set(PLACE[k][0], a);
    return set(PLACE[k][1], b);
  }
  if (SIZE[k]) return set(SIZE[k], v);
  if (k === 'overflow') {
    const [a, b = a] = split(v);
    set('overflowX', a);
    return set('overflowY', b);
  }
  if (k === 'flex') {
    const a = v === 'none' ? [0, 0, 'auto'] : v === 'auto' ? [1, 1, 'auto'] : v === 'initial' ? [0, 1, 'auto'] : typeof v === 'number' ? [v] : split(v), n = a.filter((q) => typeof q === 'number' || /^[\d.]+$/.test(q)).map(Number), basis = a.find((q) => typeof q === 'string' && !/^[\d.]+$/.test(q));
    set('flexGrow', n[0] ?? 1);
    set('flexShrink', n[1] ?? 1);
    return set('flexBasis', basis ?? (n.length > 2 ? n[2] : n.length ? 0 : 'auto'));
  }
  if (k === 'flexFlow') return split(v).forEach((q) => set(/wrap/.test(q) ? 'flexWrap' : 'flexDirection', q));
  if (k === 'gridArea') {
    const a = split(v, '/'), word = (q) => q !== undefined && !/^(auto|span\b|-?\d)/.test(q), r = a[0], c = a[1] ?? (word(r) ? r : 'auto');
    set('gridRowStart', r);
    set('gridColumnStart', c);
    set('gridRowEnd', a[2] ?? (word(r) ? r : 'auto'));
    return set('gridColumnEnd', a[3] ?? (word(c) ? c : 'auto'));
  }
  if (k === 'gridColumn' || k === 'gridRow') {
    const [a, b] = split(v, '/');
    set(`${k}Start`, a);
    return set(`${k}End`, b ?? (/^(auto|span\b|-?\d)/.test(a) ? 'auto' : a));
  }
  if (k === 'background') {
    const image = [], size = [], at = [], again = [], clip = [];
    let color = 'transparent';
    for (const layer of split(v ?? 'none', ',')) {
      let im = 'none', sz = 'auto', ps = [], rp = 'repeat', cl = 'border-box', slash = false;
      for (const q of split(layer.replace(/\)\s*\/\s*|\s*\/\s*(?![^(]*\))/g, (s) => s.replace('/', ' / ')))) {
        if (q === '/') slash = true;
        else if (/(-gradient|^url|^image-set)\(/.test(q)) im = q;
        else if (REPEAT.test(q)) rp = q;
        else if (BOX.test(q)) cl = q;
        else if (/^(scroll|fixed|local|none)$/.test(q)) continue;
        else if (isLen(q) || /^(left|right|top|bottom|center|cover|contain|auto)$/.test(q)) slash ? (sz = sz === 'auto' ? q : `${sz} ${q}`) : ps.push(q);
        else color = q;
      }
      image.push(im), size.push(sz), at.push(ps.join(' ') || '0% 0%'), again.push(rp), clip.push(cl);
    }
    set('backgroundColor', color);
    set('backgroundImage', image.join(', '));
    set('backgroundSize', size.join(', '));
    set('backgroundPosition', at.join(', '));
    set('backgroundRepeat', again.join(', '));
    return set('backgroundClip', clip.join(', '));
  }
  if (k === 'font') {
    const a = split(String(v).replace(/\s*\/\s*/g, '/')), i = a.findIndex((q) => /^[\d.]+(px|em|rem|%|pt|vw|vh)/.test(q));
    if (i < 0) return undefined;
    const [sz, lh] = a[i].split('/');
    for (const q of a.slice(0, i)) if (/^(bold|bolder|lighter|\d+)$/.test(q)) set('fontWeight', q); else if (/^(italic|oblique)$/.test(q)) set('fontStyle', q); else if (/(condensed|expanded)$/.test(q)) set('fontStretch', q); else if (q === 'small-caps') set('fontVariant', q);
    set('fontSize', sz);
    if (lh) set('lineHeight', lh);
    return set('fontFamily', a.slice(i + 1).join(' '));
  }
  if (k === 'textWrap') return split(v).forEach((q) => set(/^(wrap|nowrap)$/.test(q) ? 'textWrapMode' : 'textWrapStyle', q));
  if (k === 'wordWrap') return set('overflowWrap', v);
  if (k === 'textDecoration' || k === 'WebkitTextDecoration') {
    const a = split(v), lines = a.filter((q) => RULES.test(q)), style = a.find((q) => WAYS.test(q)), wide = a.find((q) => /^(auto|from-font)$/.test(q) || isLen(q));
    set('textDecorationLine', lines.join(' ') || 'none');
    set('textDecorationStyle', style ?? 'solid');
    set('textDecorationThickness', wide ?? 'auto');
    return set('textDecorationColor', a.find((q) => !RULES.test(q) && q !== style && q !== wide) ?? 'currentcolor');
  }
  return set(k, v);
}
/** A style object with nothing but long names, later ones over earlier ones. */
export function longhands(...styles) {
  const out = {};
  let rtl = false;
  for (const s of styles) if (s && s.direction) rtl = s.direction === 'rtl';
  for (const s of styles) for (const k in s) {
    const v = s[k];
    if (v === undefined || v === null || v === false) continue;
    const x = simplify(v), name = today(k);
    // a sum may come out below nothing: then it is nothing
    put(out, name, x !== v && below(x) && ABOVE.has(name) ? 0 : x, rtl);
  }
  return out;
}

/** A number of an SVG attribute or a CSS value: a percentage counts in `rel`, `or` stands in for what is no number. */
export const num = (v, rel = 1, or = 0) => {
  if (typeof v === 'number') return v;
  if (v === undefined || v === null || v === '') return or;
  const s = String(v), n = parseFloat(s), c = s.charCodeAt(s.length - 1);
  if (c >= 48 && c <= 57) return Number.isNaN(n) ? or : n;
  if (c === 37 && !Number.isNaN(n)) return (n / 100) * rel;
  return len(s, rel) ?? (Number.isNaN(n) || /\(/.test(s) ? or : n);
};
/** An opacity: outside 0..1 it is cut off, as in a browser. */
export const part = (v) => Math.min(1, Math.max(0, num(v, 1, 1)));
export const outlineOf = (css) => {
  const o = css.outline === undefined ? {w: 'medium', s: 'none', c: 'currentColor'} : line(css.outline);
  return {w: len(thick(css.outlineWidth ?? o.w)) || 0, s: css.outlineStyle ?? o.s, c: css.outlineColor ?? o.c, off: len(css.outlineOffset) || 0};
};
