/** CSS layout: where every HTML box and every line of text stands. Block, inline, flex, grid and absolute placement, margins that
 *  collapse, and the order in which boxes cover each other. The result is a tree of boxes with places in one common space;
 *  core/svg.mjs draws them.
 *
 *  A box: {n: element, css: its style in long names, s: its inherited style, kind, kids, X, Y, w, h: the border box,
 *  bd, pd: border and padding [top, right, bottom, left]}. */
import {inOrder, layout as shape, tune} from './text.mjs';
import {len, longhands, split} from './values.mjs';

const T = 0, R = 1, B = 2, L = 3, SIDES = ['Top', 'Right', 'Bottom', 'Left'];
const INLINE = new Set('span a b strong i em small big code label u s sub sup mark time abbr q cite kbd samp var bdi bdo font tt del ins data output'.split(' '));
/** Elements with a picture of their own. */
export const REPLACED = new Set(['img', 'svg', 'video', 'canvas']);
const SKIP = new Set(['style', 'script', 'title', 'meta', 'link', 'head', 'template', 'audio', 'source', 'track', 'noscript', 'defs', 'desc', 'metadata', 'composition', 'wbr']);
const gap = (v) => ({marginTop: v, marginBottom: v}), head = (size, v) => ({fontSize: size, fontWeight: 700, ...gap(v)}), bold = {fontWeight: 'bolder'}, mono = {fontFamily: 'monospace'};
/** What a browser does to elements without being told. */
const USUAL = {p: gap('1em'), h1: head('2em', '0.67em'), h2: head('1.5em', '0.83em'), h3: head('1.17em', '1em'), h4: head('1em', '1.33em'), h5: head('0.83em', '1.67em'), h6: head('0.67em', '2.33em'),
  ul: {...gap('1em'), paddingLeft: 40}, ol: {...gap('1em'), paddingLeft: 40}, dl: gap('1em'), dd: {marginLeft: 40}, figure: {...gap('1em'), marginLeft: 40, marginRight: 40}, blockquote: {...gap('1em'), marginLeft: 40, marginRight: 40},
  pre: {...gap('1em'), whiteSpace: 'pre', ...mono}, hr: {...gap('0.5em'), borderTopWidth: 1, borderTopStyle: 'solid', borderTopColor: '#808080'}, b: bold, strong: bold, small: {fontSize: '0.8333em'}, code: mono, kbd: mono, samp: mono, tt: mono,
  mark: {backgroundColor: '#ff0', color: '#000'}, sub: {fontSize: '0.8333em', verticalAlign: 'sub'}, sup: {fontSize: '0.8333em', verticalAlign: 'super'}, button: {textAlign: 'center'}, center: {textAlign: 'center'}, i: {fontStyle: 'italic'}, u: {textDecoration: 'underline'}, ins: {textDecoration: 'underline'}, s: {textDecoration: 'line-through'}, del: {textDecoration: 'line-through'}, em: {fontStyle: 'italic'}, cite: {fontStyle: 'italic'}, th: {fontWeight: 700, textAlign: 'center'}};

/** The signs of a text as a reader counts them. */
const SIGNS = new Intl.Segmenter();
/** True for text that does not go on in a next line by itself. */
const whole = (s) => /^(nowrap|pre)$/.test(s.whiteSpace || '') || s.textWrapMode === 'nowrap';
/** What makes an element in a line a box of its own. */
const BOXED = ['boxShadow', 'outlineStyle', 'outline', 'borderImage'];
const auto = (v) => v === undefined || v === 'auto' || v === 'normal', absolute = (css) => css.position === 'absolute' || css.position === 'fixed';
const clips = (css) => (css.overflowX && css.overflowX !== 'visible') || (css.overflowY && css.overflowY !== 'visible');
const set = (v) => v !== undefined && v !== 'none' && v !== 'normal' && v !== 'auto';
/** True for a box that keeps the order of what is inside it to itself. */
const context = (css, item) => css.isolation === 'isolate' || (css.opacity !== undefined && Number(css.opacity) < 1) || ['transform', 'translate', 'rotate', 'scale', 'filter', 'backdropFilter', 'mixBlendMode', 'clipPath', 'mask', 'perspective'].some((k) => set(css[k])) || css.transformStyle === 'preserve-3d'
  || (css.zIndex !== undefined && css.zIndex !== 'auto' && ((css.position && css.position !== 'static') || item)) || css.position === 'fixed' || css.position === 'sticky';
const holds = (css) => (css.position && css.position !== 'static') || ['transform', 'translate', 'rotate', 'scale', 'filter', 'perspective', 'backdropFilter'].some((k) => set(css[k])) || css.transformStyle === 'preserve-3d';
const sum = (a) => a.reduce((x, y) => x + y, 0);

/** Layout of one tree. `f` is the Frame: it knows inherited styles, pictures and warnings. */
/** A width or height that stands in the element itself: pixels without a unit, or a percentage. */
const attr = (v) => (typeof v === 'string' && /^\s*[\d.]+(px)?\s*$/.test(v) ? parseFloat(v) : v);

export class Layout {
  constructor(f) {
    this.f = f;
    this.boxes = new Map();
  }

  /** Lays the elements `nodes` out in the rectangle `at` (a flex column as Remotion's own frame, or a plain block). */
  root(nodes, s, at, css = {}) {
    const top = {n: null, css: {...css, position: 'relative'}, s, kids: [], out: [], X: at.x, Y: at.y, kind: css.display === 'flex' ? 'flex' : 'block'};
    top.up = null;
    this.fill(top, nodes.map((n) => [n, s]), top, top);
    this.edges(top, at.w);
    this.lay(top, at.w, at.h);
    this.settle(top, at.x, at.y);
    this.order(top);
    return top;
  }

  /* ---------------------------------------------------------------------------------------------- the tree of boxes */

  /** The box of element n. `hold`: the box that absolute boxes inside go by; `up`: the box around it. */
  box(n, s, hold, up, item) {
    const p = n.p, own = {...longhands(USUAL[n.t], REPLACED.has(n.t) && n.t !== 'canvas' ? {width: attr(p.width), height: attr(p.height)} : null, p.style)}, css = own;
    const b = {n, css, s: this.f.inherit(n, css, s), up, item, hold, kids: [], ids: this.f.ids};
    this.boxes.set(n, b);
    if (holds(css)) b.out = [];
    const d = css.display ?? (REPLACED.has(n.t) || INLINE.has(n.t) ? 'inline' : n.t === 'button' ? 'inline-block' : 'block');
    b.inline = !item && !absolute(css) && /^inline/.test(d);
    if (/table|ruby|list/.test(d) && d !== 'list-item') this.f.warn(`display: ${d} is drawn as a plain box`);
    if (css.float && css.float !== 'none') this.f.warn('float is not read: use flex or grid');
    if (css.columnCount || css.columns) this.f.warn('columns are not read: use grid');
    if (css.writingMode && css.writingMode !== 'horizontal-tb') this.f.warn(`writingMode ${css.writingMode} is not read`);
    if (REPLACED.has(n.t)) b.kind = 'picture';
    else {
      b.kind = /flex/.test(d) ? 'flex' : /grid/.test(d) ? 'grid' : 'block';
      b.apart = b.kind !== 'block' || b.inline || absolute(css) || item || clips(css) || d === 'flow-root'; // margins inside do not reach out
      const ids = this.f.ids, scope = this.f.scopes.get(n);
      if (scope) this.f.ids = scope;
      b.ids = this.f.ids;
      this.fill(b, n.c.map((c) => [c, b.s]), b.out ? b : hold, b);
      this.f.ids = ids;
    }
    return b;
  }
  /** Children as [node, inherited style], with `display: contents` opened up. */
  open(list) {
    const out = [];
    for (const [c, s] of list) {
      if (typeof c === 'string') out.push([c, s]);
      else if (SKIP.has(c.t)) continue;
      else {
        const st = c.p.style || {};
        if (st.display === 'none' || c.p.hidden) continue;
        if (st.display === 'contents') out.push(...this.open(c.c.map((q) => [q, this.f.inherit(c, longhands(USUAL[c.t], st), s)])));
        else out.push([c, s]);
      }
    }
    return out;
  }
  fill(b, given, hold, up) {
    const list = this.open(given), item = b.kind !== 'block';
    const flat = (c) => typeof c === 'string' || c.t === 'br' || this.flat(c);
    let run = [];
    const kids = [], close = () => {
      const keep = run.some(([c, s]) => typeof c !== 'string' || /\S/.test(c) || (/pre/.test(s.whiteSpace) && c));
      if (keep) kids.push({n: null, css: {}, s: b.s, up, hold, kind: 'text', run, kids: [], item, bd: [0, 0, 0, 0], pd: [0, 0, 0, 0], ex: 0, ey: 0});
      run = [];
    };
    for (const [c, s] of list) {
      const css = typeof c === 'string' ? null : c.p.style || {};
      if (css && absolute(css)) {
        const q = this.box(c, s, hold, up, false);
        hold.out.push(q);
        // it stands where it would have stood in the text, unless told otherwise
        if (run.length && !item) run.push([{abs: q}, s]);
        else {
          close();
          kids.push({mark: q});
        }
      } else if (item ? typeof c === 'string' : flat(c)) run.push([c, s]);
      else {
        close();
        kids.push(this.box(c, s, hold, up, item));
      }
    }
    close();
    b.kids = kids;
    for (const k of kids) if (k.kind === 'text') this.gather(k);
  }
  /** True for an element that stands in a line of text; one that holds a block is a block itself. */
  flat(n) {
    const d = (n.p.style || {}).display ?? (REPLACED.has(n.t) || INLINE.has(n.t) ? 'inline' : n.t === 'button' ? 'inline-block' : 'block');
    if (!/^inline/.test(d)) return false;
    return d !== 'inline' || REPLACED.has(n.t) || n.c.every((c) => typeof c === 'string' || c.t === 'br' || SKIP.has(c.t) || absolute(c.p.style || {}) || (c.p.style || {}).display === 'none' || this.flat(c));
  }

  /* ------------------------------------------------------------------------------------------------- lines of text */

  /** The words, spaces and boxes of a run of text: what stands in its lines, in order. */
  gather(b) {
    const items = [], f = this.f;
    let glue = false, no = 0; // the next word begins right after the last one, without a place to break the line; `no`: which piece of text a word is from
    const word = (w, s, within) => {
      items.push({w, s, within, glue, no});
      glue = true;
    };
    const read = (list, within) => {
      for (const [c, s] of list) {
        if (typeof c === 'string') {
          no++;
          const ws = s.whiteSpace || 'normal', keep = ws === 'pre' || ws === 'pre-wrap' || ws === 'break-spaces', once = whole(s);
          let text = c;
          if (s.textTransform === 'uppercase') text = text.toUpperCase();
          else if (s.textTransform === 'lowercase') text = text.toLowerCase();
          else if (s.textTransform === 'capitalize') text = text.replace(/(^|[\s(["'-])(\p{L})/gu, (_, a, q) => a + q.toUpperCase());
          for (const part of text.split(keep || ws === 'pre-line' ? /(\n|[^\S\n\u00a0]+)/ : /([^\S\u00a0]+)/)) {
            if (!part) continue;
            if (part === '\n' && (keep || ws === 'pre-line')) items.push({br: true, s, within}), (glue = false);
            else if (/^[^\S\u00a0]+$/.test(part)) {
              const last = items[items.length - 1];
              if (keep) for (const q of part.split(/(\t)/)) q && items.push({space: true, w: q === '\t' ? ' ' : q, tab: q === '\t', keep, s, within, once, no});
              else if (!last || !(last.space && !last.keep)) items.push({space: true, w: ' ', s, within, once, no});
              glue = once;
            } else {
              // a line may also break after a hyphen, and between the signs of Chinese and Japanese
              const bits = once ? [part] : s.wordBreak === 'keep-all' ? part.split(/(?<=[\p{L}\d]-)(?=\p{L})/u) : part.split(/(?<=[\p{L}\d]-)(?=\p{L})|(?<=[\u2e80-\u9fff\uff00-\uffef])(?=[\u3041-\u3096\u30a1-\u30fa\u3400-\u9fff])/u);
              bits.forEach((q, i) => {
                if (i) glue = false;
                word(q, s, within);
              });
            }
          }
        } else if (c.abs) items.push({mark: c.abs, s, within, glue});
        else if (c.t === 'br') items.push({br: true, s, within}), (glue = false);
        else {
          const st = c.p.style || {}, d = st.display ?? (c.t === 'button' ? 'inline-block' : 'inline');
          if (d === 'inline' && !REPLACED.has(c.t)) {
            const css = longhands(USUAL[c.t], st), own = f.inherit(c, css, s), e = {n: c, css, s: own}, from = items.length;
            if (own.decor && own.decor !== s.decor) own.decor[own.decor.length - 1].e = e;
            if (set(css.filter) || set(css.clipPath) || set(css.mixBlendMode)) f.warn(`<${c.t}> in a line of text: its filter, clip and blending are left out (display: inline-block draws them)`);
            read(this.open(c.c.map((q) => [q, own])), [...within, e]);
            // its margins, borders and padding stand before its first and after its last word
            const mine = items.slice(from).filter((i) => i.w !== undefined || i.atom), size = this.size(own), v = (k) => len(css[k], 0, size) || 0;
            const thick = (q) => (css[`border${q}Style`] && css[`border${q}Style`] !== 'none' ? v(`border${q}Width`) : 0);
            e.boxed = !!(own.decor && own.decor !== s.decor) || BOXED.some((k) => set(css[k])) || [css.backgroundColor, css.backgroundImage].some((q) => set(q) && q !== 'transparent') || ['Left', 'Right', 'Top', 'Bottom'].some((q) => v(`padding${q}`) || v(`margin${q}`) || thick(q)) || css.position === 'relative';
            Object.assign(e, {pad: [v('paddingTop') + thick('Top'), v('paddingBottom') + thick('Bottom')], mg: [v('marginLeft'), v('marginRight')]});
            if (mine.length) {
              const rtl = own.direction === 'rtl', a = mine[0], z = mine[mine.length - 1];
              (a.heads ||= new Set()).add(e);
              (z.tails ||= new Set()).add(e);
              const left = v('paddingLeft') + thick('Left'), right = v('paddingRight') + thick('Right');
              const put = (i, k, box, margin) => box + margin && ((i[k] = (i[k] || 0) + box + margin), (i.steps ||= []).push([e, k, i[k] - margin]));
              put(rtl ? z : a, 'before', left, e.mg[0]);
              put(rtl ? a : z, 'after', right, e.mg[1]);
            }
          } else {
            const q = this.box(c, s, b.hold, b.up, false);
            items.push({atom: q, s, within, glue: false});
            glue = false;
          }
        }
      }
    };
    read(b.run, []);
    b.items = items;
  }
  size(s) {
    return len(s.fontSize, 16, 16) ?? 16;
  }
  font(s) {
    const size = this.size(s), spacing = len(s.letterSpacing, size, size) || 0;
    return {family: s.fontFamily, weight: s.fontWeight, italic: /italic|oblique/.test(s.fontStyle), size, rtl: s.direction === 'rtl', spacing, words: len(s.wordSpacing, size, size) || 0, scale: this.f.scale, ...tune(s, spacing)};
  }
  // a browser lays out in steps of 1/64 of a pixel: a width is rounded up to one, a margin or a place cut down
  wide(v) {
    const one = this.f.scale;
    return Math.ceil(v * one * 64 - 1e-4) / one / 64;
  }
  cut(v) {
    const one = this.f.scale;
    return Math.trunc(v * one * 64) / one / 64;
  }
  /** Room above and below the baseline: whole pixels of letters and a whole number of leading, as Chrome lays a line out. */
  room(s, g) {
    const one = this.f.scale, a = Math.round(g.ascent * one) / one, d = Math.round(g.descent * one) / one, v = s.lineHeight, size = this.size(s);
    if (v === undefined || v === 'normal') {
      // as high as every font wants that has letters in it
      let up = 0, down = 0;
      for (const q of g.high) {
        const [x, y, z] = [q.up, q.down, q.between].map((e) => Math.round(e * one)), lead = Math.floor(z / 2);
        [up, down] = [Math.max(up, x + lead), Math.max(down, y + z - lead)];
      }
      return {up: up / one, down: down / one, asc: a, desc: d};
    }
    const h = typeof v === 'number' || /^[\d.]+$/.test(v) ? v * size : len(v, size, size) ?? a + d, lead = Math.floor(((h - a - d) / 2) * one + 1e-3) / one;
    return {up: a + lead, down: h - a - lead, asc: a, desc: d};
  }
  /** Shapes the words once. */
  shaped(b) {
    if (b.ready) return b.items;
    b.ready = true;
    for (const i of b.items) {
      if (i.w !== undefined) {
        i.L = shape(i.w, this.font(i.s));
        this.f.missing(i.L);
        Object.assign(i, this.room(i.s, i.L));
        i.width = this.wide(i.L.width) + this.cut(i.before || 0) + this.cut(i.after || 0);
        const size = this.size(i.s);
        for (const [k, e] of i.within.entries()) {
          const v = e.css.verticalAlign, around = this.size(k ? i.within[k - 1].s : b.s);
          i.raise = (i.raise || 0) + this.cut(v === 'super' ? around / 3 + 1 : v === 'sub' ? -around / 5 - 1 : v === undefined || v === 'baseline' ? 0 : len(v, size, size) || 0);
          e.raise = i.raise;
          if (e.boxed) i.seat = i.raise; // letters stand on whole pixels from the box round them on
          if (e.css.position === 'relative') i.dx = (i.dx || 0) + (len(e.css.left, 0, size) ?? -(len(e.css.right, 0, size) || 0)), (i.dy = (i.dy || 0) + (len(e.css.top, 0, size) ?? -(len(e.css.bottom, 0, size) || 0)));
          if (e.css.opacity !== undefined) i.alpha = (i.alpha ?? 1) * Math.min(1, Math.max(0, Number(e.css.opacity)));
        }
      } else if (i.mark || i.br) i.width = 0;
    }
    return b.items;
  }
  /** The signs of a word, and the parts of an item before and after the first `n` of them. */
  signs(i) {
    return [...SIGNS.segment(i.w)].map((q) => q.segment);
  }
  cutAt(i, n) {
    const all = this.signs(i), make = (w, more) => {
      const L = shape(w, this.font(i.s)), q = {...i, w, L, ...more};
      return Object.assign(q, {width: this.wide(L.width) + this.cut(q.before || 0) + this.cut(q.after || 0)});
    }, side = (k) => i.steps?.filter((q) => q[1] === k);
    return [make(all.slice(0, n).join(''), {after: 0, tails: undefined, steps: side('before')}), make(all.slice(n).join(''), {before: 0, heads: undefined, glue: false, steps: side('after')})];
  }
  /** How many signs of a word have room in `W`. */
  fits(i, W) {
    const all = this.signs(i), font = this.font(i.s);
    let lo = 0, hi = all.length;
    while (lo < hi) {
      const k = (lo + hi + 1) >> 1;
      if (this.wide(shape(all.slice(0, k).join(''), font).width) + (i.before || 0) <= W + 0.5 / 64) lo = k;
      else hi = k - 1;
    }
    return lo;
  }
  /** How far it is from `x` to the next one of the places that tabs go to, which are eight spaces apart. */
  tab(i, x) {
    const n = i.s.tabSize ?? i.s.MozTabSize ?? 8, size = this.size(i.s), stop = /[a-z]/.test(n) ? len(n, size, size) : Number(n) * this.wide(i.L.width);
    if (!(stop > 0)) return 0;
    // one that is closer than half a space is passed over
    const far = stop - (x % stop);
    return far < i.L.width / 2 ? far + stop : far;
  }
  /** What stands in each line of width W, the first of which is `first` narrower. */
  rows(b, W, first) {
    const queue = [...this.shaped(b)], rows = [[]];
    let row = rows[0], x = first;
    const next = () => (rows.push((row = [])), (x = 0));
    for (let a = 0; a < queue.length; ) {
      // what may not be parted goes to the next line as a whole
      let z = a + 1;
      while (z < queue.length && queue[z].glue && !queue[z].space && !queue[a].tab) z++;
      const group = queue.slice(a, z);
      a = z;
      for (const i of group) if (i.atom) this.atom(i, W);
      const w = sum(group.map((i) => i.width)), [head] = group;
      if (head.br) {
        row.push(head);
        next();
        continue;
      }
      if (head.tab) {
        head.width = this.tab(head, x);
        row.push(head);
        x += head.width;
        continue;
      }
      if (!head.space && !head.once && !head.mark && x + w > W + 0.5 / 64) {
        const full = row.some((i) => i.w !== undefined || i.atom), any = head.s.wordBreak === 'break-all';
        if (full && !any && !whole(head.s)) next();
        if ((any || (x === 0 || !full) && w > W - x && (/^(anywhere|break-word)$/.test(head.s.overflowWrap) || head.s.wordBreak === 'break-word')) && group.some((i) => i.w !== undefined)) {
          // a word that may break anywhere: as many of its signs as there is room for, but never none in a line of its own
          let k = 0, at = x;
          while (k < group.length - 1 && at + group[k].width <= W + 0.5 / 64) at += group[k++].width;
          const i = group[k], n = i.w === undefined ? 0 : Math.max(this.fits(i, W - at), k || (full && any) ? 0 : 1), all = i.w === undefined ? 0 : this.signs(i).length;
          if (k || n) {
            const [p, q] = n && n < all ? this.cutAt(i, n) : n ? [i, null] : [null, i];
            row.push(...group.slice(0, k), ...(p ? [p] : []));
            const rest = [...(q ? [{...q, glue: false}] : []), ...group.slice(k + 1)];
            if (rest.length) {
              rest[0] = {...rest[0], glue: false};
              queue.splice(a, 0, ...rest);
              next();
            } else x = at + (p ? p.width : 0);
            continue;
          }
          next();
          queue.splice(a, 0, ...group);
          continue;
        }
      }
      if (head.space && !head.keep && !row.some((i) => !i.mark)) continue;
      row.push(...group);
      x += w;
    }
    if (rows[rows.length - 1].length === 0 && rows.length > 1) rows.pop();
    return rows;
  }
  /** Breaks a run of text into lines of width W. Returns the height. */
  lines(b, W) {
    const up = b.up, inset = len(b.s.textIndent, W, this.size(b.s)) || 0, limit = up && up.css.WebkitLineClamp && up.css.WebkitLineClamp !== 'none' ? Number(up.css.WebkitLineClamp) : 0;
    let rows = this.rows(b, W, inset), row;
    if (b.s.textWrapStyle === 'balance' && rows.length > 1 && rows.length <= 6 && !b.items.some((i) => i.br || i.atom)) {
      // lines of about one length: the narrowest that are not more
      let lo = W / rows.length / 2, hi = W;
      while (hi - lo > 1 / 64) {
        const k = (lo + hi) / 2, all = this.rows(b, k, inset);
        if (all.length <= rows.length && !all.some((r) => sum(r.filter((i, j) => !(i.space && j === r.length - 1)).map((i) => i.width)) > k + 0.5 / 64)) hi = k;
        else lo = k;
      }
      rows = this.rows(b, hi, inset);
    }
    const more = limit && rows.length > limit;
    if (more) rows = rows.slice(0, limit);
    const own = this.room(b.s, shape(' ', this.font(b.s)));
    let y = 0;
    b.rows = [];
    for (const [k, r] of rows.entries()) {
      row = r;
      while (row.length && row[row.length - 1].space && !row[row.length - 1].keep) row.pop();
      if (!row.some((i) => !i.mark)) {
        for (const i of row) i.mark.still = {x: 0, y, w: W, h: 0, fx: b.s.direction === 'rtl' ? 1 : 0, fy: 0, of: b};
        continue;
      }
      const last = k === rows.length - 1 && !more, ends = last || row.some((i) => i.br), from0 = k ? 0 : inset;
      const dots = (more && k === rows.length - 1) || (up && up.css.textOverflow === 'ellipsis' && clips(up.css) && sum(row.map((i) => i.width)) > W - from0 + 0.5);
      if (dots) row = this.shorten(row, W - from0);
      const rtl = b.s.direction === 'rtl', side = b.s.textAlign || 'start', tail = b.s.textAlignLast, al = ends && tail && tail !== 'auto' ? tail : side === 'justify' && ends && tail !== 'justify' ? 'start' : side;
      let gap = 0;
      if (al === 'justify' && !dots) {
        // what is left of the line goes to its spaces
        const blanks = sum(row.map((i) => (i.w === undefined || i.tab ? 0 : (i.w.match(/[ \u00a0]/g) || []).length))), left = W - from0 - sum(row.map((i) => i.width));
        if (blanks && left > 0) {
          gap = left / blanks;
          row = row.map((i) => {
            if (i.w === undefined || i.tab || !/[ \u00a0]/.test(i.w)) return i;
            const font = this.font(i.s), L = shape(i.w, {...font, words: font.words + gap});
            return {...i, L, width: L.width + this.cut(i.before || 0) + this.cut(i.after || 0)};
          });
        }
      }
      const plain = row.length > 1 && row.every((i) => i.w !== undefined && !i.tab && i.s === row[0].s && i.within === row[0].within && !i.before && !i.after);
      if (plain) {
        const own = this.font(row[0].s), font = gap ? {...own, words: own.words + gap} : own, w = row.map((i) => i.w).join(''), g = shape(w, font);
        const parts = row[0].s.decor && row[0].no !== row[row.length - 1].no ? row.reduce((a, i, j) => (j && i.no !== row[j - 1].no ? [...a, shape(row.slice(0, j).map((q) => q.w).join(''), font).width] : a), []) : null;
        row = [{...row[0], tails: row[row.length - 1].tails, space: false, w, L: g, width: this.wide(g.width), parts}];
      }
      let {up: high, down: low} = own;
      const tall = [];
      for (const i of row) {
        if (i.atom) {
          const v = i.atom.css.verticalAlign, h = i.high, size = this.size(i.s);
          if (v === 'top' || v === 'bottom') tall.push(i);
          else {
            i.up = v === 'middle' ? h / 2 + size * 0.26 : v === 'text-top' ? own.asc : v === 'text-bottom' ? h - own.desc : i.base + (v === 'super' ? size * 0.34 : v === 'sub' ? -size * 0.2 : len(v, h, size) || 0);
            i.down = h - i.up;
          }
        }
        if (i.up === undefined || i.br || i.mark) continue;
        high = Math.max(high, i.up + (i.raise || 0));
        low = Math.max(low, i.down - (i.raise || 0));
      }
      for (const i of tall) if (i.high > high + low) i.atom.css.verticalAlign === 'top' ? (low = i.high - high) : (high = i.high - low);
      for (const i of tall) i.up = i.atom.css.verticalAlign === 'top' ? high : i.high - low;
      const w = sum(row.map((i) => i.width)), free = W - from0 - w;
      const from = (rtl ? 0 : from0) + (al === 'center' || al === '-webkit-center' ? this.cut(Math.max(0, free) / 2) : al === 'right' || (al === 'end') !== rtl && al !== 'left' && al !== 'right' ? free : 0);
      b.rows.push({row: inOrder(row.map((i) => (i.w === undefined && !i.space ? Object.assign(i, {p: {display: 'inline-block'}}) : Object.assign(i, {p: {}}))), rtl), x: from, y, base: y + high, h: high + low, w});
      y += high + low;
    }
    return y;
  }
  /** A line that is cut off, with "..." at its end. */
  shorten(row, W) {
    const out = [...row], dots = (i) => ({...i, w: `${i.w.replace(/\s+$/, '')}\u2026`, space: false});
    while (out.length > 1 && (out[out.length - 1].w === undefined || sum(out.slice(0, -1).map((i) => i.width)) + shape('\u2026', this.font(out[out.length - 1].s)).width > W)) out.pop();
    const last = out[out.length - 1];
    if (last.w === undefined) return out;
    const before = sum(out.slice(0, -1).map((i) => i.width)), text = [...last.w];
    for (let n = text.length; n >= 0; n--) {
      const i = dots({...last, w: text.slice(0, n).join('')}), g = shape(i.w, this.font(i.s));
      if (before + g.width <= W || !n) return [...out.slice(0, -1), {...i, L: g, width: this.wide(g.width)}];
    }
    return out;
  }
  /** A box in a line of text. */
  atom(i, W) {
    const b = i.atom;
    this.edges(b, W);
    const w = this.width(b, W) ?? this.fit(b, W - b.mg[L] - b.mg[R]);
    this.lay(b, w, this.height(b, undefined));
    i.width = this.wide(b.w) + b.mg[L] + b.mg[R] + (i.before || 0) + (i.after || 0);
    i.high = b.h + b.mg[T] + b.mg[B];
    const base = b.kind === 'picture' || clips(b.css) ? undefined : this.baseline(b, true);
    i.base = base === undefined ? i.high : b.mg[T] + base;
  }

  /* --------------------------------------------------------------------------------------------------------- sizes */

  /** Border, padding and margins; percentages of them count in the width `rel` of the box around. */
  edges(b, rel) {
    const {css} = b, size = this.size(b.s);
    if (b.kind === 'text') return void (b.mg = [0, 0, 0, 0]);
    b.bd = SIDES.map((q) => (css[`border${q}Style`] && !/none|hidden/.test(css[`border${q}Style`]) ? Math.max(0, len(css[`border${q}Width`] ?? 3, 0, size) || 0) : 0));
    b.pd = SIDES.map((q) => Math.max(0, len(css[`padding${q}`], rel, size) || 0));
    b.free = SIDES.map((q) => css[`margin${q}`] === 'auto');
    b.mg = SIDES.map((q) => len(css[`margin${q}`], rel, size) || 0);
    b.ex = b.bd[L] + b.bd[R] + b.pd[L] + b.pd[R];
    b.ey = b.bd[T] + b.bd[B] + b.pd[T] + b.pd[B];
  }
  /** A size that is given, as that of the border box: Remotion's pages count border and padding in, unless told otherwise. */
  given(b, k, rel, extra) {
    const v = len(b.css[k], rel, this.size(b.s));
    return v === undefined ? undefined : Math.max(extra, b.css.boxSizing !== 'content-box' ? v : v + extra);
  }
  clampW(b, w, rel) {
    const word = (k) => (b.css[k] === 'max-content' ? this.intrinsic(b)[1] : b.css[k] === 'min-content' ? this.intrinsic(b)[0] : b.css[k] === 'fit-content' ? this.fit(b, rel) : this.given(b, k, rel, b.ex));
    const hi = word('maxWidth'), lo = word('minWidth');
    return Math.max(b.ex, lo ?? 0, hi === undefined ? w : Math.min(w, hi));
  }
  clampH(b, h, rel) {
    const hi = this.given(b, 'maxHeight', rel, b.ey), lo = this.given(b, 'minHeight', rel, b.ey);
    return Math.max(b.ey, lo ?? 0, hi === undefined ? h : Math.min(h, hi));
  }
  ratio(b) {
    const v = b.css.aspectRatio;
    if (v !== undefined && v !== 'auto') {
      const [a, c = 1] = String(v).replace('auto', '').split('/').map((q) => parseFloat(q));
      if (a > 0 && c > 0) return a / c;
    }
    return undefined;
  }
  /** The width that the style gives, or undefined. */
  width(b, rel) {
    if (b.kind === 'text') return undefined;
    const v = b.css.width;
    let w = v === 'max-content' ? this.intrinsic(b)[1] : v === 'min-content' ? this.intrinsic(b)[0] : v === 'fit-content' ? this.fit(b, rel - b.mg[L] - b.mg[R]) : v === 'stretch' || v === '-webkit-fill-available' ? rel - b.mg[L] - b.mg[R] : this.given(b, 'width', rel, b.ex);
    if (w === undefined && b.kind !== 'picture') {
      const r = this.ratio(b), h = r && this.given(b, 'height', undefined, b.ey);
      if (h !== undefined) w = b.css.boxSizing !== 'content-box' ? h * r : (h - b.ey) * r + b.ex;
    }
    if (b.kind === 'picture' && w === undefined) w = this.picture(b, rel)[0];
    return w === undefined ? undefined : this.clampW(b, w, rel);
  }
  height(b, rel) {
    if (b.kind === 'text') return undefined;
    const h = this.given(b, 'height', rel, b.ey);
    return h === undefined ? undefined : this.clampH(b, h, rel);
  }
  /** The size of a picture whose style does not say all of it. */
  picture(b, relW, relH) {
    const [nw, nh, ratio] = this.f.natural(b.n), r = this.ratio(b) ?? ratio;
    let w = this.given(b, 'width', relW, b.ex), h = this.given(b, 'height', relH, b.ey);
    if (w === undefined) w = h !== undefined && r ? (h - b.ey) * r + b.ex : nw + b.ex;
    w = this.clampW(b, w, relW ?? 0);
    if (h === undefined) h = r ? (w - b.ex) / r + b.ey : nh + b.ey;
    return [w, this.clampH(b, h, relH)];
  }
  /** The narrowest and the widest that a border box wants to be. */
  intrinsic(b) {
    if (b.iw) return b.iw;
    let lo = 0, hi = 0;
    const room = (k) => {
      this.edges(k, 0);
      const w = k.kind === 'picture' ? this.picture(k)[0] : this.width({...k, css: /%/.test(k.css.width) ? {...k.css, width: undefined} : k.css}, 0), m = k.mg[L] + k.mg[R];
      if (w !== undefined) return [(k.kind === 'picture' && /%/.test(k.css.maxWidth || k.css.width || '') ? k.ex : w) + m, w + m];
      const [x, y] = this.intrinsic(k);
      return [this.clampW({...k, iw: [x, y]}, x, 1e7) + m, this.clampW({...k, iw: [x, y]}, y, 1e7) + m];
    };
    const kids = b.kids.filter((k) => !k.mark);
    if (b.kind === 'text') {
      let x = len(b.s.textIndent, 0, this.size(b.s)) || 0, g = 0;
      const once = whole(b.s), any = b.s.overflowWrap === 'anywhere' || /^break-(all|word)$/.test(b.s.wordBreak);
      let space = 0;
      for (const i of this.shaped(b)) {
        if (i.atom) {
          const [p, q] = room(i.atom);
          i.width = q;
          g = p;
        } else g = any && i.w !== undefined && !i.space ? Math.max(...this.signs(i).map((q) => this.wide(shape(q, this.font(i.s)).width))) : i.glue ? g + i.width : i.width;
        if (i.tab) x += this.tab(i, x);
        else if (i.br) {
          hi = Math.max(hi, x);
          x = space = 0;
        } else if (i.space && !i.keep) space = x ? i.width : 0;
        else {
          x += space + i.width;
          space = 0;
          lo = Math.max(lo, g);
        }
      }
      hi = Math.max(hi, x);
      if (once) lo = hi;
    } else if (b.kind === 'picture') lo = hi = this.picture(b)[0] - b.ex;
    else if (b.kind === 'flex') {
      const all = kids.map(room), g = (len(b.css.columnGap, 0, this.size(b.s)) || 0) * Math.max(0, kids.length - 1);
      if (/column/.test(b.css.flexDirection || '')) [lo, hi] = [Math.max(0, ...all.map((q) => q[0])), Math.max(0, ...all.map((q) => q[1]))];
      else [lo, hi] = [/wrap/.test((b.css.flexWrap || '').replace('nowrap', '')) ? Math.max(0, ...all.map((q) => q[0])) : sum(all.map((q) => q[0])) + g, sum(all.map((q) => q[1])) + g];
    } else if (b.kind === 'grid') {
      kids.forEach((k) => this.edges(k, 0));
      const g = this.cells(b, kids, undefined, undefined), space = (len(b.css.columnGap, 0, this.size(b.s)) || 0) * Math.max(0, g.cols.length - 1);
      lo = sum(this.tracks(g.cols, g.at, 0, (k) => [room(k)[0], room(k)[0]], undefined, 0, false)) + space;
      hi = sum(this.tracks(g.cols, g.at, 0, room, undefined, 0, false)) + space;
    } else for (const k of kids) {
      const [x, y] = room(k);
      lo = Math.max(lo, x);
      hi = Math.max(hi, y);
    }
    const ex = b.ex || 0;
    return (b.iw = [lo + ex, Math.max(lo, hi) + ex]);
  }
  /** As wide as it wants to be, within the room there is. */
  fit(b, room) {
    const [lo, hi] = this.intrinsic(b);
    return Math.min(hi, Math.max(lo, room));
  }
  /** The height of a box of width w, remembered. */
  high(b, w, H) {
    const key = `${w}|${H}`;
    let h = (b.hs ||= new Map()).get(key);
    if (h === undefined) b.hs.set(key, (h = this.lay(b, w, H)));
    return h;
  }

  /* ----------------------------------------------------------------------------------------------- block containers */

  /** Lays a box out: border box W wide and H high (undefined: as high as what it holds). Its kids get x, y in its border box. */
  lay(b, W, H) {
    b.w = W;
    if (b.kind === 'text') return (b.h = this.lines(b, W));
    if (b.kind === 'picture') return (b.h = H ?? (this.ratio(b) ?? this.f.natural(b.n)[2] ? this.clampH(b, (W - b.ex) / (this.ratio(b) ?? this.f.natural(b.n)[2]) + b.ey) : this.picture(b)[1]));
    const r = H === undefined && b.n ? this.ratio(b) : undefined;
    if (r) H = this.clampH(b, b.css.boxSizing !== 'content-box' ? W / r : (W - b.ex) / r + b.ey);
    const inner = (h) => (h === undefined ? undefined : Math.max(0, h - b.ey)), work = (h) => (b.kind === 'flex' ? this.flex(b, W - b.ex, inner(h)) : b.kind === 'grid' ? this.grid(b, W - b.ex, inner(h)) : this.block(b, W - b.ex, inner(h)));
    const need = work(H) + b.ey;
    if (H !== undefined) return (b.h = H);
    const h = this.clampH(b, need);
    if (h !== need && b.kind !== 'block') work(h);
    return (b.h = h);
  }
  /** Margins above (below) a box together with those inside it that touch them: the largest one and the smallest negative one. */
  outer(b, side, w) {
    const m = [Math.max(0, b.mg[side]), Math.min(0, b.mg[side])];
    if (b.apart || b.kind !== 'block' || b.bd[side] || b.pd[side] || !b.kids || (side === B && (this.height(b, undefined) !== undefined || this.ratio(b)))) return m;
    const kids = b.kids.filter((k) => !k.mark), k = side === T ? kids[0] : kids[kids.length - 1];
    if (!k || k.kind === 'text') return m;
    this.edges(k, w);
    const q = this.outer(k, side, w);
    return [Math.max(m[0], q[0]), Math.min(m[1], q[1])];
  }
  block(b, W, H) {
    const px = b.bd[L] + b.pd[L], py = b.bd[T] + b.pd[T], rtl = b.s.direction === 'rtl';
    let y = 0, before = [0, 0], first = true;
    const reach = b.n && !b.apart && !b.bd[T] && !b.pd[T], reachDown = b.n && !b.apart && !b.bd[B] && !b.pd[B] && H === undefined;
    for (const k of b.kids) {
      if (k.mark) {
        k.mark.still = {x: px, y: py + y + (first && reach ? 0 : before[0] + before[1]), w: W, h: 0, fx: rtl ? 1 : 0, fy: 0, of: b};
        continue;
      }
      this.edges(k, W);
      const above = this.outer(k, T, W), join = [Math.max(before[0], above[0]), Math.min(before[1], above[1])];
      if (!(first && reach)) y += join[0] + join[1];
      let w = this.width(k, W);
      if (w === undefined) w = k.kind === 'text' ? W : this.clampW(k, W - k.mg[L] - k.mg[R], W);
      const h = this.lay(k, w, this.height(k, H)), left = W - w - k.mg[L] - k.mg[R];
      let x = k.mg[L];
      if (k.free && k.free[L] && k.free[R]) x = Math.max(0, left / 2);
      else if (k.free && k.free[L]) x = Math.max(0, left);
      else if (rtl && !(k.free && k.free[R])) x = W - w - k.mg[R];
      k.x = px + x;
      k.y = py + y;
      const below = this.outer(k, B, W);
      if (!h && k.kind === 'block' && !k.apart && !k.kids.length) before = [Math.max(join[0], below[0]), Math.min(join[1], below[1])], (y -= first && reach ? 0 : join[0] + join[1]);
      else {
        y += h;
        before = below;
      }
      first = false;
    }
    return y + (reachDown ? 0 : before[0] + before[1]);
  }
  /** Where the first (last) line of text inside a box stands, from its top. */
  baseline(b, last = false) {
    if (b.kind === 'text') {
      const r = b.rows && b.rows[last ? b.rows.length - 1 : 0];
      return r && r.base;
    }
    if (b.kind === 'picture') return undefined;
    const kids = (b.order || b.kids).filter((k) => !k.mark);
    for (const k of last && b.kind === 'block' ? [...kids].reverse() : kids) {
      const v = this.baseline(k, last);
      if (v !== undefined) return k.y + v;
    }
    return undefined;
  }

  /* ---------------------------------------------------------------------------------------------------------- flex */

  flex(b, W, H) {
    const {css} = b, size = this.size(b.s), dir = css.flexDirection || 'row', row = !dir.startsWith('column'), rtl = b.s.direction === 'rtl';
    const back = dir.endsWith('reverse') !== (row && rtl), wrap = css.flexWrap || 'nowrap', px = b.bd[L] + b.pd[L], py = b.bd[T] + b.pd[T];
    const main = row ? W : H, cross = row ? H : W, gapX = len(css.columnGap, W, size) || 0, gapY = len(css.rowGap, H ?? 0, size) || 0, [gm, gc] = row ? [gapX, gapY] : [gapY, gapX];
    const [a, z, ca, cz] = row ? [L, R, T, B] : [T, B, L, R], align = (k) => (auto(k.css.alignSelf) ? css.alignItems || 'normal' : k.css.alignSelf).replace(/^(safe|unsafe|first) /, '');
    const items = b.kids.filter((k) => !k.mark).sort((p, q) => (Number(p.css.order) || 0) - (Number(q.css.order) || 0));
    b.order = items;
    const stretch = (k) => /^(normal|stretch)$/.test(align(k)) && !(k.free && (k.free[ca] || k.free[cz])) && (row ? auto(k.css.height) : auto(k.css.width)) && k.kind !== 'text' ;
    for (const k of items) {
      this.edges(k, W);
      const {css: q} = k, m = k.mg, e = row ? k.ex || 0 : k.ey || 0, es = this.size(k.s), grow = Number(q.flexGrow ?? 0), shrink = Number(q.flexShrink ?? 1);
      let basis = q.flexBasis ?? 'auto', v;
      if (basis !== 'auto' && basis !== 'content') {
        v = len(basis, main, es);
        if (v !== undefined) v = Math.max(e, q.boxSizing !== 'content-box' ? v : v + e);
        else if (typeof basis === 'string' && !/content/.test(basis)) basis = 'content';
      }
      // a column's items need their width before their height
      if (!row) k.cw = this.width(k, W) ?? (stretch(k) || k.kind === 'text' && /^(normal|stretch)$/.test(align(k)) ? this.clampW({...k, ex: k.ex || 0}, W - m[L] - m[R], W) : k.kind === 'text' ? Math.min(this.fit(k, W), Math.max(W, 0) || Infinity) : this.clampW(k, this.fit(k, W - m[L] - m[R]), W));
      const own = row ? (basis === 'auto' || v === undefined ? (k.kind === 'picture' && auto(q.width) && stretch(k) && H !== undefined && !auto(H) && this.f.natural(k.n)[2] && wrap === 'nowrap' ? (H - m[T] - m[B] - k.ey) * this.f.natural(k.n)[2] + k.ex : basis === 'content' ? undefined : this.width(k, W)) : undefined) : basis === 'content' ? undefined : this.height(k, H);
      const natural = () => (row ? (k.kind === 'picture' ? this.picture(k, W, H)[0] : this.intrinsic(k)[1]) : k.kind === 'picture' ? this.lay(k, k.cw, undefined) : this.high(k, k.cw, undefined));
      if (v === undefined) v = own ?? natural();
      // an item does not shrink below its longest word, or its own size if that is smaller, unless it hides what sticks out
      const said = row ? len(q.minWidth, W, es) : len(q.minHeight, H, es), top = row ? this.given(k, 'maxWidth', W, e) : this.given(k, 'maxHeight', H, e);
      let lo;
      if (said !== undefined && k.kind !== 'text') lo = Math.max(e, q.boxSizing !== 'content-box' ? said : said + e);
      else if (clips(q)) lo = e;
      else {
        const content = row ? this.intrinsic(k)[0] : k.kind === 'picture' ? natural() : this.high(k, k.cw, undefined), fixed = row ? (k.kind === 'text' ? undefined : this.given(k, 'width', W, e)) : k.kind === 'text' ? undefined : this.given(k, 'height', H, e);
        lo = Math.min(content, fixed ?? Infinity, top ?? Infinity);
      }
      Object.assign(k, {base: v, lo, hi: top ?? Infinity, grow, shrink, size: Math.max(lo, Math.min(v, top ?? Infinity)), around: m[a] + m[z], e});
    }
    const lines = [];
    if (wrap === 'nowrap' || main === undefined) lines.push(items);
    else {
      let line = null, x = 0;
      for (const k of items) {
        const w = k.size + k.around;
        if (!line || x + gm + w > main + 0.01) lines.push((line = [])), (x = -gm);
        line.push(k);
        x += gm + w;
      }
    }
    const room = main ?? Math.max(0, ...lines.map((l) => sum(l.map((k) => k.size + k.around)) + gm * Math.max(0, l.length - 1)));
    for (const l of lines) this.stretch(l, room - gm * Math.max(0, l.length - 1));
    // across
    const heights = lines.map((l) => {
      let up = 0, down = 0, high = 0;
      for (const k of l) {
        if (row) {
          const h = this.height(k, H) ?? (H !== undefined && lines.length === 1 && wrap === 'nowrap' && stretch(k) ? this.clampH(k, H - k.mg[T] - k.mg[B], H) : undefined);
          k.across = h ?? this.high(k, k.size, undefined);
          if (h !== undefined || k.hs?.size !== 1) this.lay(k, k.size, h);
        } else k.across = k.cw;
        const total = k.across + k.mg[ca] + k.mg[cz];
        if (row && align(k) === 'baseline') {
          k.line = k.mg[T] + (this.baseline(k) ?? k.across);
          up = Math.max(up, k.line);
          down = Math.max(down, total - k.line);
        } else high = Math.max(high, total);
      }
      return Object.assign([Math.max(high, up + down)], {up});
    });
    const ups = heights.map((h) => h.up), across = heights.map((h) => h[0]);
    if (lines.length === 1 && wrap === 'nowrap' && cross !== undefined) across[0] = cross;
    const total = sum(across) + gc * Math.max(0, lines.length - 1), whole = cross ?? total;
    let [c0, cg] = [0, gc];
    if (lines.length && !(lines.length === 1 && wrap === 'nowrap')) {
      const how = css.alignContent || 'normal';
      if (/^(normal|stretch)$/.test(how) && whole > total) across.forEach((_, i) => (across[i] += (whole - total) / lines.length));
      else [c0, cg] = spread(how, whole - total, lines.length, gc);
    }
    let c = c0;
    for (const [i, l] of lines.entries()) {
      const left = room - sum(l.map((k) => k.size + k.around)) - gm * Math.max(0, l.length - 1), free = l.reduce((n, k) => n + (k.free ? k.free[a] + k.free[z] : 0), 0);
      let how = css.justifyContent || 'normal';
      if (how === 'left' || how === 'right') how = row ? ((how === 'left') !== rtl ? 'start' : 'end') : 'start';
      // start and end go by the way of writing, flex-start and flex-end by the way of the items
      if (dir.endsWith('reverse')) how = how === 'start' ? 'flex-end' : how === 'end' ? 'flex-start' : how;
      let [m0, mg] = free && left > 0 ? [0, gm] : spread(how, left, l.length, gm);
      for (const k of l) {
        const share = free && left > 0 ? left / free : 0;
        m0 += k.mg[a] + (k.free && k.free[a] ? share : 0);
        if (stretch(k)) {
          const w = across[i] - k.mg[ca] - k.mg[cz];
          k.across = row ? this.clampH(k, w, H) : this.clampW(k, w, W);
        }
        if (row) this.lay(k, k.size, k.kind === 'text' ? undefined : k.across);
        else this.lay(k, k.across, k.kind === 'text' ? undefined : k.size);
        const rest = across[i] - k.across - k.mg[ca] - k.mg[cz], how = align(k), fc = k.free && (k.free[ca] || k.free[cz]) ? (k.free[ca] ? (k.free[cz] ? Math.max(0, rest) / 2 : Math.max(0, rest)) : 0) : how === 'center' ? rest / 2 : /^(flex-end|end|self-end)$/.test(how) ? rest : how === 'baseline' && row ? ups[i] - k.line : 0;
        const flip = !row && rtl && !/^(center)$/.test(how), cc = c + k.mg[ca] + (flip && !k.free?.[ca] ? rest - fc : fc);
        const mm = back ? room - m0 - k.size : m0, over = wrap === 'wrap-reverse' ? whole - cc - k.across : cc;
        [k.x, k.y] = row ? [px + mm, py + over] : [px + over, py + mm];
        m0 += k.size + k.mg[z] + (k.free && k.free[z] ? share : 0) + mg;
      }
      c += across[i] + cg;
    }
    // absolute boxes stand as if each were the only item
    for (const {mark: k} of b.kids) if (k) {
      const how = align(k), j = css.justifyContent || 'normal', fm = /center|space-around|space-evenly/.test(j) ? 0.5 : /end|right/.test(j) !== back ? 1 : 0, fc = /center/.test(how) ? 0.5 : /end/.test(how) ? 1 : 0;
      k.still = {x: px, y: py, w: W, h: row ? whole : room, fx: row ? fm : fc, fy: row ? fc : fm, of: b};
    }
    return row ? whole : room;
  }
  /** Shares the room of a line out among its items (the loop of the flexbox specification). */
  stretch(l, room) {
    const grow = sum(l.map((k) => k.size + k.around)) < room, factor = (k) => (grow ? k.grow : k.shrink), open = new Set();
    for (const k of l) if (factor(k) && !(grow ? k.base > k.size : k.base < k.size)) open.add(k);
    const left = () => room - sum(l.map((k) => (open.has(k) ? k.base : k.size) + k.around)), start = left();
    while (open.size) {
      let free = left();
      const f = sum([...open].map(factor));
      if (f < 1 && Math.abs(start * f) < Math.abs(free)) free = start * f;
      const weight = sum([...open].map((k) => (grow ? k.grow : k.shrink * (k.base - k.e))));
      let over = 0;
      for (const k of open) {
        const want = weight ? k.base + (free * (grow ? k.grow : k.shrink * (k.base - k.e))) / weight : k.base;
        k.size = Math.max(k.lo, Math.min(want, k.hi));
        k.off = k.size - want;
        over += k.off;
      }
      for (const k of [...open]) if (!(Math.abs(over) >= 1e-6) || (over > 0 ? k.off > 0 : k.off < 0)) open.delete(k);
    }
  }

  /* ---------------------------------------------------------------------------------------------------------- grid */

  /** A track list as [{lo, hi}] and the names of its lines. */
  template(v, avail, space, size) {
    const out = [], names = {}, name = (q) => q.slice(1, -1).trim().split(/\s+/).forEach((k) => (names[k] ||= []).push(out.length + 1));
    const one = (q) => {
      const m = q.match(/^minmax\((.*)\)$/s), f = q.match(/^fit-content\((.*)\)$/s), side = (e) => (/fr$/.test(e) ? {fr: parseFloat(e)} : /content|auto/.test(e) ? e : len(e, avail, size) ?? 'auto');
      if (f) return {lo: 'auto', hi: 'max-content', cap: len(f[1], avail, size)};
      if (m) {
        const [a, b] = split(m[1], ',').map(side);
        return {lo: a.fr ? 'auto' : a, hi: b};
      }
      const t = side(q);
      return {lo: t.fr !== undefined ? 'auto' : t, hi: t};
    };
    const add = (list) => {
      for (const q of list) if (q.startsWith('[')) name(q); else out.push(one(q));
    };
    for (const q of split(v)) {
      const m = q.match(/^repeat\((.*)\)$/s);
      if (!m) add([q]);
      else {
        const [n, ...rest] = split(m[1], ','), list = split(rest.join(','));
        let times = Number(n);
        if (Number.isNaN(times)) {
          const w = sum(list.filter((e) => !e.startsWith('[')).map((e) => {
            const t = one(e);
            return typeof t.hi === 'number' ? Math.max(t.hi, typeof t.lo === 'number' ? t.lo : 0) : typeof t.lo === 'number' ? t.lo : 0;
          }));
          times = avail === undefined || !w ? 1 : Math.max(1, Math.floor((avail + space + 0.01) / (w + space * list.length)));
          if (n.trim() === 'auto-fit') out.fit = [out.length, out.length + times * list.length];
        }
        for (let i = 0; i < times; i++) add(list);
      }
    }
    return Object.assign(out, {names});
  }
  /** Which cells the items take: {cols, rows, at: Map(item → [column, end, row, end])}. */
  cells(b, items, W, H) {
    const {css} = b, size = this.size(b.s), list = (v, avail, g) => (v === undefined || v === 'none' ? Object.assign([], {names: {}}) : this.template(v, avail, g, size));
    if (/subgrid|masonry/.test(`${css.gridTemplateColumns} ${css.gridTemplateRows}`)) this.f.warn('subgrid is not read');
    const cols = list(css.gridTemplateColumns, W, len(css.columnGap, W, size) || 0), rows = list(css.gridTemplateRows, H, len(css.rowGap, H, size) || 0);
    if (css.gridTemplateAreas && css.gridTemplateAreas !== 'none') {
      const map = [...css.gridTemplateAreas.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => (m[1] ?? m[2]).trim().split(/\s+/));
      const mark = (t, k, v) => (t.names[k] ||= [v]);
      map.forEach((r, y) => r.forEach((k, x) => {
        if (/^\.+$/.test(k)) return;
        if ((map[y - 1] || [])[x] !== k && r[x - 1] !== k) mark(rows, `${k}-start`, y + 1), mark(cols, `${k}-start`, x + 1);
        if ((map[y + 1] || [])[x] !== k && r[x + 1] !== k) mark(rows, `${k}-end`, y + 2), mark(cols, `${k}-end`, x + 2);
      }));
      while (cols.length < Math.max(...map.map((r) => r.length))) cols.push({lo: 'auto', hi: 'auto'});
      while (rows.length < map.length) rows.push({lo: 'auto', hi: 'auto'});
    }
    const line = (v, t, end) => {
      if (auto(v)) return null;
      if (typeof v === 'number' || /^-?\d+$/.test(v)) return +v < 0 ? t.length + 2 + +v : +v;
      const m = String(v).match(/^span\s+(\d+)$/);
      if (m) return {span: +m[1]};
      const q = t.names[`${v}-${end ? 'end' : 'start'}`] || t.names[v];
      return q ? q[0] : null;
    };
    const range = (k, name, t) => {
      let p = line(k.css[`${name}Start`], t, false), q = line(k.css[`${name}End`], t, true);
      if (typeof p === 'number' && typeof q === 'number') return p === q ? [p, p + 1] : [Math.min(p, q), Math.max(p, q)];
      const n = (p && p.span) || (q && q.span) || 1;
      return typeof p === 'number' ? [p, p + n] : typeof q === 'number' ? [q - n, q] : [null, n];
    };
    const flow = css.gridAutoFlow || 'row', down = /column/.test(flow), dense = /dense/.test(flow), at = new Map(), used = new Set();
    // u: along the flow (columns, usually), v: the way new lines are added
    const ranges = [...items].sort((p, q) => (Number(p.css.order) || 0) - (Number(q.css.order) || 0)).map((k) => {
      const c = range(k, 'gridColumn', cols), r = range(k, 'gridRow', rows);
      return {k, u: down ? r : c, v: down ? c : r};
    });
    const wide = Math.max(down ? rows.length : cols.length, 1, ...ranges.map(({u}) => (u[0] === null ? u[1] : u[1] - 1)));
    const free = (u, v, n, m) => {
      for (let i = u; i < u + n; i++) for (let j = v; j < v + m; j++) if (used.has(`${i},${j}`)) return false;
      return true;
    };
    const take = (k, u, v, n, m) => {
      for (let i = u; i < u + n; i++) for (let j = v; j < v + m; j++) used.add(`${i},${j}`);
      at.set(k, down ? [v, v + m, u, u + n] : [u, u + n, v, v + m]);
    };
    for (const {k, u, v} of ranges) if (u[0] !== null && v[0] !== null) take(k, u[0], v[0], u[1] - u[0], v[1] - v[0]);
    for (const {k, u, v} of ranges) if (u[0] === null && v[0] !== null) {
      let i = 1;
      while (!free(i, v[0], u[1], v[1] - v[0])) i++;
      take(k, i, v[0], u[1], v[1] - v[0]);
    }
    let [x, y] = [1, 1];
    for (const {k, u, v} of ranges) if (v[0] === null) {
      if (dense) [x, y] = [1, 1];
      if (u[0] !== null) {
        if (u[0] < x) y++;
        x = u[0];
        while (!free(x, y, u[1] - u[0], v[1])) y++;
        take(k, x, y, u[1] - u[0], v[1]);
      } else {
        while (x + u[1] - 1 > wide || !free(x, y, u[1], v[1])) if (++x + u[1] - 1 > wide) [x, y] = [1, y + 1];
        take(k, x, y, u[1], v[1]);
      }
    }
    // lines before the first one shift everything
    const all = [...at.values()], x0 = Math.min(1, ...all.map((q) => q[0])), y0 = Math.min(1, ...all.map((q) => q[2]));
    const extend = (t, v, before, upto, avail) => {
      const more = auto(v) ? [{lo: 'auto', hi: 'auto'}] : this.template(v, avail, 0, size), explicit = t.length;
      for (let i = 0; i < before; i++) t.unshift(more[more.length - 1 - (i % more.length)]);
      for (let i = explicit; t.length < upto; i++) t.push(more[(i - explicit) % more.length]);
    };
    for (const q of all) (q[0] -= x0), (q[1] -= x0), (q[2] -= y0), (q[3] -= y0);
    extend(cols, css.gridAutoColumns, 1 - x0, Math.max(0, ...all.map((q) => q[1])), W);
    extend(rows, css.gridAutoRows, 1 - y0, Math.max(0, ...all.map((q) => q[3])), H);
    for (const [t, i] of [[cols, 0], [rows, 2]]) if (t.fit) for (let j = t.fit[0]; j < t.fit[1]; j++) if (!all.some((q) => q[i] <= j && q[i + 1] > j)) t[j] = {lo: 0, hi: 0, gone: true};
    return {cols, rows, at};
  }
  /** Sizes of tracks. `want(item)`: the least and the most that an item asks for; `avail`: the room, if it is known. */
  tracks(list, at, axis, want, avail, space, stretch) {
    const n = list.length, base = list.map((t) => (typeof t.lo === 'number' ? t.lo : 0)), top = list.map((t) => (typeof t.hi === 'number' ? Math.max(t.hi, typeof t.lo === 'number' ? t.lo : 0) : typeof t.hi === 'object' || /content|auto/.test(t.hi) ? -1 : 0));
    const items = [...at].map(([k, q]) => ({k, a: q[axis], z: q[axis + 1]})).sort((p, q) => p.z - p.a - (q.z - q.a)), fr = (t) => (typeof t.hi === 'object' ? t.hi.fr : 0), word = (v) => typeof v === 'string';
    for (const {k, a, z} of items) {
      const span = list.slice(a, z), idx = span.map((_, i) => a + i);
      if (!span.some((t) => word(t.lo) || word(t.hi))) continue;
      const [lo, hi] = want(k), inner = space * (z - a - 1);
      const raise = (v, arr, ok) => {
        const who = idx.filter((i) => ok(list[i]));
        if (!who.length) return;
        const more = v - inner - sum(idx.map((i) => Math.max(0, arr[i] < 0 ? base[i] : arr[i])));
        if (more > 0) for (const i of who) arr[i] = Math.max(0, arr[i] < 0 ? base[i] : arr[i]) + more / who.length;
        else for (const i of who) if (arr[i] < 0) arr[i] = base[i];
      };
      const flexible = span.some(fr);
      if (z - a > 1 && flexible) {
        raise(lo, base, (t) => word(t.lo) && fr(t));
        continue;
      }
      raise(lo, base, (t) => word(t.lo) && t.lo !== 'max-content');
      raise(hi, base, (t) => t.lo === 'max-content');
      raise(lo, top, (t) => t.hi === 'min-content');
      raise(Math.min(hi, span[0].cap ?? Infinity), top, (t) => t.hi === 'auto' || t.hi === 'max-content');
    }
    for (let i = 0; i < n; i++) if (!fr(list[i])) top[i] = Math.max(top[i], base[i]);
    const gaps = space * Math.max(0, list.filter((t) => !t.gone).length - 1), flexes = list.some(fr);
    if (avail === undefined) for (let i = 0; i < n; i++) base[i] = fr(list[i]) ? base[i] : top[i];
    else {
      let free = avail - gaps - sum(base);
      for (let open = list.map((_, i) => i).filter((i) => !fr(list[i]) && top[i] > base[i] + 1e-6); free > 1e-6 && open.length; ) {
        const step = Math.min(free / open.length, ...open.map((i) => top[i] - base[i]));
        for (const i of open) base[i] += step;
        free -= step * open.length;
        open = open.filter((i) => top[i] > base[i] + 1e-6);
      }
    }
    if (flexes) {
      let unit = 0;
      if (avail === undefined) {
        for (const {k, a, z} of items) {
          const f = sum(list.slice(a, z).map(fr));
          if (f) unit = Math.max(unit, (want(k)[1] - space * (z - a - 1) - sum(list.slice(a, z).map((t, i) => (fr(t) ? 0 : base[a + i])))) / Math.max(1, f));
        }
        list.forEach((t, i) => fr(t) && (unit = Math.max(unit, base[i] / Math.max(1, fr(t)))));
      } else {
        const stiff = new Set();
        for (;;) {
          const who = list.map((_, i) => i).filter((i) => fr(list[i]) && !stiff.has(i)), room = avail - gaps - sum(base.filter((_, i) => !who.includes(i)));
          unit = who.length ? Math.max(0, room) / Math.max(1, sum(who.map((i) => fr(list[i])))) : 0;
          const bad = who.filter((i) => base[i] > unit * fr(list[i]) + 1e-6);
          if (!bad.length) break;
          bad.forEach((i) => stiff.add(i));
        }
      }
      list.forEach((t, i) => fr(t) && (base[i] = Math.max(base[i], unit * fr(t))));
    } else if (stretch && avail !== undefined) {
      const who = list.map((_, i) => i).filter((i) => list[i].hi === 'auto'), free = avail - gaps - sum(base);
      if (free > 0) for (const i of who) base[i] += free / who.length;
    }
    return base;
  }
  grid(b, W, H) {
    const {css} = b, size = this.size(b.s), items = b.kids.filter((k) => !k.mark), gx = len(css.columnGap, W, size) || 0, gy = len(css.rowGap, H ?? 0, size) || 0;
    const px = b.bd[L] + b.pd[L], py = b.bd[T] + b.pd[T], rtl = b.s.direction === 'rtl';
    b.order = [...items].sort((p, q) => (Number(p.css.order) || 0) - (Number(q.css.order) || 0));
    for (const k of items) this.edges(k, W);
    const {cols, rows, at} = this.cells(b, items, W, H), jc = css.justifyContent || 'normal', ac = css.alignContent || 'normal';
    const wantW = (k) => {
      const m = k.mg[L] + k.mg[R], w = /%/.test(k.css.width || '') ? undefined : this.width(k, W), [lo, hi] = this.intrinsic(k);
      if (w !== undefined) return [(clips(k.css) || k.kind === 'picture' && /%/.test(k.css.maxWidth || '') ? Math.min(w, k.ex) : w) + m, w + m];
      const floor = k.kind === 'text' ? lo : clips(k.css) ? k.ex : lo, own = (v) => (k.kind === 'text' ? v : this.clampW(k, v, W));
      return [own(floor) + m, own(hi) + m];
    };
    const ws = this.tracks(cols, at, 0, wantW, W, gx, /normal|stretch/.test(jc)), place = (list, how, room, g, t) => {
      const n = list.filter((_, i) => !t[i].gone).length, [from, step] = spread(how.replace(/^(safe|unsafe) /, ''), room - sum(list) - g * Math.max(0, n - 1), n, g), out = [];
      let x = from;
      list.forEach((w, i) => {
        out.push([x, x + w]);
        if (!t[i].gone) x += w + step;
      });
      return out;
    };
    const xs = place(ws, jc, W, gx, cols), wide = (q) => xs[q[1] - 1][1] - xs[q[0]][0];
    const how = (k, axis) => {
      const own = k.css[axis ? 'alignSelf' : 'justifySelf'], all = css[axis ? 'alignItems' : 'justifyItems'];
      return (auto(own) ? (auto(all) || all === 'legacy' ? (k.kind === 'picture' ? 'start' : 'stretch') : all) : own).replace(/^(safe|unsafe|first) /, '');
    };
    for (const k of items) {
      const area = wide(at.get(k)), room = area - k.mg[L] - k.mg[R];
      k.cw = this.width(k, area) ?? (k.kind === 'text' ? room : how(k, 0) === 'stretch' && !k.free[L] && !k.free[R] ? this.clampW(k, room, area) : this.clampW(k, this.fit(k, room), area));
    }
    const wantH = (k) => {
      const h = (/%/.test(k.css.height || '') ? undefined : this.height(k, undefined)) ?? this.high(k, k.cw, undefined), v = h + k.mg[T] + k.mg[B];
      return [v, v];
    };
    const hs = this.tracks(rows, at, 2, wantH, H, gy, /normal|stretch/.test(ac)), whole = H ?? sum(hs) + gy * Math.max(0, rows.filter((t) => !t.gone).length - 1), ys = place(hs, ac, whole, gy, rows);
    for (const k of items) {
      const q = at.get(k), ax = xs[q[0]][0], ay = ys[q[2]][0], aw = wide(q), ah = ys[q[3] - 1][1] - ys[q[2]][0], up = how(k, 1), free = k.free || [];
      const h = this.height(k, ah) ?? (up === 'stretch' && k.kind !== 'text' && !this.ratio(k) && !free[T] && !free[B] ? this.clampH(k, ah - k.mg[T] - k.mg[B], ah) : undefined);
      this.lay(k, k.cw, h);
      const put = (room, a, z, h, flip) => (a && z ? Math.max(0, room) / 2 : a ? Math.max(0, room) : z ? 0 : h === 'center' ? room / 2 : /end$|^right$/.test(h) !== !!flip ? room : 0);
      k.x = px + ax + k.mg[L] + put(aw - k.w - k.mg[L] - k.mg[R], free[L], free[R], how(k, 0), false);
      k.y = py + ay + k.mg[T] + put(ah - k.h - k.mg[T] - k.mg[B], free[T], free[B], up, false);
      if (rtl) k.x = 2 * px + W - k.x - k.w + (k.mg[L] - k.mg[R]);
    }
    for (const {mark: k} of b.kids) if (k) k.still = {x: px, y: py, w: W, h: whole, fx: {center: 0.5, end: 1, 'flex-end': 1}[how(k, 0)] || 0, fy: {center: 0.5, end: 1, 'flex-end': 1}[how(k, 1)] || 0, of: b};
    return whole;
  }

  /* ---------------------------------------------------------------------------------------------- places in the end */

  settle(b, X, Y) {
    const {css} = b, size = this.size(b.s);
    if (b.n && css.position === 'relative') {
      const {w, h} = b.around || {};
      X += len(css.left, w, size) ?? -(len(css.right, w, size) || 0);
      Y += len(css.top, h, size) ?? -(len(css.bottom, h, size) || 0);
    }
    [b.X, b.Y] = [X, Y];
    const inner = {w: b.w - (b.ex || 0), h: b.h - (b.ey || 0)};
    for (const k of b.kids) if (!k.mark) {
      k.around = inner;
      this.settle(k, X + k.x, Y + k.y);
    }
    if (b.rows) for (const r of b.rows) {
      let x = X + r.x;
      for (const i of r.row) {
        i.x = x;
        if (i.atom) {
          i.atom.around = inner;
          this.settle(i.atom, x + (i.before || 0) + i.atom.mg[L], Y + r.base - i.up + i.atom.mg[T]);
        } else if (i.mark) i.mark.still = {x: x - X, y: r.y, w: 0, h: 0, fx: 0, fy: 0, of: b};
        x += i.width;
      }
    }
    if (b.out) for (const k of b.out) this.out(k, b);
  }
  /** An absolute box in the padding box of `b`. */
  out(k, b) {
    const {css} = k, W = b.w - b.bd[L] - b.bd[R], H = b.h - b.bd[T] - b.bd[B], X = b.X + b.bd[L], Y = b.Y + b.bd[T], size = this.size(k.s);
    this.edges(k, W);
    const l = len(css.left, W, size), r = len(css.right, W, size), t = len(css.top, H, size), o = len(css.bottom, H, size), [mt, mr, mb, ml] = k.mg, r0 = this.ratio(k);
    let h = this.height(k, H), w = this.width(k, W);
    if (k.kind === 'picture') [w, h] = this.picture(k, W, H);
    if (h === undefined && t !== undefined && o !== undefined && !(r0 && w !== undefined)) h = this.clampH(k, H - t - o - mt - mb, H);
    if (w === undefined && r0 && h !== undefined && (l === undefined || r === undefined)) w = this.clampW(k, h * r0, W);
    if (w === undefined) w = this.clampW(k, l !== undefined && r !== undefined ? W - l - r - ml - mr : this.fit(k, W - (l || 0) - (r || 0) - ml - mr), W);
    this.lay(k, w, h);
    const s = k.still || {x: 0, y: 0, w: 0, h: 0, fx: 0, fy: 0, of: b};
    const rest = (a, z, size, m0, m1, f0, f1, own) => {
      const left = size - (a || 0) - (z || 0) - own - m0 - m1;
      if (a !== undefined && z !== undefined && (f0 || f1)) return a + m0 + (f0 && f1 ? Math.max(0, left) / 2 : f0 ? left : 0);
      return a !== undefined ? a + m0 : size - z - own - m1;
    };
    const rtl = b.s.direction === 'rtl' && l !== undefined && r !== undefined && !k.free[L] && !k.free[R];
    const x = l === undefined && r === undefined ? s.of.X + s.x + ml + (s.w - k.w - ml - mr) * s.fx : X + rest(rtl ? undefined : l, r, W, ml, mr, k.free[L], k.free[R], k.w);
    const y = t === undefined && o === undefined ? s.of.Y + s.y + mt + (s.h - k.h - mt - mb) * s.fy : Y + rest(t, o, H, mt, mb, k.free[T], k.free[B], k.h);
    k.around = {w: W, h: H};
    this.settle(k, x, y);
  }

  /** Which boxes are drawn apart from the text around them, above or below it: `under` and `over` of each box that keeps an
   *  order of its own. Each knows the clips on its way (`cuts`). */
  order(top) {
    const visit = (b, home) => {
      const kids = b.rows ? b.rows.flatMap((r) => r.row.flatMap((i) => (i.atom ? [i.atom] : i.mark ? [i.mark] : []))) : (b.order ? [...b.order, ...b.kids.filter((k) => k.mark)] : b.kids).map((k) => k.mark || k);
      for (const k of kids) {
        const {css} = k, own = !!k.n && context(css, k.item);
        k.apartly = !!k.n && (own || (css.position && css.position !== 'static'));
        if (k.apartly) {
          const cuts = [];
          for (let q = absolute(css) ? k.hold : k.up; q && q !== home; q = q.n && absolute(q.css) ? q.hold : q.up) if (q.n && clips(q.css)) cuts.unshift(q);
          const z = css.zIndex === undefined || css.zIndex === 'auto' ? 0 : Number(css.zIndex) || 0;
          (z < 0 ? home.under : home.over).push({b: k, z, cuts});
        }
        if (own) {
          k.under = [];
          k.over = [];
          visit(k, k);
          for (const l of [k.under, k.over]) l.sort((p, q) => p.z - q.z);
        } else visit(k, home);
      }
    };
    top.under = [];
    top.over = [];
    visit(top, top);
    for (const l of [top.under, top.over]) l.sort((p, q) => p.z - q.z);
  }
}

/** Where n things begin, and the step between them, when `left` pixels are over. */
function spread(how, left, n, g) {
  how = how.replace(/^(safe|unsafe) /, '');
  if (how === 'center') return [left / 2, g];
  if (how === 'end' || how === 'flex-end') return [left, g];
  if (how === 'space-between') return [0, n > 1 && left > 0 ? g + left / (n - 1) : g];
  if (how === 'space-around') return left > 0 && n ? [left / n / 2, g + left / n] : [0, g];
  if (how === 'space-evenly') return left > 0 && n ? [left / (n + 1), g + left / (n + 1)] : [0, g];
  return [0, g];
}
