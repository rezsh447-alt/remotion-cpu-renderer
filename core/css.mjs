/** Style sheets: reads CSS, finds the rules of every element, and writes what they say into the element's own style.
 *  Knows layers, nesting, custom properties, @media, @supports and @property, which is what Tailwind is made of. */
import {Cache} from './cache.mjs';
import {rule} from './fonts.mjs';
import {len, split} from './values.mjs';

/** `background-color` as React writes it. */
export const camel = (k) => (k.startsWith('--') ? k : k.replace(/^-ms-/, 'ms-').replace(/-([a-z])/g, (_, c) => c.toUpperCase()));
const unescape = (s) => s.replace(/\\([0-9a-f]{1,6})\s?|\\(.)/gi, (_, h, c) => (h ? String.fromCodePoint(parseInt(h, 16)) : c));

/* ------------------------------------------------------------------------------------------------------- reading */

/** The end of a bracket, string or block that begins at i. */
function skip(s, i) {
  const c = s[i];
  if (c === '"' || c === "'") {
    for (i++; i < s.length && s[i] !== c; i++) if (s[i] === '\\') i++;
    return i + 1;
  }
  const end = {'(': ')', '[': ']', '{': '}'}[c];
  if (!end) return i + 1;
  for (i++; i < s.length && s[i] !== end; ) i = s[i] === '\\' ? i + 2 : skip(s, i);
  return i + 1;
}
/** Statements of a block: [head, body], body undefined for one that ends in a semicolon. */
function statements(s) {
  const out = [];
  for (let i = 0, from = 0; i <= s.length; ) {
    const c = s[i];
    if (c === undefined || c === ';') {
      const head = s.slice(from, i).trim();
      if (head) out.push([head]);
      from = ++i;
    } else if (c === '{') {
      const head = s.slice(from, i).trim(), z = skip(s, i);
      if (/^--[\w-]+\s*:/.test(head)) {
        i = z;
        continue;
      }
      out.push([head, s.slice(i + 1, z - 1)]);
      from = i = z;
    } else i = c === '\\' ? i + 2 : skip(s, i);
  }
  return out;
}

/** "a, b > c" as [[compound, combinator, compound, ...], ...]. */
const lists = new Cache(20000);
export function selectors(text) {
  let v = lists.get(text);
  if (!v) lists.set(text, (v = parts(text, ',').map(complex)));
  return v;
}
function parts(s, sep) {
  const out = [];
  let from = 0;
  for (let i = 0; i <= s.length; ) {
    if (i === s.length || s[i] === sep) {
      if (s.slice(from, i).trim()) out.push(s.slice(from, i).trim());
      from = ++i;
    } else i = s[i] === '\\' ? i + 2 : skip(s, i);
  }
  return out;
}
function complex(s) {
  const out = [];
  let i = 0;
  for (;;) {
    const m = s.slice(i).match(/^\s*([>+~])\s*|^\s+/);
    if (m) {
      i += m[0].length;
      if (i >= s.length) break;
      out.push(m[1] || ' ');
    }
    if (i >= s.length) break;
    const c = {tag: '', id: '', classes: [], attrs: [], pseudos: [], el: '', never: false, weight: [0, 0, 0]};
    const from = i;
    for (;;) {
      const q = s.slice(i), id = /^(?:\\[0-9a-f]{1,6}\s?|\\.|[\w-]|[^\x00-\x7f])+/i;
      let k;
      if (q[0] === '*') i++;
      else if (q[0] === '.' && (k = q.slice(1).match(id))) c.classes.push(unescape(k[0])), c.weight[1]++, (i += k[0].length + 1);
      else if (q[0] === '#' && (k = q.slice(1).match(id))) (c.id = unescape(k[0])), c.weight[0]++, (i += k[0].length + 1);
      else if (q[0] === '[') {
        const z = skip(q, 0), a = q.slice(1, z - 1).match(/^\s*([\w-]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]+))\s*([is])?\s*)?$/);
        if (a) c.attrs.push([a[1], a[2] || '', a[3] ?? a[4] ?? a[5] ?? '', a[6]]), c.weight[1]++;
        else c.never = true;
        i += z;
      } else if (q[0] === ':' && (k = q.match(/^(::?)([\w-]+)/))) {
        i += k[0].length;
        let arg;
        if (s[i] === '(') {
          const z = skip(s, i);
          arg = s.slice(i + 1, z - 1).trim();
          i = z;
        }
        const name = k[2].toLowerCase();
        if (k[1] === '::' || /^(before|after|first-line|first-letter)$/.test(name)) {
          c.el = name;
          c.weight[2]++;
        } else {
          const p = {name};
          if (/^(is|where|not|matches|-webkit-any|has)$/.test(name)) {
            p.list = arg ? selectors(arg) : [];
            const top = p.list.map(weigh).reduce((a, b) => (compare(a, b) >= 0 ? a : b), [0, 0, 0]);
            if (name !== 'where') top.forEach((v, j) => (c.weight[j] += v));
          } else {
            if (/^nth-/.test(name)) p.nth = nth(arg || '');
            c.weight[1]++;
          }
          c.pseudos.push(p);
        }
      } else if (i === from && (k = q.match(id))) (c.tag = unescape(k[0]).toLowerCase()), c.weight[2]++, (i += k[0].length);
      else break;
    }
    if (i === from) {
      c.never = true;
      out.push(c);
      break;
    }
    out.push(c);
  }
  return out;
}
const weigh = (sel) => sel.reduce((a, c) => (typeof c === 'string' ? a : a.map((v, i) => v + c.weight[i])), [0, 0, 0]);
const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
function nth(v) {
  if (v === 'odd') return [2, 1];
  if (v === 'even') return [2, 0];
  const m = v.replace(/\s+/g, '').match(/^([+-]?\d*)n([+-]\d+)?$/);
  return m ? [m[1] === '' || m[1] === '+' ? 1 : m[1] === '-' ? -1 : +m[1], +(m[2] || 0)] : [0, parseInt(v, 10)];
}

/** `(width >= 40rem) and (orientation: landscape)` in a picture of w x h. */
export function media(q, w, h) {
  return parts(q, ',').some((one) => {
    let s = one.trim().toLowerCase(), not = false;
    if (/^not\s/.test(s)) (not = true), (s = s.slice(4));
    const yes = s.split(/\s+and\s+/).every((p) => {
      p = p.replace(/^only\s+/, '').trim();
      if (/^(all|screen)$/.test(p)) return true;
      if (/^print$/.test(p)) return false;
      p = p.replace(/^\(\s*|\s*\)$/g, '');
      const size = (v) => len(v.trim(), 0) ?? NaN, of = {width: w, height: h, 'aspect-ratio': w / h};
      let m = p.match(/^(min|max)-(width|height)\s*:\s*(.+)$/);
      if (m) return m[1] === 'min' ? of[m[2]] >= size(m[3]) : of[m[2]] <= size(m[3]);
      if (/[<>]/.test(p)) {
        const a = p.split(/\s*(<=|>=|<|>|=)\s*/), val = (v) => of[v] ?? size(v), ok = {'<': (x, y) => x < y, '>': (x, y) => x > y, '<=': (x, y) => x <= y, '>=': (x, y) => x >= y, '=': (x, y) => x === y};
        return a.every((v, i) => !(i % 2) || ok[v](val(a[i - 1]), val(a[i + 1])));
      }
      m = p.match(/^([\w-]+)\s*:\s*(.+)$/) || [];
      if (m[1] === 'orientation') return m[2] === (w >= h ? 'landscape' : 'portrait');
      return `${m[1]}:${m[2]}` === 'prefers-color-scheme:light' || `${m[1]}:${m[2]}` === 'prefers-reduced-motion:no-preference' || `${m[1]}:${m[2]}` === 'hover:hover' || `${m[1]}:${m[2]}` === 'pointer:fine';
    });
    return yes !== not;
  });
}
/** What a present-day Chrome says to @supports. */
export function supports(q) {
  let s = q.trim();
  const outer = () => s[0] === '(' && skip(s, 0) === s.length;
  if (/^selector\(/.test(s)) return true;
  if (/^not\b/.test(s)) return !supports(s.slice(3));
  for (const [word, all] of [['or', false], ['and', true]]) {
    const bits = [];
    let from = 0;
    for (let i = 0; i < s.length; ) {
      const m = s.slice(i).match(new RegExp(`^\\s${word}(?=[\\s(])`));
      if (m) bits.push(s.slice(from, i)), (from = i += m[0].length);
      else i = skip(s, i);
    }
    if (bits.length) return [...bits, s.slice(from)][all ? 'every' : 'some'](supports);
  }
  if (outer()) {
    s = s.slice(1, -1).trim();
    if (/^[\w-]+\s*:/.test(s)) return !/^(-moz-|-ms-|margin-trim|-webkit-hyphens|-webkit-touch-callout|-apple-)/.test(s);
    return supports(s);
  }
  return true;
}

/* -------------------------------------------------------------------------------------------------- the style sheet */

const NEVER = new Set(['hover', 'active', 'focus', 'focus-visible', 'focus-within', 'visited', 'target', 'checked', 'disabled', 'placeholder-shown', 'indeterminate', 'invalid', 'valid', 'required', 'read-only', 'autofill', 'open', 'popover-open', 'fullscreen', 'host', '-moz-focusring', '-moz-ui-invalid']);

export class Sheet {
  /** `text`: the whole CSS; `w`, `h`: the size of the picture, for @media. */
  constructor(text, w, h, warn = () => {}) {
    Object.assign(this, {w, h, warn, rules: [], faces: [], layers: new Map(), props: new Map(), by: {class: new Map(), id: new Map(), tag: new Map(), any: []}, sums: new Map()});
    this.read(text.replace(/\/\*[\s\S]*?\*\//g, ''), '', '');
    const order = [...this.layers.keys()];
    // a layer's own rules come after those of the layers inside it; rules without a layer come last
    const place = new Map(order.map((k) => [k, k.split('.').map((_, i, a) => String(order.indexOf(a.slice(0, i + 1).join('.'))).padStart(6, '0')).join('.') + '~']));
    for (const r of this.rules) r.layer = r.layer ? place.get(r.layer) : '~';
    this.rules.sort((a, b) => (a.layer < b.layer ? -1 : a.layer > b.layer ? 1 : 0) || compare(a.weight, b.weight) || a.at - b.at);
    this.rules.forEach((r, i) => {
      r.id = i;
      const last = r.sel[r.sel.length - 1], put = (m, k) => (m.get(k) || m.set(k, []).get(k)).push(r);
      if (last.id) put(this.by.id, last.id);
      else if (last.classes.length) put(this.by.class, last.classes[last.classes.length - 1]);
      else if (last.tag) put(this.by.tag, last.tag);
      else this.by.any.push(r);
    });
  }
  layer(name) {
    const all = name.split('.');
    all.forEach((_, i) => {
      const k = all.slice(0, i + 1).join('.');
      if (!this.layers.has(k)) this.layers.set(k, true);
    });
    return name;
  }
  read(text, parent, layer) {
    const own = [];
    const flush = () => {
      if (own.length) this.rule(parent, own.splice(0), layer);
    };
    for (const [head, body] of statements(text)) {
      if (body === undefined) {
        if (head[0] === '@') {
          const m = head.match(/^@layer\s+(.*)$/s);
          if (m) m[1].split(',').forEach((k) => this.layer((layer ? `${layer}.` : '') + k.trim()));
          continue;
        }
        const i = head.indexOf(':');
        if (i < 0 || !parent) continue;
        const k = head.slice(0, i).trim(), v = head.slice(i + 1).trim(), hard = /!\s*important$/i.test(v);
        own.push([k.startsWith('--') ? k : k.toLowerCase(), hard ? v.replace(/\s*!\s*important$/i, '') : v, hard]);
        continue;
      }
      if (head[0] !== '@') {
        flush();
        const sel = parent ? parts(head, ',').map((s) => (s.includes('&') ? s.replace(/&/g, /[,\s>+~]/.test(parent) ? `:is(${parent})` : parent) : `${/[,]/.test(parent) ? `:is(${parent})` : parent} ${s}`)).join(', ') : head;
        this.read(body, sel, layer);
        continue;
      }
      const [, name, rest] = head.match(/^@([\w-]+)\s*(.*)$/s);
      if (name === 'media') media(rest, this.w, this.h) && (flush(), this.read(body, parent, layer));
      else if (name === 'supports') supports(rest) && (flush(), this.read(body, parent, layer));
      else if (name === 'layer') flush(), this.read(body, parent, this.layer(`${layer ? `${layer}.` : ''}${rest.trim() || `anonymous${this.layers.size}`}`));
      else if (name === 'property') {
        const d = Object.fromEntries(statements(body).map(([q]) => [q.slice(0, q.indexOf(':')).trim(), q.slice(q.indexOf(':') + 1).trim()]));
        this.props.set(rest.trim(), {inherits: d.inherits !== 'false', initial: d['initial-value']});
      } else if (name === 'font-face') {
        const d = Object.fromEntries(statements(body).map(([q]) => [q.slice(0, q.indexOf(':')).trim().toLowerCase(), q.slice(q.indexOf(':') + 1).trim()]));
        if (d['font-family'] && d.src) this.faces.push({family: d['font-family'], src: d.src, weight: d['font-weight'], style: d['font-style'], stretch: d['font-stretch'], range: d['unicode-range'], up: d['ascent-override'], down: d['descent-override'], between: d['line-gap-override'], grow: d['size-adjust']});
      } else if (name === 'container') this.warn('@container is not read');
      else if (name === 'scope' || name === 'starting-style') this.warn(`@${name} is not read`);
    }
    flush();
  }
  /** The fonts that the sheet brings, as text.mjs wants them. */
  fonts(publicDir) {
    return (this.brought ??= this.faces.map((f) => rule(f, publicDir)));
  }
  rule(text, decls, layer) {
    for (const sel of selectors(text)) {
      const last = sel[sel.length - 1];
      if (!last || last === ' ' || sel.some((c) => c.never || (c.el && c !== last)) || (last.el && last.el !== 'before' && last.el !== 'after')) continue;
      if (sel.some((c) => c.pseudos && c.pseudos.some((p) => NEVER.has(p.name)))) continue;
      this.rules.push({sel, decls, layer, weight: weigh(sel), at: this.rules.length, el: last.el, plain: !sel.some((c) => c.tag || c.id || (c.classes && c.classes.length))});
    }
  }

  match(sel, e, k = sel.length - 1) {
    if (!this.fits(sel[k], e)) return false;
    if (!k) return true;
    const c = sel[k - 1];
    if (k === 1) return typeof c === 'string' ? false : true; // a leading combinator only means something in :has()
    const next = k - 2;
    if (c === '>') return !!e.up && this.match(sel, e.up, next);
    if (c === '+') return e.at > 0 && this.match(sel, sibling(e, e.at - 1), next);
    if (c === '~') {
      for (let i = e.at - 1; i >= 0; i--) if (this.match(sel, sibling(e, i), next)) return true;
      return false;
    }
    for (let u = e.up; u; u = u.up) if (this.match(sel, u, next)) return true;
    return false;
  }
  fits(c, e) {
    const {n} = e;
    if (c.tag && c.tag !== n.t.toLowerCase()) return false;
    if (c.id && c.id !== n.p.id) return false;
    for (const q of c.classes) if (!e.classes.includes(q)) return false;
    for (const [k, op, v, i] of c.attrs) {
      const raw = k === 'class' ? n.p.className : n.p[k] ?? n.p[camel(k)];
      if (raw === undefined || raw === null || raw === false) return false;
      if (!op) continue;
      const [a, b] = i === 'i' ? [String(raw === true ? '' : raw).toLowerCase(), v.toLowerCase()] : [String(raw === true && !k.includes('-') ? '' : raw), v];
      if (!(op === '=' ? a === b : op === '~=' ? a.split(/\s+/).includes(b) : op === '|=' ? a === b || a.startsWith(`${b}-`) : !b ? false : op === '^=' ? a.startsWith(b) : op === '$=' ? a.endsWith(b) : a.includes(b))) return false;
    }
    return c.pseudos.every((p) => this.pseudo(p, e));
  }
  pseudo({name, list, nth}, e) {
    const n = e.all.length, same = () => e.all.filter((q) => q.t === e.n.t), step = ([a, b], i) => (a ? (i - b) / a >= 0 && Number.isInteger((i - b) / a) : i === b);
    switch (name) {
      case 'is': case 'where': case 'matches': case '-webkit-any': return list.some((s) => this.match(s, e));
      case 'not': return !list.some((s) => this.match(s, e));
      case 'has': return list.some((s) => {
        const near = typeof s[0] === 'string', rest = near ? s.slice(1) : s;
        const deep = (u, only) => u.n.c.filter((q) => typeof q !== 'string').some((q, i, all) => {
          const k = record(q, u, i, all);
          return this.match(rest, k) || (!only && deep(k, false));
        });
        return deep(e, near && s[0] === '>');
      });
      case 'root': return e.n.t === 'html';
      case 'first-child': return e.at === 0;
      case 'last-child': return e.at === n - 1;
      case 'only-child': return n === 1;
      case 'nth-child': return step(nth, e.at + 1);
      case 'nth-last-child': return step(nth, n - e.at);
      case 'first-of-type': return same()[0] === e.n;
      case 'last-of-type': return same()[same().length - 1] === e.n;
      case 'only-of-type': return same().length === 1;
      case 'nth-of-type': return step(nth, same().indexOf(e.n) + 1);
      case 'nth-last-of-type': return step(nth, same().length - same().indexOf(e.n));
      case 'empty': return !e.n.c.length;
      case 'link': case 'any-link': return e.n.t === 'a' && !!e.n.p.href;
      case 'enabled': return /^(button|input|select|textarea)$/.test(e.n.t);
      case 'lang': case 'dir': return false;
      default: return false;
    }
  }

  /** The rules of an element ('' for itself, or 'before' and 'after'), in the order in which later ones win. */
  found(e) {
    const {by} = this, out = {'': [], before: [], after: []}, try_ = (list) => {
      if (list) for (const r of list) if (!(e.drawing && r.plain) && this.match(r.sel, e)) out[r.el].push(r);
    };
    try_(by.any);
    try_(by.tag.get(e.n.t.toLowerCase()));
    for (const c of new Set(e.classes)) try_(by.class.get(c));
    if (e.n.p.id) try_(by.id.get(e.n.p.id));
    return out;
  }
  /** Declarations of a set of rules: {vars, soft, hard}, each a list of [name, value] with the winner last. */
  sum(rules) {
    rules.sort((a, b) => a.id - b.id);
    const key = rules.map((r) => r.id).join();
    let v = this.sums.get(key);
    if (!v) {
      v = {vars: new Map(), soft: [], hard: []};
      const firm = new Set(), hard = [];
      for (const r of rules) for (const [k, x, h] of r.decls) {
        if (k.startsWith('--')) {
          if (h || !firm.has(k)) v.vars.set(k, x);
          if (h) firm.add(k);
        } else if (h) hard.push([r, camel(k), x]);
        else v.soft.push([camel(k), x]);
      }
      // among important ones the first layer wins
      hard.sort((a, b) => (a[0].layer < b[0].layer ? 1 : a[0].layer > b[0].layer ? -1 : 0));
      v.hard = hard.map(([, k, x]) => [k, x]);
      this.sums.set(key, v);
    }
    return v;
  }
  /** A custom property as an element sees it. */
  look(vars, name) {
    const p = this.props.get(name);
    for (let v = vars; v; v = p && !p.inherits ? null : v.up) if (v.own.has(name)) {
      const x = v.own.get(name);
      if (x === 'initial' || x === undefined) break;
      return x;
    }
    return p ? p.initial : undefined;
  }
  /** A value with its var() filled in, or undefined when one of them stands for nothing. */
  fill(value, vars, depth = 0) {
    if (!value.includes('var(')) return value;
    if (depth > 30) return undefined;
    let out = '', i = 0;
    for (;;) {
      const at = value.indexOf('var(', i);
      if (at < 0) return out + value.slice(i);
      const z = skip(value, at + 3), inner = value.slice(at + 4, z - 1), c = inner.indexOf(','), name = (c < 0 ? inner : inner.slice(0, c)).trim();
      let v = this.look(vars, name);
      if (v !== undefined) v = this.fill(v, vars, depth + 1);
      if (v === undefined) v = c < 0 ? undefined : this.fill(inner.slice(c + 1).trim(), vars, depth + 1);
      if (v === undefined) return undefined;
      out += `${value.slice(i, at)}${v}`;
      i = z;
    }
  }
  style(sum, inline, up) {
    const own = new Map(), vars = {own, up}, out = {};
    if (inline) for (const k in inline) if (k.startsWith('--')) own.set(k, String(inline[k]));
    for (const [k, v] of sum.vars) if (!own.has(k)) own.set(k, v);
    // what a custom property says is worked out where it is set
    for (const [k, v] of own) if (v.includes('var(')) own.set(k, this.fill(v, {own: new Map([...own].filter(([q]) => q !== k)), up}) ?? 'initial');
    const put = (k, v) => {
      const x = typeof v === 'string' ? this.fill(v, vars) : v;
      if (x === undefined || x === null) return;
      delete out[k];
      out[k] = typeof x === 'string' ? x.trim() : x;
    };
    for (const [k, v] of sum.soft) put(k, v);
    if (inline) for (const k in inline) if (!k.startsWith('--')) put(k, inline[k]);
    for (const [k, v] of sum.hard) put(k, v);
    return {css: out, vars: own.size ? vars : up || vars};
  }
  element(e, up, drawing) {
    const found = this.found(e), {n} = e, {css, vars} = this.style(this.sum(found['']), n.p.style, up);
    const kids = n.c.filter((c) => typeof c !== 'string'), inside = drawing || n.t === 'svg';
    let i = 0;
    const c = n.c.map((q) => (typeof q === 'string' ? q : this.element(record(q, e, i++, kids, inside && n.t !== 'foreignObject'), vars, inside && n.t !== 'foreignObject')));
    for (const el of ['before', 'after']) if (found[el].length && !inside) {
      const q = this.style(this.sum(found[el]), null, vars).css, text = q.content;
      if (text === undefined || /^(none|normal)$/.test(text)) continue;
      const words = split(text).map((s) => (/^["']/.test(s) ? unescape(s.slice(1, -1)) : /^attr\(/.test(s) ? String(n.p[s.slice(5, -1).trim()] ?? '') : '')).join('');
      delete q.content;
      c[el === 'before' ? 'unshift' : 'push']({t: 'span', p: {style: q}, c: words ? [words] : []});
    }
    return {t: n.t, p: Object.keys(css).length || n.p.style ? {...n.p, style: css} : n.p, c, node: n.node, at: n.at};
  }
  /** The tree with every style in place, and the styles of <html> and <body>, which the rest inherits from. */
  apply(nodes) {
    const html = record({t: 'html', p: {}, c: []}, null, 0, []), body = record({t: 'body', p: {}, c: []}, html, 0, []);
    html.all = [html.n];
    body.all = [body.n];
    const a = this.style(this.sum(this.found(html)['']), null, null), b = this.style(this.sum(this.found(body)['']), null, a.vars), kids = nodes.filter((n) => typeof n !== 'string');
    let i = 0;
    return {nodes: nodes.map((n) => (typeof n === 'string' ? n : this.element(record(n, body, i++, kids), b.vars, false))), page: [a.css, b.css]};
  }
}
const sibling = (e, i) => record(e.all[i], e.up, i, e.all, e.drawing);
const record = (n, up, at, all, drawing = false) => ({n, up, at, all, drawing, classes: typeof n.p.className === 'string' ? n.p.className.split(/\s+/).filter(Boolean) : []});

let plain = null;
/** The elements among `nodes` and all that is in them that a selector means, in the order in which they stand there. */
export function find(nodes, text) {
  plain ??= new Sheet('', 1, 1, () => {});
  const list = selectors(text), out = [], look = (e) => {
    if (list.some((s) => plain.match(s, e))) out.push(e.n);
    const kids = e.n.c.filter((c) => typeof c !== 'string');
    kids.forEach((q, i) => look(record(q, e, i, kids)));
  };
  const all = nodes.filter((n) => typeof n !== 'string');
  all.forEach((n, i) => look(record(n, null, i, all)));
  return out;
}

const sheets = new Cache(8);
/** The style sheet of a text, read once. What it cannot do is said every time. */
export function sheetOf(text, w, h) {
  const key = `${w}x${h}\n${text}`;
  let v = sheets.get(key);
  if (!v) {
    const said = [];
    v = {sheet: new Sheet(text, w, h, (t) => said.push(t)), said};
    sheets.set(key, v);
  }
  return v;
}
