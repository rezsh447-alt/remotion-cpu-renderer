/** Runs React components without a DOM: function and class components, hooks, context, effects. The result is a plain tree of host elements
 *  {t, p, c}. A component keeps its state by its place in the tree for as long as it is there, as in React. */
import './mode.mjs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {asked, element, handmade, named} from './dom.mjs';
import {parseHtml} from './markup.mjs';
import {Waiting} from './remote.mjs';

export {asked};
// the project's own React: a second copy would not know the hooks set here
const React = createRequire(path.join(process.cwd(), 'package.json'))('react');
const NEW = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE, OLD = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?.ReactCurrentDispatcher;
const S = (n) => Symbol.for(n);
const MEMO = S('react.memo'), FORWARD = S('react.forward_ref'), CONTEXT = S('react.context'), PROVIDER = S('react.provider'), CONSUMER = S('react.consumer'), LAZY = S('react.lazy'), HIDES = S('react.activity');
const PORTAL = S('react.portal');
/** What is drawn at another place of the page. */
export const createPortal = (children, containerInfo, key) => ({$$typeof: PORTAL, key: key === null || key === undefined ? null : String(key), children, containerInfo, implementation: null});
/** Elements that only hold others. */
const PLAIN = new Set(['react.fragment', 'react.strict_mode', 'react.suspense', 'react.suspense_list', 'react.profiler', 'react.view_transition'].map(S));

let turn = 0, ids = 0, scope = null, dirty = false, wake = null;
/** The component that is being called: where it stands, what it is, its state and how many hooks it has called. */
let where = '', kind = null, me = null, cell = 0;
/** The components that keep something, and the elements that a ref holds, by their place. */
const live = new Map(), hosts = new Map();
let due = [], pending = [], portals = [];
const need = (what) => void asked.add(`${what} in <${where.match(/<([^<>]*)>?$/)?.[1] || '?'}>`);

/** States that are no longer what they were when their component was called. */
const moved = new Set();
/** Something has changed: the tree has to be evaluated again. */
const touch = () => {
  dirty = true;
  if (wake) wake();
};
/** True when something has changed since the last tree was made. */
export const stale = () => dirty || moved.size > 0;
/** Resolves when something changes. */
export const changed = () => (stale() ? Promise.resolve() : new Promise((r) => (wake = r)));
const own = () => {
  if (!me) {
    me = live.get(where);
    if (me && me.type !== kind) {
      leave(me);
      me = undefined;
    }
    if (!me) live.set(where, (me = {type: kind, cells: [], gone: false}));
    me.seen = turn;
    me.due = null;
  }
  return me;
};
/** The hook that is being called keeps what `make` gave at the first time. */
const here = (make) => {
  const i = own(), n = cell++;
  return (i.cells[n] ??= make(i));
};
const same = (a, b) => !!a && !!b && a.length === b.length && a.every((d, i) => Object.is(d, b[i]));
const state = (how, first) => {
  const c = here((i) => {
    const q = {value: first(), how};
    q.set = (a) => {
      const v = q.how(q.value, a);
      if (i.gone || Object.is(v, q.value)) return;
      q.value = v;
      // back to what the tree was made with: nothing to do
      if (Object.is(v, q.seen)) moved.delete(q);
      else {
        moved.add(q);
        if (wake) wake();
      }
    };
    return q;
  });
  c.how = how;
  c.seen = c.value;
  moved.delete(c);
  return [c.value, c.set];
};
/** `when`: 0 before everything else, 1 when the refs are set, 2 at the end. */
const effect = (when) => (create, deps) => {
  const c = here(() => ({}));
  if (!same(c.deps, deps)) (me.due ||= []).push({c, when, create, deps, i: me});
};
const layoutEffect = effect(1), lateEffect = effect(2);
const memo = (make, deps) => {
  const c = here(() => ({}));
  if (!('value' in c) || !same(c.deps, deps)) [c.value, c.deps] = [make(), deps];
  return c.value;
};
const value = (ctx) => {
  for (let s = scope; s; s = s.up) if (s.ctx === ctx) return s.value;
  return ctx._currentValue;
};
/** The contexts round the component that is being called, from the inside out: [[context, value], ...]. */
export const contexts = () => {
  const out = new Map();
  for (let s = scope; s; s = s.up) if (!out.has(s.ctx)) out.set(s.ctx, s.value);
  return [...out];
};
/** What a promise gave. Until then the component is left out and called again. */
const known = new WeakMap();
function gave(p) {
  let v = known.get(p);
  if (!v) known.set(p, (v = {})), p.then((x) => Object.assign(v, {done: true, x}), (e) => Object.assign(v, {done: true, e, bad: true}));
  if (!v.done) throw p;
  if (v.bad) throw v.e;
  return v.x;
}
/** What elements tell about their loading, in the order in which it happens. */
const TELLS = new Map([['img', ['onLoad', 'onError']], ['image', ['onLoad', 'onError']], ['video', ['onLoadStart', 'onDurationChange', 'onLoadedMetadata', 'onLoadedData', 'onCanPlay', 'onCanPlayThrough', 'onSeeked', 'onError']]]);
const noop = () => {}, settle = (v, a) => (typeof a === 'function' ? a(v) : a);
const HOOKS = {
  readContext: value, useContext: value, use: (v) => (v && v.$$typeof === CONTEXT ? value(v) : gave(v)),
  useState: (v) => state(settle, () => (typeof v === 'function' ? v() : v)), useReducer: (r, a, init) => state(r, () => (init ? init(a) : a)),
  useMemo: memo, useCallback: (f, deps) => memo(() => f, deps), useRef: (v) => here(() => ({ref: {current: v}})).ref, useId: () => here(() => ({id: `_r_${(ids++).toString(36)}_`})).id,
  useEffect: lateEffect, useLayoutEffect: layoutEffect, useInsertionEffect: effect(0), useDebugValue: noop,
  useImperativeHandle: (ref, create, deps) => layoutEffect(() => {
    if (typeof ref === 'function') {
      const end = ref(create());
      return typeof end === 'function' ? end : () => ref(null);
    }
    if (ref) ref.current = create();
    return ref ? () => (ref.current = null) : undefined;
  }, deps && [...deps, ref]),
  useSyncExternalStore: (listen, get) => {
    const c = here(() => ({})), v = get();
    Object.assign(c, {get, v});
    lateEffect(() => {
      const look = () => Object.is(c.get(), c.v) || touch();
      look();
      return listen(look);
    }, [listen]);
    return v;
  },
  useTransition: () => [false, (f) => void f()], useDeferredValue: (v) => v, useOptimistic: (v) => [v, noop], useActionState: (f, v) => [v, noop, false], useFormState: (f, v) => [v, noop, false], useHostTransitionStatus: () => ({pending: false, data: null, method: null, action: null}),
  useEffectEvent: (f) => {
    const c = here(() => {
      const q = {};
      q.call = (...a) => q.f(...a);
      return q;
    });
    c.f = f;
    return c.call;
  },
  useCacheRefresh: () => noop, useMemoCache: (n) => here(() => ({list: new Array(n).fill(S('react.memo_cache_sentinel'))})).list,
};

/* ------------------------------------------------------------------------------------------------- class components */

const owners = new WeakMap();
/** A state that a class component asks for. It is worked out at once, so that several in a row build on each other. */
function assign(self, part, then) {
  const i = owners.get(self);
  if (!i || i.gone) return;
  const v = typeof part === 'function' ? part.call(self, i.next ?? self.state, self.props) : part;
  if (v !== null && v !== undefined) i.next = {...(i.next ?? self.state), ...v};
  if (then) (i.then ||= []).push(then);
  touch();
}
const UPDATER = {isMounted: (s) => !!owners.get(s) && !owners.get(s).gone, enqueueSetState: assign, enqueueReplaceState: (s, v, f) => assign(s, v, f), enqueueForceUpdate: (s, f) => assign(s, {}, f)};
function classy(type, given) {
  const i = own(), context = type.contextType ? value(type.contextType) : undefined;
  let props = given;
  if (type.defaultProps) for (const k in type.defaultProps) if (given[k] === undefined) props = {...props, [k]: type.defaultProps[k]};
  let {self} = i;
  // it is there once its frame has been finished: before that, what it waits for may have it drawn again
  const first = !i.last, fresh = !self, before = i.last;
  if (fresh) {
    self = i.self = new type(props, context);
    owners.set(self, i);
    Object.assign(self, {props, context: context ?? {}, refs: self.refs ?? {}, updater: UPDATER});
    self.state ??= null;
  }
  Object.assign(self, {props, context: context ?? {}});
  if (i.next) [self.state, i.next] = [i.next, null];
  if (type.getDerivedStateFromProps) self.state = {...self.state, ...type.getDerivedStateFromProps(props, self.state)};
  else if (fresh) (self.UNSAFE_componentWillMount ?? self.componentWillMount)?.call(self);
  if (i.next) [self.state, i.next] = [i.next, null];
  const {state} = self, made = self.render(), moved = first || before[0] !== props || before[1] !== state, snap = first || !moved ? undefined : self.getSnapshotBeforeUpdate?.(...before);
  if (fresh && self.componentWillUnmount) i.end = () => self.componentWillUnmount();
  (i.due ||= []).push({c: {}, when: 1, i, create: () => {
    const {then} = i;
    i.then = null;
    i.last = [props, state];
    if (first) self.componentDidMount?.();
    else if (moved) self.componentDidUpdate?.(...before, snap);
    for (const f of then || []) f.call(self);
  }});
  return made;
}

/* --------------------------------------------------------------------------------------------------------- the tree */

function walk(node, out, place) {
  if (node === null || node === undefined || typeof node === 'boolean') return;
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'bigint') return void out.push(String(node));
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) walk(node[i], out, node[i] && node[i].key != null ? `${place}/${node[i].key}` : `${place}/${i}`);
    return;
  }
  if (!node.$$typeof) {
    if (typeof node[Symbol.iterator] === 'function') return walk([...node], out, place);
    if (typeof node.then === 'function') return wait(() => walk(gave(node), out, place));
    throw new Error(`Cannot draw an object with keys ${Object.keys(node)}`);
  }
  let type = node.type;
  const props = node.props;
  if (typeof type === 'string') {
    const el = {t: type, p: props, c: [], at: place}, ref = props.ref ?? node.ref, told = TELLS.get(type)?.some((k) => props[k]);
    if (props.dangerouslySetInnerHTML) el.c = parseHtml(String(props.dangerouslySetInnerHTML.__html ?? ''));
    else walk(props.children, el.c, `${place}.`);
    if (named.size) named.get(`${place}<${type}`)?.own(el);
    if (ref || told) {
      const at = `${place}<${type}`;
      let h = hosts.get(at);
      if (!h) hosts.set(at, (h = {node: element(type), ref: null}));
      Object.assign(h, {seen: turn, next: ref ?? null, tells: told ? props : null});
      h.node.own(el);
    }
    return void out.push(el);
  }
  if (PLAIN.has(type)) return walk(props.children, out, place);
  if (type === HIDES) return props.mode === 'hidden' ? undefined : walk(props.children, out, place);
  if (node.$$typeof === PORTAL) {
    const list = [];
    walk(node.children, list, `${place}~`);
    return void portals.push([node.containerInfo, list]);
  }
  let what = type && type.$$typeof, call = null;
  while (what === MEMO || what === LAZY) {
    if (what === LAZY) {
      const {_init: init, _payload: load} = type;
      type = null;
      wait(() => (type = init(load)));
      if (!type) return;
    } else type = type.type;
    what = type.$$typeof;
  }
  if (what === PROVIDER || (what === CONTEXT && NEW)) {
    const before = scope;
    scope = {ctx: what === PROVIDER ? type._context : type, value: props.value, up: before};
    walk(props.children, out, place);
    scope = before;
    return;
  }
  if (what === CONSUMER || what === CONTEXT) return walk(props.children(value(type._context ?? type)), out, place);
  let guard = false;
  if (what === FORWARD) call = () => type.render(props, props.ref ?? node.ref ?? null);
  else if (typeof type === 'function' && type.prototype && type.prototype.isReactComponent) {
    guard = !!(type.getDerivedStateFromError || type.prototype.componentDidCatch);
    call = () => classy(type, props);
  } else if (typeof type === 'function') call = () => type(props);
  if (!call) throw new Error(type === undefined ? 'A component is undefined: it is not exported by what it is imported from' : `Cannot draw element type ${String(what || type)}`);
  const outer = [where, kind, me, cell], below = `${place}<${type.name || (type.render && type.render.name) || ''}>`;
  let made, mine = null;
  [where, kind, me, cell] = [below, type, null, 0];
  try {
    wait(() => (made = call()));
    mine = me;
    const ref = guard || what === FORWARD ? null : mine?.self && (props.ref ?? node.ref);
    if (ref) (mine.due ||= []).push({c: here(() => ({})), when: 1, i: mine, create: () => hold(ref, mine.self)});
  } finally {
    [where, kind, me, cell] = outer;
  }
  if (!guard) walk(made, out, below);
  else {
    const at = out.length, before = scope, list = due.length;
    try {
      walk(made, out, below);
    } catch (e) {
      // an error inside is shown the way this component wants it
      out.length = at;
      due.length = list;
      scope = before;
      if (mine.failed) throw e;
      mine.failed = true;
      if (type.getDerivedStateFromError) assign(mine.self, type.getDerivedStateFromError(e));
      mine.self.componentDidCatch?.(e, {componentStack: ''});
    }
  }
  if (mine?.due) due.push(...mine.due);
}
/** Runs something that may want what is still on its way; then the tree is evaluated again when it has come. */
function wait(f) {
  try {
    f();
  } catch (e) {
    if (e instanceof Waiting) pending.push(e.ready);
    else if (typeof e?.then === 'function') pending.push(e.then(noop, noop));
    else throw e;
  }
}
const hold = (ref, node) => {
  if (typeof ref !== 'function') {
    ref.current = node;
    return () => (ref.current = null);
  }
  const end = ref(node);
  return typeof end === 'function' ? end : () => void ref(null);
};

/** The tree of one frame as it is now. What it needs next is told by commit(). */
export function evaluate(element) {
  const box = NEW || OLD, k = NEW ? 'H' : 'current', before = box[k], out = [];
  box[k] = HOOKS;
  turn++;
  dirty = false;
  wake = null;
  scope = null;
  where = '';
  me = null;
  due = [];
  pending = [];
  portals = [];
  asked.clear();
  try {
    walk(element, out, '');
  } finally {
    box[k] = before;
  }
  for (const [to, list] of portals) {
    const h = [...hosts.values()].find((q) => q.node === to);
    if (h ? h.seen === turn : handmade(to) === 'body') (h ? h.node.el.c : out).push(...list);
    else asked.add('createPortal() into an element that was made by hand');
  }
  return out;
}
function leave(i) {
  i.gone = true;
  for (const c of i.cells) {
    moved.delete(c);
    if (c?.end) c.end();
  }
  if (i.end) i.end();
}
/** What React does when a tree has been made: components that are gone are told so, refs are set and effects run. Resolves to true when
 *  the tree has to be evaluated again: a state has changed, or something has come that it was waiting for. */
export async function commit() {
  if (pending.length) {
    // a state may change what is waited for: a 3D scene holds its canvas back for as long as something in it is loading
    await Promise.race([Promise.all(pending), changed()]);
    return true;
  }
  for (const [k, i] of live) if (i.seen !== turn) {
    live.delete(k);
    leave(i);
  }
  for (const [k, h] of hosts) if (h.seen !== turn) {
    hosts.delete(k);
    h.end?.();
    h.node.el = null;
  }
  const list = due;
  due = [];
  if (!list.length && !hosts.size) return stale();
  for (const when of [0, 1, 2]) {
    const now = list.filter((q) => q.when === when);
    for (const {c} of now) if (c.end) {
      const {end} = c;
      c.end = null;
      end();
    }
    if (when === 1) for (const h of hosts.values()) if (h.ref !== h.next) {
      h.end?.();
      h.ref = h.next;
      h.end = h.ref ? hold(h.ref, h.node) : null;
    }
    for (const {c, i, create, deps} of now) {
      if (i.gone) continue;
      c.deps = deps;
      const end = create();
      c.end = typeof end === 'function' ? end : null;
    }
  }
  // elements that say when they have loaded something
  await Promise.all([...hosts.values()].filter((h) => h.tells && h.src !== source(h.tells)).map(tell));
  // what is already known by now may still speak up
  if (list.length) await new Promise((r) => setImmediate(r));
  return stale();
}
const source = (p) => p.src ?? p.href ?? p.xlinkHref;
/** What React would call when the browser has loaded a picture or a video. */
async function tell(h) {
  const {tells: p, node} = h, call = (type) => {
    const f = p[`on${type}`];
    if (f) f({type: type.toLowerCase(), target: node, currentTarget: node, nativeEvent: {}, preventDefault: noop, stopPropagation: noop, persist: noop});
  };
  h.src = source(p);
  let e = null;
  try {
    await node.there();
  } catch (q) {
    e = q;
  }
  for (const k of e ? ['Error'] : TELLS.get(node.localName)) if (k !== 'onError') call(k.replace(/^on/, ''));
}
/** Another film begins: nothing is kept. */
export function forget() {
  for (const i of live.values()) try {
    leave(i);
  } catch { /* its film is over */ }
  live.clear();
  hosts.clear();
  moved.clear();
  due = [];
}
