/** The lines that `text-decoration` draws under, over and through letters: as thick and as far away as Chrome puts them. */
import {layout as shape} from './text.mjs';
import {len, split} from './values.mjs';

/** The lines that an element's letters have: those of the elements around it (`before`) and its own. `css`: what it says itself,
 *  in long names, `s`: its whole style. */
export function ruled(css, s, before) {
  const v = css.textDecorationLine;
  if (!v || v === 'none') return before;
  const c = css.textDecorationColor, own = !c || /^currentcolor$/i.test(c), a = split(s.WebkitTextStroke || ''), n = a.findIndex((q) => /^[\d.]/.test(q)), stroke = len(s.WebkitTextStrokeWidth ?? a[n], 0, 16) > 0 && (s.WebkitTextStrokeColor ?? a.find((_, i) => i !== n));
  const d = {under: /underline/.test(v), over: /overline/.test(v), through: /line-through/.test(v), style: css.textDecorationStyle || 'solid', thick: css.textDecorationThickness, color: own ? stroke || s.WebkitTextFillColor || s.color || '#000' : c, s: {...s, decor: undefined}};
  return d.under || d.over || d.through ? [...(before || []), d] : before;
}

const told = new WeakMap(), near = (v) => Math.sign(v) * Math.round(Math.abs(v));
/** What a font says itself of the line under letters of size 1: how far down it lies (`at`), how thick it is, and how far down the em square goes (`foot`). */
function says(f) {
  let v = told.get(f);
  if (!v) {
    const [post, os] = [['post', 12], ['OS/2', 72]].map(([name, size]) => {
      const t = f.own?.face.referenceTable(name);
      return t?.length >= size ? new DataView(t.buffer, t.byteOffset, t.byteLength) : null;
    });
    const a = os ? os.getInt16(68) : f.ascent, d = os ? -os.getInt16(70) : f.descent;
    v = {at: post && -post.getInt16(8) / f.own.upem, thick: post && post.getInt16(10) / f.own.upem, foot: a >= 0 && d >= 0 && a + d > 0 ? d / (a + d) : 0.2};
    told.set(f, v);
  }
  return v;
}
/** The gap that lets dashes end where the line ends, as Chrome chooses it. */
export const fitGap = (L, dash, gap, closed) => {
  const n = Math.floor((closed ? L : L + gap) / (dash + gap)), less = (L - n * dash) / (closed ? n : n - 1), more = (L - (n + 1) * dash) / (closed ? n + 1 : n);
  return !(more > 0) || Math.abs(less - gap) < Math.abs(more - gap) ? less : more;
};

/** One line of a decoration: `which` = under, over or through. `font`: how the element that asks for it shapes its letters (see
 *  core/text.mjs), `letters`: how those are shaped that it is drawn at; `x0`, `x1`: where they begin and end, `base`: the baseline
 *  that the line goes by, `start`: where the line begins of which this is a piece; `k`: dots per pixel, for a line lies on whole dots.
 *  Gives {solid: [[top, height] ...]} or {line: a path, s: how it is drawn}, the strip `from` .. `to` that it fills, and how far
 *  it stays away from letters that reach into that strip (`off`). */
export function ruler(d, which, font, letters, k, x0, x1, base, start) {
  const {size} = font, f = shape(' ', font).main, Z = size * k, own = says(f), top = Math.round(shape(' ', letters).main.ascent * letters.size * k), told = len(d.thick, size, size);
  const T = Math.max(1, d.thick === 'from-font' && own.thick > 0 ? own.thick * Z : told === undefined ? Z / 10 : Math.round(told * k));
  const move = len(d.s.textUnderlineOffset, size, size), place = d.s.textUnderlinePosition || '', px = (v) => v / k;
  const y = base * k + (which === 'over' ? -top - Math.floor(T) : which === 'through' ? (2 * Math.round(f.ascent * Z)) / 3 - top - T / 2
    : /\bunder\b/.test(place) ? Math.floor(own.foot * Z + (move || 0) * k) + 1 : /from-font/.test(place) && own.at ? near(own.at * Z + (move || 0) * k) : move === undefined ? Math.max(1, Math.ceil(T / 2)) : near(move * k));
  const second = which === 'over' ? -T - 1 : which === 'under' ? T + 1 : Math.floor(T + 1), out = (from, to, more) => ({...more, from: px(from), to: px(to), off: px(Math.min(T, 13))});
  if (d.style === 'wavy') {
    // a wave is as long as a whole number of dots, and all of them begin on whole dots
    const wave = 1 + 2 * Math.round(2 * T + 0.5), bend = 0.5 + Math.round(3 * T + 0.5), far = bend / Math.sqrt(12) + T / 2, up = Math.ceil(far - 0.5);
    const top = y + (which === 'through' ? 0 : second) - up, Y = Math.ceil(top - 0.5) + up + 0.5, first = Math.ceil(start * k - 0.5), line = [0, 0, px(Y)];
    let x = first + Math.floor((x0 * k - first) / wave) * wave;
    for (line[1] = px(x); x < x1 * k + 1; x += wave) line.push(2, px(x + wave / 2), px(Y + bend), px(x + wave / 2), px(Y - bend), px(x + wave), px(Y));
    return out(top, top + up + Math.ceil(0.5 + far), {line, s: {strokeWidth: px(T)}, cut: true});
  }
  if (/dotted|dashed/.test(d.style)) {
    const W = Math.round(T), dots = d.style === 'dotted', round = dots && W > 3, a = Math.trunc(x0 * k), b = Math.trunc(x1 * k), L = b - a, Y = Math.floor(y + Math.max(T / 2, 0.5)) + (W % 2 ? 0.5 : 0);
    const dash = dots ? W : W * (W >= 3 ? 2 : 3), gap = dots ? W : W * (W >= 3 ? 1 : 2), two = 2 * dash + gap;
    const list = round ? (L < 2 * W ? [0, 2 * W] : [0, fitGap(L, W, W, false) + W - 0.01]) : L <= 2 * dash ? null : L <= two ? [(dash * L) / two, (gap * L) / two] : [dash, dots ? gap : fitGap(L, dash, gap, false)];
    return out(Y - T / 2, Y + T / 2, {line: [0, px(a + (round ? W / 2 : 0)), px(Y), 1, px(b - (round ? W / 2 : 0)), px(Y)], s: {strokeWidth: px(T), strokeLinecap: round ? 'round' : 'butt', strokeDasharray: list ? list.map(px) : 'none'}});
  }
  const tops = d.style === 'double' ? [y, y + second] : [y];
  return out(Math.min(...tops), Math.max(...tops) + T, {solid: tops.map((t) => [px(Math.floor(t + 0.5)), px(Math.max(1, Math.floor(T)))])});
}

/** What the signs of a word take of the strip from `top` to `bottom` (measured from its baseline): [from, to] of each that reaches into it.
 *  A point that only steers a curve counts as well when it lies in the strip: so Chrome does. */
export function gaps(L, top, bottom) {
  const {ops, starts} = L, out = [];
  for (let g = 0; g < starts.length; g++) {
    let a = Infinity, b = -Infinity, x = 0, y = 0, x0 = 0, y0 = 0;
    const see = (v) => {
      if (v < a) a = v;
      if (v > b) b = v;
    };
    const inside = (px, py) => {
      if (py > top && py < bottom) see(px);
    };
    const line = (px, py) => {
      if (Math.max(y, py) >= top && Math.min(y, py) <= bottom) {
        for (const at of [top, bottom]) {
          const t = (at - y) / (py - y);
          if (t >= 0 && t < 1) see(x + t * (px - x));
        }
        inside(x, y);
        inside(px, py);
      }
      x = px;
      y = py;
    };
    for (let i = starts[g], end = starts[g + 1] ?? ops.length; i < end; ) {
      const op = ops[i++];
      if (op === 3) line(x0, y0);
      else if (op !== 2) {
        const px = ops[i++], py = ops[i++];
        if (op) line(px, py);
        else (x = x0 = px), (y = y0 = py);
      } else {
        const [p, q, r, s, u, v] = ops.slice(i, i + 6), fx = x, fy = y;
        i += 6;
        if (Math.max(fy, q, s, v) >= top && Math.min(fy, q, s, v) <= bottom) {
          // most fonts bend with one point: it is worked out again
          const cx = (3 * p - fx) / 2, cy = (3 * q - fy) / 2;
          if (Math.abs(cx - (3 * r - u) / 2) + Math.abs(cy - (3 * s - v) / 2) < 0.02) inside(cx, cy);
          else inside(p, q), inside(r, s);
          for (let n = 1; n < 16; n++) {
            const t = n / 16, w = 1 - t, e = w * w * w, f = 3 * w * w * t, h = 3 * w * t * t, j = t * t * t;
            line(e * fx + f * p + h * r + j * u, e * fy + f * q + h * s + j * v);
          }
          line(u, v);
        }
        x = u;
        y = v;
      }
    }
    if (a < b) out.push([a, b]);
  }
  return out;
}

/** What is left of x0 .. x1 without the holes: [from, to] of each piece. */
export function pieces(x0, x1, holes) {
  const out = [];
  let x = x0;
  for (const [a, b] of [...holes].sort((p, q) => p[0] - q[0])) {
    if (a > x) out.push([x, Math.min(a, x1)]);
    x = Math.max(x, b);
  }
  if (x < x1) out.push([x, x1]);
  return out.filter(([a, b]) => b > a);
}
