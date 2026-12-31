/** SVG files and pieces of HTML as the tree that React's elements become: {t: tag, p: properties, c: children}. */

const camel = (k) => (k.startsWith('data-') || k.startsWith('aria-') ? k : k.replace(/[-:]([a-z])/g, (_, c) => c.toUpperCase()));
const ENT = {lt: '<', gt: '>', amp: '&', quot: '"', apos: "'"};
const text = (s, names = ENT) => s.replace(/&(#x?[0-9a-f]+|[a-z][a-z\d]*);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1)) : names[e] ?? m));
/** The style attribute as an object with React's names. */
export const styleOf = (v) => Object.fromEntries((v.match(/(?:[^;"'(]|"[^"]*"|'[^']*'|\([^)]*\))+/g) || []).filter((q) => q.includes(':')).map((q) => {
  const k = q.slice(0, q.indexOf(':')).trim();
  return [k.startsWith('--') ? k : camel(k.replace(/^-ms-/, 'ms-')), q.slice(q.indexOf(':') + 1).trim()];
}));

/** An SVG file as the same tree, so a drawing from any editor can be an actor. Scripts and links are ignored. */
export function parseSvg(source) {
  const root = {t: 'g', p: {}, c: []}, stack = [root];
  for (const m of source.matchAll(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<[?!][^>]*>|<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g)) {
    const top = stack[stack.length - 1];
    if (m[5] !== undefined) {
      if (m[5].trim()) top.c.push(text(m[5].replace(/\s+/g, ' ')));
    } else if (m[1]) {
      if (stack.length > 1) stack.pop();
    } else if (m[2]) {
      const p = {};
      for (const [, k, a, b] of (m[3] || '').matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
        const v = text(a ?? b);
        if (k === 'style') p.style = styleOf(v);
        else p[k === 'class' ? 'className' : camel(k)] = v;
      }
      const el = {t: m[2].replace(/^svg:/, ''), p, c: []};
      if (!/^(script|style|metadata|title|desc)$/.test(el.t) && !el.t.includes(':')) top.c.push(el);
      if (!m[4]) stack.push(el);
    }
  }
  return root.c.find((q) => q.t === 'svg') || root;
}

/** Size of an SVG file: its viewBox, else its width and height. */
export function svgBox(source) {
  const {p} = parseSvg(source), v = String(p.viewBox || '').split(/[\s,]+/).map(Number);
  if (v.length === 4 && v[2] > 0 && v[3] > 0) return [0, 0, parseFloat(p.width) || v[2], parseFloat(p.height) || v[3]];
  return [0, 0, parseFloat(p.width) || 300, parseFloat(p.height) || 150];
}

const SIGNS = {...ENT, nbsp: '\u00a0', copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', bull: '•', middot: '·', deg: '°', times: '×', divide: '÷', plusmn: '±', minus: '−', euro: '€',
  pound: '£', yen: '¥', cent: '¢', sect: '§', para: '¶', larr: '←', uarr: '↑', rarr: '→', darr: '↓', harr: '↔', shy: '\u00ad', zwnj: '\u200c', zwj: '\u200d', lrm: '\u200e', rlm: '\u200f', ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009', infin: '∞', ne: '≠', le: '≤', ge: '≥', asymp: '≈',
  frac12: '½', frac14: '¼', frac34: '¾', hearts: '♥', check: '✓'};
const VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/, NAMES = {class: 'className', for: 'htmlFor', tabindex: 'tabIndex', colspan: 'colSpan', rowspan: 'rowSpan', srcset: 'srcSet', crossorigin: 'crossOrigin'};
/** What ends an element that was never closed: a new one of the same kind, and for a paragraph every block. */
const ends = (open, t) => (open === t && /^(li|p|td|th|tr|dt|dd|option)$/.test(t)) || (open === 'p' && /^(div|p|ul|ol|dl|h[1-6]|table|pre|blockquote|section|article|header|footer|figure|hr)$/.test(t));
/** The children that `innerHTML` makes of a piece of HTML. `xml`: every name is as it stands there, and every element is closed. */
export function parseHtml(source, xml = false) {
  const root = {t: 'div', p: {}, c: []}, stack = [root], re = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[([\s\S]*?)\]\]>|<![^\[>]*(?:\[[\s\S]*?\]\s*)?>|<\?[^>]*>|<\/([a-z][\w:.-]*)[^>]*>|<([a-z][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+|<)/gi;
  for (let m; (m = re.exec(source)); ) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.c.push(m[1]);
    else if (m[5] !== undefined) top.c.push(text(m[5], SIGNS));
    else if (m[2]) {
      const k = stack.map((q) => q.t.toLowerCase()).lastIndexOf(m[2].toLowerCase());
      if (k > 0) stack.length = k;
    } else if (m[3]) {
      const inside = xml || stack.some((q) => q.t === 'svg'), t = inside ? m[3] : m[3].toLowerCase(), p = {}, own = m[4].replace(/\/\s*$/, '');
      for (const [, k, a, b, c] of own.matchAll(/([^\s=>"'/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
        const v = a ?? b ?? c;
        if (k.toLowerCase() === 'style') p.style = styleOf(text(v || '', SIGNS));
        else p[NAMES[k.toLowerCase()] || camel(k)] = v === undefined ? true : text(v, SIGNS);
      }
      const el = {t, p, c: []};
      if (!inside && ends(top.t, t)) stack.pop();
      stack[stack.length - 1].c.push(el);
      if (!xml && /^(style|script|textarea|title)$/.test(t)) {
        const end = source.slice(re.lastIndex).search(new RegExp(`</${t}`, 'i')), body = source.slice(re.lastIndex, end < 0 ? undefined : re.lastIndex + end);
        if (body) el.c.push(body);
        re.lastIndex = end < 0 ? source.length : source.indexOf('>', re.lastIndex + end) + 1 || source.length;
      } else if ((xml || !VOID.test(t)) && !(inside && /\/\s*$/.test(m[4])) && !(t === 'svg' && /\/\s*$/.test(m[4]))) stack.push(el);
    }
  }
  return root.c;
}

/** Attributes that are written with a hyphen, or with a colon, where React's names have a capital. */
const HYPHEN = /^(stroke|fill|font|text|clip|stop|flood|color|dominant|alignment|baseline|letter|word|marker|mask|paint|shape|image|vector|pointer|writing|lighting|unicode|accept|http)(?=[A-Z])/, WHOLE = /^(textLength|clipPathUnits|markerUnits|markerWidth|markerHeight|maskUnits|maskContentUnits)$/;
const kebab = (k) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`), safe = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const named = (k) => (k === 'className' ? 'class' : k === 'htmlFor' ? 'for' : /^(xlink|xml|xmlns)[A-Z]/.test(k) ? k.replace(/[A-Z]/, (c) => `:${c.toLowerCase()}`) : HYPHEN.test(k) && !WHOLE.test(k) ? kebab(k) : k);
/** The way back: a tree as text. */
export function written(n, xml = false) {
  if (typeof n === 'string') return safe(n);
  const own = [];
  for (const [k, v] of Object.entries(n.p)) {
    if (k === 'style') {
      const css = Object.entries(v || {}).filter(([, q]) => q !== undefined && q !== null && q !== '').map(([q, x]) => `${q.startsWith('--') ? q : kebab(q)}: ${typeof x === 'number' && x && !/^(opacity|zIndex|fontWeight|flex\w*|order|lineHeight|\w+Opacity|zoom)$/.test(q) ? `${x}px` : x};`).join(' ');
      if (css) own.push(` style="${safe(css).replace(/"/g, '&quot;')}"`);
    } else if (!/^(children|key|ref|dangerouslySetInnerHTML|data-(at|scope|clear)|on[A-Z]\w*)$/.test(k) && v !== undefined && v !== null && v !== false && typeof v !== 'function') own.push(` ${named(k)}="${v === true ? '' : safe(v).replace(/"/g, '&quot;')}"`);
  }
  if (xml && n.t === 'svg' && !n.p.xmlns) own.unshift(' xmlns="http://www.w3.org/2000/svg"');
  const inside = n.p.dangerouslySetInnerHTML?.__html ?? n.c.map((c) => (typeof c === 'string' && /^(style|script)$/.test(n.t) && !xml ? c : written(c, xml))).join('');
  return xml && !inside ? `<${n.t}${own.join('')}/>` : !xml && VOID.test(n.t) ? `<${n.t}${own.join('')}>` : `<${n.t}${own.join('')}>${inside}</${n.t}>`;
}
