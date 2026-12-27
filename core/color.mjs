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
  c = read(s.trim().toLowerCase());
  cache.set(s, c);
  return c;
}

function read(s) {
  if (s[0] === '#') {
    const h = s.length < 6 ? [...s.slice(1)].map((q) => q + q).join('') : s.slice(1);
    const v = [0, 2, 4, 6].map((i) => (h.length > i ? parseInt(h.slice(i, i + 2), 16) / 255 : 1));
    return v.some(Number.isNaN) ? null : v;
  }
  const f = s.match(/^(rgb|hsl)a?\(([^)]*)\)/);
  if (f) {
    const v = f[2].split(/[\s,/]+/).filter(Boolean);
    const a = v.length > 3 ? clamp(v[3].endsWith('%') ? parseFloat(v[3]) / 100 : +v[3]) : 1;
    if (f[1] === 'rgb') return [...v.slice(0, 3).map((q) => clamp(q.endsWith('%') ? parseFloat(q) / 100 : q / 255)), a];
    const h = ((parseFloat(v[0]) % 360) + 360) % 360, S = parseFloat(v[1]) / 100, l = parseFloat(v[2]) / 100;
    const k = (n) => (n + h / 30) % 12, m = S * Math.min(l, 1 - l), g = (n) => l - m * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
    return [g(0), g(8), g(4), a];
  }
  const n = names[s];
  return n ? [n[0] / 255, n[1] / 255, n[2] / 255, 1] : null;
}
