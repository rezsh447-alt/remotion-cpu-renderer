/** Runs React components without a DOM: function components, hooks, context, memo. The result is a plain tree of host
 *  elements {t, p, c}. Every frame is evaluated from scratch, so a frame never depends on the one drawn before it. */
import {createRequire} from 'node:module';
import path from 'node:path';
import {Cache} from './cache.mjs';

// the project's own React: a second copy would not know the hooks set here
const React = createRequire(path.join(process.cwd(), 'package.json'))('react');
const INTERNALS = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
const S = (n) => Symbol.for(n);
const FRAGMENT = S('react.fragment'), MEMO = S('react.memo'), FORWARD = S('react.forward_ref'), CONTEXT = S('react.context');
const PROVIDER = S('react.provider'), CONSUMER = S('react.consumer'), STRICT = S('react.strict_mode'), SUSPENSE = S('react.suspense');

let ids = 0, scope = null, cell = 0, where = '';
/** useMemo results, kept between frames by the component's place in the tree and compared by dependencies. */
const memos = new Cache(20000);
/** To be called now and then: what no frame asked for since the last time is dropped. */
export const forget = () => memos.turn();
/** A tool that listens to the picture is told of every element on the way in and out. */
let see = null;
export const watch = (f) => {
  see = f;
};
const value = (ctx) => {
  for (let s = scope; s; s = s.up) if (s.ctx === ctx) return s.value;
  return ctx._currentValue;
};
const memo = (make, deps) => {
  const key = `${where}:${cell++}`, old = memos.get(key);
  if (deps && old && old.deps.length === deps.length && old.deps.every((d, i) => Object.is(d, deps[i]))) return old.value;
  const v = make();
  if (deps) {
    memos.set(key, {deps, value: v});
  }
  return v;
};
const noop = () => {};
const HOOKS = {
  readContext: value, use: (v) => (v && v.$$typeof === CONTEXT ? value(v) : v), useContext: value,
  useState: (v) => [typeof v === 'function' ? v() : v, noop], useReducer: (r, a, init) => [init ? init(a) : a, noop],
  useMemo: memo, useCallback: (f) => f, useRef: (v) => ({current: v}), useId: () => `:r${(ids++).toString(36)}:`,
  useEffect: noop, useLayoutEffect: noop, useInsertionEffect: noop, useImperativeHandle: noop, useDebugValue: noop,
  useSyncExternalStore: (s, get) => get(), useTransition: () => [false, (f) => f()], useDeferredValue: (v) => v,
  useCacheRefresh: () => noop, useMemoCache: (n) => new Array(n).fill(S('react.memo_cache_sentinel')),
};

function walk(node, out, place) {
  if (node === null || node === undefined || typeof node === 'boolean') return;
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'bigint') return void out.push(String(node));
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) walk(node[i], out, node[i] && node[i].key != null ? `${place}/${node[i].key}` : `${place}/${i}`);
    return;
  }
  if (!node.$$typeof) {
    if (typeof node[Symbol.iterator] === 'function') return walk([...node], out, place);
    throw new Error(`Cannot draw an object with keys ${Object.keys(node)}`);
  }
  let type = node.type;
  const props = node.props;
  if (typeof type === 'string') {
    const el = {t: type, p: props, c: []};
    if (see) see(type, props, place, true);
    walk(props.children, el.c, place);
    if (see) see(type, props, place, false);
    if (props.dangerouslySetInnerHTML) throw new Error('dangerouslySetInnerHTML is not supported');
    return void out.push(el);
  }
  if (type === FRAGMENT || type === STRICT || type === SUSPENSE) return walk(props.children, out, place);
  let kind = type && type.$$typeof, call = null;
  while (kind === MEMO) {
    type = type.type;
    kind = type.$$typeof;
  }
  if (kind === CONTEXT || kind === PROVIDER) {
    const before = scope;
    scope = {ctx: kind === PROVIDER ? type._context : type, value: props.value, up: before};
    walk(props.children, out, place);
    scope = before;
    return;
  }
  if (kind === CONSUMER) return walk(props.children(value(type._context)), out, place);
  if (kind === FORWARD) call = () => type.render(props, props.ref ?? null);
  else if (typeof type === 'function') call = type.prototype && type.prototype.isReactComponent ? () => new type(props).render() : () => type(props);
  if (!call) throw new Error(`Cannot draw element type ${String(kind || type)}`);
  const [w, c] = [where, cell];
  where = `${place}<${type.name || (type.render && type.render.name) || ''}`;
  cell = 0;
  const below = where, name = type.name || '';
  if (see) see(name, props, below, true);
  const made = call();
  where = w;
  cell = c;
  walk(made, out, below);
  if (see) see(name, props, below, false);
}

export function evaluate(element) {
  const before = INTERNALS.H, out = [];
  INTERNALS.H = HOOKS;
  ids = 0;
  scope = null;
  try {
    walk(element, out, '');
  } finally {
    INTERNALS.H = before;
  }
  return out;
}

const camel = (k) => (k.startsWith('data-') || k.startsWith('aria-') ? k : k.replace(/[-:]([a-z])/g, (_, c) => c.toUpperCase()));
const ENT = {lt: '<', gt: '>', amp: '&', quot: '"', apos: "'"};
const text = (s) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m));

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
        if (k === 'style') p.style = Object.fromEntries(v.split(';').filter((q) => q.includes(':')).map((q) => [camel(q.slice(0, q.indexOf(':')).trim()), q.slice(q.indexOf(':') + 1).trim()]));
        else p[camel(k)] = v;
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
