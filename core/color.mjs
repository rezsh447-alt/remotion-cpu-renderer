import names from 'color-name';
import {Cache} from './cache.mjs';

const cache = new Cache(25000);
const clamp = (v) => Math.min(1, Math.max(0, v));

/** Any CSS colour as [r, g, b, a] in 0..1, or null for none/transparent/unknown. */
export function parseColor(s) {
  if (Array.isArray(s)) return s;
  if (typeof s !== 'string') return null;
  let c = cache.get(s);
  if (c !== undefined) return c;
  c = wide(s);
  if (c) c = c.map(clamp);
  cache.set(s, c);
  return c;
}
const wides = new Cache(5000);
/** The same, but a colour that a screen cannot show keeps its true values: mixing goes on with those. */
export function wide(s) {
  let c = wides.get(s);
  if (c === undefined) wides.set(s, (c = read(s.trim().toLowerCase())));
  return c;
}

/** Polar and even spaces: from and to linear light, after the reference code of CSS Color 4. */
const lin = (v) => (Math.abs(v) <= 0.04045 ? v / 12.92 : Math.sign(v) * ((Math.abs(v) + 0.055) / 1.055) ** 2.4), gam = (v) => (Math.abs(v) <= 0.0031308 ? 12.92 * v : Math.sign(v) * (1.055 * Math.abs(v) ** (1 / 2.4) - 0.055));
const toOklab = ([r, g, b]) => {
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B), m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B), s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
const fromOklab = ([L, a, b]) => {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map(gam);
};
const fromLab = ([L, a, b]) => {
  const y = (L + 16) / 116, x = y + a / 500, z = y - b / 200, f = (v) => (v ** 3 > 216 / 24389 ? v ** 3 : (116 * v - 16) / (24389 / 27));
  const [X, Y, Z] = [0.3457 / 0.3585 * f(x), L > 8 ? y ** 3 : L / (24389 / 27), ((1 - 0.3457 - 0.3585) / 0.3585) * f(z)];
  // white of D50 to that of D65, then to the screen's red, green and blue
  const [p, q, r] = [0.955473421488075 * X - 0.02309845494876471 * Y + 0.06325924320057072 * Z, -0.0283697093338637 * X + 1.0099953980813041 * Y + 0.021041441191917323 * Z, 0.012314014864481998 * X - 0.020507649298898964 * Y + 1.330365926242124 * Z];
  return [3.2409699419 * p - 1.5373831776 * q - 0.4986107603 * r, -0.9692436363 * p + 1.8759675015 * q + 0.0415550574 * r, 0.0556300797 * p - 0.2039769589 * q + 1.0569715142 * r].map(gam);
};
const polar = ([L, C, h]) => [L, C * Math.cos((h * Math.PI) / 180), C * Math.sin((h * Math.PI) / 180)], hue = ([L, a, b]) => [L, Math.hypot(a, b), Math.hypot(a, b) < 1e-4 ? NaN : ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360];
const toHsl = ([r, g, b]) => {
  const hi = Math.max(r, g, b), lo = Math.min(r, g, b), d = hi - lo, l = (hi + lo) / 2;
  return [l, d ? d / (1 - Math.abs(2 * l - 1)) : 0, d ? (60 * (hi === r ? (g - b) / d + 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4)) % 360 : NaN];
};
const fromHsl = ([l, s, h]) => {
  const k = (n) => (n + h / 30) % 12, m = s * Math.min(l, 1 - l), g = (n) => l - m * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [g(0), g(8), g(4)];
};
/** Mixes two colours [r, g, b, a] in a colour space: the result is a function of 0..1. */
export function mixer(space, a, b) {
  const [name, way] = space.split(/\s+/), turn = /lch|hsl|hwb/.test(name);
  const to = name === 'oklch' || name === 'lch' ? (c) => hue(toOklab(c)) : name === 'hsl' || name === 'hwb' ? toHsl : name === 'srgb' ? (c) => c.slice(0, 3) : name === 'srgb-linear' || /^xyz/.test(name) ? (c) => c.slice(0, 3).map(lin) : toOklab;
  const back = name === 'oklch' || name === 'lch' ? (c) => fromOklab(polar(c)) : name === 'hsl' || name === 'hwb' ? fromHsl : name === 'srgb' ? (c) => c : name === 'srgb-linear' || /^xyz/.test(name) ? (c) => c.map(gam) : fromOklab;
  let p = to(a), q = to(b);
  if (a[3] === 0) p = turn ? [q[0], q[1], q[2]] : p;
  if (b[3] === 0) q = turn ? [p[0], p[1], p[2]] : q;
  if (turn) {
    if (Number.isNaN(p[2])) p[2] = Number.isNaN(q[2]) ? 0 : q[2];
    if (Number.isNaN(q[2])) q[2] = p[2];
    const d = q[2] - p[2];
    if (way === 'longer' ? d > 0 && d < 180 : way === 'decreasing' ? d > 0 : way !== 'increasing' && d > 180) p[2] += 360;
    else if (way === 'longer' ? d > -180 && d <= 0 : way === 'increasing' ? d < 0 : way !== 'decreasing' && d < -180) q[2] += 360;
  }
  return (t, keep) => {
    const al = a[3] + (b[3] - a[3]) * t;
    // the colours count by how solid they are; a hue is an angle and does not
    const v = p.map((x, i) => (turn && i === 2 ? x + (q[i] - x) * t : al ? (x * a[3] * (1 - t) + q[i] * b[3] * t) / al : x));
    if (turn) v[2] = ((v[2] % 360) + 360) % 360;
    return [...(keep ? back(v) : back(v).map(clamp)), al];
  };
}
const inside = (s) => {
  const out = [];
  let depth = 0, cur = '';
  for (const c of s) {
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (c === ',' && !depth) out.push(cur.trim()), (cur = '');
    else cur += c;
  }
  return [...out, cur.trim()];
};

function read(s) {
  if (s[0] === '#') {
    const h = s.length < 6 ? [...s.slice(1)].map((q) => q + q).join('') : s.slice(1);
    const v = [0, 2, 4, 6].map((i) => (h.length > i ? parseInt(h.slice(i, i + 2), 16) / 255 : 1));
    return v.some(Number.isNaN) ? null : v;
  }
  const mix = s.match(/^color-mix\((.*)\)$/s);
  if (mix) {
    const [how, x, y] = inside(mix[1]), one = (q) => {
      const m = q.match(/^(?:([\d.]+)%\s+)?(.*?)(?:\s+([\d.]+)%)?$/s), p = m[1] ?? m[3];
      return [m[2] === 'transparent' ? [0, 0, 0, 0] : wide(m[2]), p === undefined ? undefined : p / 100];
    };
    const [a, p] = one(x), [b, q] = one(y);
    if (!a || !b) return null;
    const w1 = p ?? (q === undefined ? 0.5 : 1 - q), w2 = q ?? 1 - w1, all = w1 + w2, out = all ? mixer(how.replace(/^in\s+/, ''), a, b)(w2 / all, true) : [0, 0, 0, 0];
    if (all < 1) out[3] *= all;
    return out;
  }
  const f = s.match(/^(rgb|hsl|hwb|oklch|oklab|lab|lch|color)a?\(([^)]*)\)/);
  if (f) {
    const v = f[2].split(/[\s,/]+/).filter(Boolean), from = f[1] === 'color' ? 1 : 0, last = v[from + 3];
    if (/^from$/.test(v[0])) return null;
    const a = last === undefined ? 1 : last === 'none' ? 0 : clamp(last.endsWith('%') ? parseFloat(last) / 100 : +last);
    const n = (i, all = 1) => (v[i] === 'none' || v[i] === undefined ? 0 : v[i].endsWith('%') ? (parseFloat(v[i]) / 100) * all : parseFloat(v[i])), angle = (i) => ((((/turn$/.test(v[i]) ? 360 : /[^g]rad$/.test(v[i]) ? 180 / Math.PI : /grad$/.test(v[i]) ? 0.9 : 1) * n(i)) % 360) + 360) % 360;
    const fit = (c) => (c.some(Number.isNaN) ? null : [...c, a]);
    if (f[1] === 'rgb') return fit([0, 1, 2].map((i) => (v[i]?.endsWith('%') ? n(i) : n(i) / 255)));
    if (f[1] === 'hsl') return fit(fromHsl([parseFloat(v[2]) / 100, parseFloat(v[1]) / 100, angle(0)]));
    if (f[1] === 'hwb') {
      const w = parseFloat(v[1]) / 100, k = parseFloat(v[2]) / 100;
      return w + k >= 1 ? fit([w / (w + k), w / (w + k), w / (w + k)]) : fit(fromHsl([0.5, 1, angle(0)]).map((q) => q * (1 - w - k) + w));
    }
    if (f[1] === 'oklab') return fit(fromOklab([n(0), n(1, 0.4), n(2, 0.4)]));
    if (f[1] === 'oklch') return fit(fromOklab(polar([n(0), n(1, 0.4), angle(2)])));
    if (f[1] === 'lab') return fit(fromLab([n(0, 100), n(1, 125), n(2, 125)]));
    if (f[1] === 'lch') return fit(fromLab(polar([n(0, 100), n(1, 150), angle(2)])));
    const c = [n(1), n(2), n(3)];
    return v[0] === 'srgb' ? fit(c) : v[0] === 'srgb-linear' ? fit(c.map(gam)) : v[0] === 'display-p3' ? fit((([r, g, b]) => [1.2249401763 * r - 0.2249401763 * g, -0.0420569547 * r + 1.0420569547 * g, -0.0196375546 * r - 0.0786360456 * g + 1.0982736001 * b])(c.map(lin)).map(gam)) : null;
  }
  const n = names[s];
  return n ? [n[0] / 255, n[1] / 255, n[2] / 255, 1] : null;
}
