/** Reads shaders (GLSL ES 3.00 and 1.00) and writes them as Rust that works on eight points at once. Every number of a vector gets a place of
 *  its own; where the eight points go different ways, both ways are gone and a mask tells whom they are for. The functions that the
 *  result is made of stand in native/shade.rs. */

export const wrong = (what, line) => Object.assign(new Error(`${line ? `line ${line}: ` : ''}${what}`), {glsl: true});

/* ---------------------------------------------------------------------------------------------------- directives and macros */

const WORD = /[A-Za-z_]\w*|0[xX][0-9a-fA-F]+[uU]?|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?(?:[uU]|[fF]|lf|LF)?|<<=|>>=|\+\+|--|<<|>>|<=|>=|==|!=|&&|\|\||\^\^|[-+*/%&|^]=|[^\s\w]/g;
const NAME = /^[A-Za-z_]/;
/** The words of a line, each with the line it stands in. */
const words = (text, line) => (text.match(WORD) || []).map((s) => ({s, line}));

/** Macros replaced. `busy`: names that are being replaced and stay as they are. */
function expand(list, macros, busy = new Set()) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const w = list[i], m = NAME.test(w.s) && !busy.has(w.s) ? macros.get(w.s) : undefined;
    if (!m) {
      out.push(w.s === '__LINE__' ? {s: String(w.line), line: w.line} : w);
      continue;
    }
    let body = m.body, args = null;
    if (m.args) {
      if (list[i + 1]?.s !== '(') {
        out.push(w);
        continue;
      }
      args = [[]];
      let deep = 0, j = i + 1;
      for (; j < list.length; j++) {
        const {s} = list[j];
        if (s === '(' && deep++ === 0) continue;
        if (s === ')' && --deep === 0) break;
        if (s === ',' && deep === 1) args.push([]);
        else args[args.length - 1].push(list[j]);
      }
      if (deep) throw wrong(`the macro ${w.s} has no closing bracket`, w.line);
      i = j;
      args = args.map((a) => expand(a, macros, busy));
      body = body.flatMap((q) => (m.args.includes(q.s) ? args[m.args.indexOf(q.s)] ?? [] : [q]));
    }
    const inner = new Set(busy).add(w.s), made = expand(body.map((q) => ({s: q.s, line: w.line})), macros, inner), last = made[made.length - 1];
    // a name that a macro leaves may take its brackets from what follows
    if (last && macros.get(last.s)?.args && !inner.has(last.s) && list[i + 1]?.s === '(') {
      made.pop();
      list = [...list.slice(0, i + 1), last, ...list.slice(i + 1)];
    }
    out.push(...made);
  }
  return out;
}
const RANK = {'||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6, '<': 7, '>': 7, '<=': 7, '>=': 7, '<<': 8, '>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10};
/** The number that stands behind #if. */
function condition(list, macros) {
  const ready = [];
  for (let i = 0; i < list.length; i++) {
    if (list[i].s !== 'defined') ready.push(list[i]);
    else {
      const b = list[i + 1]?.s === '(', n = list[i + (b ? 2 : 1)];
      ready.push({s: macros.has(n?.s) ? '1' : '0'});
      i += b ? 3 : 1;
    }
  }
  const t = expand(ready, macros).map((w) => w.s);
  let p = 0;
  const one = () => {
    const s = t[p++];
    if (s === '(') {
      const v = all(0);
      p++;
      return v;
    }
    if (s === '!') return one() ? 0 : 1;
    if (s === '-') return -one();
    if (s === '+') return one();
    if (s === '~') return ~one();
    return NAME.test(s ?? '') ? 0 : parseInt(s) || 0;
  };
  const DO = {'||': (a, b) => +!!(a || b), '&&': (a, b) => +!!(a && b), '|': (a, b) => a | b, '^': (a, b) => a ^ b, '&': (a, b) => a & b, '==': (a, b) => +(a === b), '!=': (a, b) => +(a !== b), '<': (a, b) => +(a < b), '>': (a, b) => +(a > b), '<=': (a, b) => +(a <= b), '>=': (a, b) => +(a >= b), '<<': (a, b) => a << b, '>>': (a, b) => a >> b, '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => Math.trunc(a / b), '%': (a, b) => a % b};
  const all = (low) => {
    let a = one();
    while (RANK[t[p]] > low) {
      const op = t[p++];
      a = DO[op](a, all(RANK[op]));
    }
    return a;
  };
  return all(0);
}
/** The words that are left when the directives have been followed: {version, list}. */
function preprocess(source) {
  const lines = source.replace(/\\\r?\n/g, '').replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, '').split('\n');
  const macros = new Map(Object.entries({GL_ES: '1', GL_FRAGMENT_PRECISION_HIGH: '1'}).map(([n, v]) => [n, {body: words(v)}])), out = [], open = [];
  let version = 100, run = [];
  const done = () => {
    if (run.length) for (const w of expand(run, macros)) out.push(w);
    run = [];
  };
  macros.set('__VERSION__', {body: words('100')});
  for (let n = 0; n < lines.length; n++) {
    const m = /^\s*#\s*(\w*)\s*(.*)$/.exec(lines[n]), on = open.every((o) => o.on);
    if (!m) {
      if (on && lines[n].trim()) for (const w of words(lines[n], n + 1)) run.push(w);
      continue;
    }
    const [, what, rest] = m;
    if (what === 'if' || what === 'ifdef' || what === 'ifndef') {
      done();
      const v = !on ? false : what === 'if' ? !!condition(words(rest), macros) : macros.has(rest.trim().split(/\s/)[0]) === (what === 'ifdef');
      open.push({on: v, was: v, outer: on});
    } else if (what === 'elif' || what === 'else') {
      done();
      const o = open[open.length - 1];
      if (!o) throw wrong(`#${what} without #if`, n + 1);
      o.on = o.outer && !o.was && (what === 'else' || !!condition(words(rest), macros));
      o.was ||= o.on;
    } else if (what === 'endif') {
      done();
      open.pop();
    } else if (!on) continue;
    else if (what === 'define') {
      done();
      const d = /^([A-Za-z_]\w*)(\(([^)]*)\))?\s*(.*)$/.exec(rest);
      if (!d) throw wrong('#define without a name', n + 1);
      macros.set(d[1], {args: d[2] ? d[3].split(',').map((a) => a.trim()).filter(Boolean) : null, body: words(d[4], n + 1)});
    } else if (what === 'undef') {
      done();
      macros.delete(rest.trim());
    } else if (what === 'version') {
      version = parseInt(rest);
      macros.set('__VERSION__', {body: words(String(version))});
    } else if (what === 'error') throw wrong(`#error ${rest}`, n + 1);
  }
  done();
  return {version, list: out};
}

/* ------------------------------------------------------------------------------------------------------------------------ types */

/** b: f, i, u, b(ool), s(ampler) or v(oid); n: how many numbers; matrices have c columns of r numbers. */
export const TYPES = new Map(), type = (name, b, n, more) => TYPES.set(name, {name, b, n, ...more}).get(name);
export const VOID = type('void', 'v', 0), FLOAT = type('float', 'f', 1), INT = type('int', 'i', 1), UINT = type('uint', 'u', 1), BOOL = type('bool', 'b', 1);
for (const n of [2, 3, 4]) {
  for (const [p, b] of [['', 'f'], ['i', 'i'], ['u', 'u'], ['b', 'b']]) type(`${p}vec${n}`, b, n);
  for (const r of [2, 3, 4]) type(n === r ? `mat${n}` : `mat${n}x${r}`, 'f', n * r, {c: n, r});
  TYPES.set(`mat${n}x${n}`, TYPES.get(`mat${n}`));
}
for (const [p, k] of [['', 'f'], ['i', 'i'], ['u', 'u']]) for (const [d, n] of [['2D', 2], ['3D', 3], ['Cube', 3], ['2DArray', 3]]) {
  type(`${p}sampler${d}`, 's', 0, {dim: d, at: n, k, cmp: false});
  if (!p && d !== '3D') type(`sampler${d}Shadow`, 's', 0, {dim: d, at: n, k, cmp: true});
}
export const ONE = {f: FLOAT, i: INT, u: UINT, b: BOOL}, VEC = {f: 'vec', i: 'ivec', u: 'uvec', b: 'bvec'}, vec = (b, n) => (n === 1 ? ONE[b] : TYPES.get(VEC[b] + n));
export const array = (of, len) => ({name: `${of.name}[${len}]`, of, len, n: of.n * len, b: of.b === 's' ? 's' : 'a'});
const LETTERS = ['xyzw', 'rgba', 'stpq'];

/* ----------------------------------------------------------------------------------------------------------------------- reading */

const QUALIFIERS = new Set(['const', 'in', 'out', 'inout', 'uniform', 'varying', 'attribute', 'flat', 'smooth', 'centroid', 'invariant', 'highp', 'mediump', 'lowp', 'precise', 'noperspective', 'buffer', 'coherent', 'readonly', 'writeonly']);
const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=']), BINARY = {...RANK, '^^': 1.5};

class Reader {
  constructor(list) {
    Object.assign(this, {list, p: 0, structs: new Map(), consts: new Map()});
  }
  get s() {
    return this.list[this.p]?.s;
  }
  get line() {
    return (this.list[this.p] ?? this.list[this.list.length - 1])?.line;
  }
  next() {
    return this.list[this.p++]?.s;
  }
  is(s) {
    if (this.s !== s) return false;
    this.p++;
    return true;
  }
  want(s) {
    if (!this.is(s)) throw wrong(`'${s}' expected before '${this.s ?? 'the end'}'`, this.line);
  }
  type(name) {
    return this.structs.get(name) ?? TYPES.get(name);
  }
  /** Something constant, as a number: the length of a list. */
  number(e) {
    const v = this.fold(e);
    if (typeof v !== 'number') throw wrong('a length that is not constant', this.line);
    return Math.trunc(v);
  }
  fold(e) {
    switch (e.k) {
      case 'num': return e.v;
      case 'id': return this.consts.get(e.name);
      case 'un': {
        const a = this.fold(e.a);
        return a === undefined ? a : e.op === '-' ? -a : e.op === '+' ? a : undefined;
      }
      case 'call': return e.args.length === 1 && (e.name === 'int' || e.name === 'float' || e.name === 'uint') ? (e.name === 'float' ? this.fold(e.args[0]) : Math.trunc(this.fold(e.args[0]))) : undefined;
      case 'bin': {
        const a = this.fold(e.a), b = this.fold(e.b);
        if (a === undefined || b === undefined) return undefined;
        return {'+': a + b, '-': a - b, '*': a * b, '/': e.whole === false ? a / b : Math.trunc(a / b), '%': a % b, '<<': a << b, '>>': a >> b}[e.op];
      }
      default: return undefined;
    }
  }
  qualifiers() {
    const q = new Set();
    for (;;) {
      if (QUALIFIERS.has(this.s)) q.add(this.next());
      else if (this.s === 'layout') {
        this.p++;
        this.want('(');
        while (!this.is(')')) {
          const n = this.next();
          if (this.is('=')) q[n] = this.number(this.cond());
          else q[n] = true;
          this.is(',');
        }
      } else return q;
    }
  }
  lengths(t) {
    const all = [];
    while (this.is('[')) {
      all.push(this.s === ']' ? 0 : this.number(this.cond()));
      this.want(']');
    }
    return all.reverse().reduce((a, n) => array(a, n), t);
  }
  struct() {
    const name = this.s === '{' ? `struct${this.p}` : this.next(), fields = [];
    this.want('{');
    let at = 0;
    while (!this.is('}')) {
      this.qualifiers();
      const t = this.spec();
      do {
        const n = this.next(), ft = this.lengths(t);
        fields.push({name: n, t: ft, at});
        at += ft.n;
      } while (this.is(','));
      this.want(';');
    }
    const t = {name, b: 'r', n: at, fields};
    this.structs.set(name, t);
    return t;
  }
  /** A type with what may stand behind it. */
  spec() {
    if (this.is('struct')) return this.struct();
    const n = this.next(), t = this.type(n);
    if (!t) throw wrong(`'${n}' is not a type`, this.line);
    return this.lengths(t);
  }
  declared(t, q) {
    const vars = [];
    if (this.s === ';') return {k: 'decl', vars, q, line: this.line};
    do {
      const {line} = this, name = this.next();
      let vt = this.lengths(t), init = null;
      if (this.is('=')) init = this.assign();
      if (init && vt.len === 0) vt = array(vt.of, init.args.length);
      if (q.has('const') && init && vt.n === 1) {
        const v = this.fold(init);
        if (v !== undefined) this.consts.set(name, v);
        else this.consts.delete(name);
      } else if (this.consts.has(name)) this.consts.delete(name);
      vars.push({name, t: vt, init, line});
    } while (this.is(','));
    return {k: 'decl', vars, q, line: this.line};
  }

  program() {
    const globals = [], functions = [];
    while (this.p < this.list.length) {
      if (this.is(';')) continue;
      if (this.is('precision')) {
        while (!this.is(';')) this.p++;
        continue;
      }
      const {line} = this, q = this.qualifiers();
      if (q.has('uniform') && NAME.test(this.s) && this.list[this.p + 1]?.s === '{' && !this.type(this.s)) {
        const name = this.s, t = this.struct(), vt = this.s === ';' ? null : {name: this.next(), t: this.lengths(t)};
        this.want(';');
        globals.push({k: 'block', name, t, as: vt, line});
        continue;
      }
      // invariant gl_Position;
      if (q.size && !this.type(this.s) && this.s !== 'struct') {
        while (!this.is(';')) this.p++;
        continue;
      }
      if (q.size === 0 && this.s === undefined) break;
      if (this.is(';')) continue;
      const t = this.spec();
      if (this.list[this.p + 1]?.s === '(' && NAME.test(this.s ?? '')) {
        const f = {name: this.next(), t, params: [], line};
        this.want('(');
        if (this.s === 'void' && this.list[this.p + 1].s === ')') this.p++;
        while (!this.is(')')) {
          const pq = this.qualifiers(), pt = this.spec(), name = NAME.test(this.s) ? this.next() : `_${f.params.length}`;
          f.params.push({name, t: this.lengths(pt), way: pq.has('inout') ? 'inout' : pq.has('out') ? 'out' : 'in'});
          this.is(',');
        }
        if (this.is(';')) continue;
        const kept = new Map(this.consts);
        for (const p of f.params) this.consts.delete(p.name);
        f.body = this.block();
        this.consts = kept;
        functions.push(f);
        continue;
      }
      globals.push(this.declared(t, q));
      this.want(';');
    }
    return {globals, functions};
  }
  block() {
    const list = [], {line} = this;
    this.want('{');
    while (!this.is('}')) {
      if (this.p >= this.list.length) throw wrong('a block without an end', line);
      list.push(this.statement());
    }
    return {k: 'block', list, line};
  }
  statement() {
    const {line, s} = this;
    if (s === '{') return this.block();
    if (this.is(';')) return {k: 'block', list: [], line};
    if (this.is('if')) {
      this.want('(');
      const c = this.expression();
      this.want(')');
      const a = this.statement(), b = this.is('else') ? this.statement() : null;
      return {k: 'if', c, a, b, line};
    }
    if (this.is('for')) {
      this.want('(');
      const init = this.s === ';' ? (this.p++, null) : this.simple(), c = this.s === ';' ? null : this.expression();
      this.want(';');
      const step = this.s === ')' ? null : this.expression();
      this.want(')');
      return {k: 'for', init, c, step, body: this.statement(), line};
    }
    if (this.is('while')) {
      this.want('(');
      const c = this.expression();
      this.want(')');
      return {k: 'for', init: null, c, step: null, body: this.statement(), line};
    }
    if (this.is('do')) {
      const body = this.statement();
      this.want('while');
      this.want('(');
      const c = this.expression();
      this.want(')');
      this.want(';');
      return {k: 'for', init: null, c, step: null, body, last: true, line};
    }
    if (this.is('switch')) {
      this.want('(');
      const c = this.expression(), cases = [];
      this.want(')');
      this.want('{');
      while (!this.is('}')) {
        if (this.is('case')) {
          cases.push({on: this.expression(), list: []});
          this.want(':');
        } else if (this.is('default')) {
          cases.push({on: null, list: []});
          this.want(':');
        } else cases[cases.length - 1].list.push(this.statement());
      }
      return {k: 'switch', c, cases, line};
    }
    if (this.is('return')) {
      const e = this.s === ';' ? null : this.expression();
      this.want(';');
      return {k: 'return', e, line};
    }
    if (s === 'break' || s === 'continue' || s === 'discard') {
      this.p++;
      this.want(';');
      return {k: s, line};
    }
    return this.simple();
  }
  /** A declaration or an expression, with its semicolon. */
  simple() {
    const {line, s} = this, n = this.list[this.p + 1]?.s;
    let r;
    if (s === 'precision') {
      while (!this.is(';')) this.p++;
      return {k: 'block', list: [], line};
    }
    if (QUALIFIERS.has(s) || s === 'struct' || (this.type(s) && n !== '(' && !(n === '[' && this.constructs()))) {
      const q = this.qualifiers();
      r = this.declared(this.spec(), q);
    } else r = {k: 'expr', e: this.expression(), line};
    this.want(';');
    return r;
  }
  /** True for float[2](…) */
  constructs() {
    let i = this.p + 1;
    while (this.list[i]?.s === '[') {
      while (this.list[i] && this.list[i].s !== ']') i++;
      i++;
    }
    return this.list[i]?.s === '(';
  }

  expression() {
    let a = this.assign();
    while (this.is(',')) a = {k: ',', a, b: this.assign(), line: this.line};
    return a;
  }
  assign() {
    const {line} = this, a = this.cond();
    if (!ASSIGN.has(this.s)) return a;
    const op = this.next();
    return {k: 'as', op, a, b: this.assign(), line};
  }
  cond() {
    const {line} = this, c = this.binary(0);
    if (!this.is('?')) return c;
    const a = this.assign();
    this.want(':');
    return {k: '?', c, a, b: this.assign(), line};
  }
  binary(low) {
    let a = this.unary();
    while (BINARY[this.s] > low) {
      const {line} = this, op = this.next();
      a = {k: 'bin', op, a, b: this.binary(BINARY[op]), line};
    }
    return a;
  }
  unary() {
    const {s, line} = this;
    if (s === '-' || s === '+' || s === '!' || s === '~') {
      this.p++;
      const a = this.unary();
      return a.k === 'num' && s === '-' ? {...a, v: -a.v} : {k: 'un', op: s, a, line};
    }
    if (s === '++' || s === '--') {
      this.p++;
      return {k: 'inc', op: s[0], a: this.unary(), line};
    }
    let a = this.primary();
    for (;;) {
      if (this.is('.')) {
        const name = this.next();
        if (this.s === '(') {
          this.p++;
          this.want(')');
          a = {k: 'length', a, line};
        } else a = {k: '.', a, name, line};
      } else if (this.is('[')) {
        a = {k: '[', a, i: this.expression(), line};
        this.want(']');
      } else if (this.s === '++' || this.s === '--') a = {k: 'inc', op: this.next()[0], a, after: true, line};
      else return a;
    }
  }
  primary() {
    const {line} = this, s = this.next();
    if (s === '(') {
      const e = this.expression();
      this.want(')');
      return e;
    }
    if (s === undefined) throw wrong('the shader ends too early', line);
    if (/^[\d.]/.test(s) && s !== '.') {
      if (/^0[xX]/.test(s)) return {k: 'num', v: parseInt(s, 16) | 0, t: /[uU]$/.test(s) ? UINT : INT, line};
      if (/[uU]$/.test(s)) return {k: 'num', v: parseInt(s) | 0, t: UINT, line};
      if (/^\d+$/.test(s)) return {k: 'num', v: (/^0\d/.test(s) ? parseInt(s, 8) : parseInt(s)) | 0, t: INT, line};
      return {k: 'num', v: Math.fround(parseFloat(s)), t: FLOAT, line};
    }
    if (s === 'true' || s === 'false') return {k: 'num', v: s === 'true', t: BOOL, line};
    if (!NAME.test(s)) throw wrong(`'${s}' was not expected`, line);
    const t = this.type(s);
    if (t) this.p--;
    const made = t ? this.spec() : null;
    if (this.is('(')) {
      const args = [];
      if (this.s === 'void') this.p++;
      while (!this.is(')')) {
        args.push(this.assign());
        if (!this.is(',') && this.s !== ')') throw wrong(`'${this.s}' was not expected`, this.line);
      }
      return {k: 'call', name: s, t: made?.len === 0 ? array(made.of, args.length) : made, args, line};
    }
    return {k: 'id', name: s, line};
  }
}

/* ----------------------------------------------------------------------------------------------------------------------- writing */

// A number of a value: a name in the Rust code, {c} a constant, or {s} a whole number that is the same for all eight points.
export const real = (x) => (Number.isNaN(x) ? 'f32::NAN' : x === Infinity ? 'f32::INFINITY' : x === -Infinity ? 'f32::NEG_INFINITY' : `${Object.is(x, -0) ? '-0.0' : String(Math.fround(x))}f32`);
export const put = (x, b) => (typeof x === 'string' ? x : 's' in x ? `ki(${x.s})` : b === 'b' ? (x.c ? 'full()' : 'zero()') : b === 'f' ? `k(${real(x.c)})` : `ki(${x.c | 0})`);
export const known = (x) => typeof x === 'object' && 'c' in x;
export const C = (c) => ({c});
const OPS = {f: {'+': 'add', '-': 'sub', '*': 'mul', '/': 'div', '<': 'lt', '<=': 'le', '>': 'gt', '>=': 'ge', '==': 'eq', '!=': 'ne'}, i: {'+': 'iadd', '-': 'isub', '*': 'imul', '/': 'idiv', '%': 'imod', '<<': 'shl', '>>': 'shr', '&': 'and', '|': 'or', '^': 'xor', '<': 'ilt', '<=': 'ile', '>': 'igt', '>=': 'ige', '==': 'ieq', '!=': 'ine'}};
OPS.u = {...OPS.i, '/': 'udiv', '%': 'umod', '>>': 'ushr', '<': 'ult', '<=': 'ule', '>': 'ugt', '>=': 'uge'};
OPS.b = {'==': 'ieq', '!=': 'xor', '&&': 'and', '||': 'or', '^^': 'xor'};
export const COMPARE = new Set(['<', '<=', '>', '>=', '==', '!=']);
const fold = (op, b, x, y) => {
  if (b === 'f') x = Math.fround(x), y = Math.fround(y);
  switch (op) {
    case '+': return b === 'f' ? Math.fround(x + y) : (x + y) | 0;
    case '-': return b === 'f' ? Math.fround(x - y) : (x - y) | 0;
    case '*': return b === 'f' ? Math.fround(x * y) : Math.imul(x, y);
    case '/': return b === 'f' ? Math.fround(x / y) : y ? (b === 'u' ? ((x >>> 0) / (y >>> 0)) | 0 : (x / y) | 0) : 0;
    case '%': return y ? (b === 'u' ? ((x >>> 0) % (y >>> 0)) | 0 : x % y | 0) : 0;
    case '<<': return x << y;
    case '>>': return b === 'u' ? (x >>> y) | 0 : x >> y;
    case '&': return x & y;
    case '|': return x | y;
    case '^': return x ^ y;
    case '&&': return x && y;
    case '||': return x || y;
    case '^^': return x !== y;
    case '==': return x === y;
    case '!=': return x !== y;
    default: {
      if (b === 'u') x >>>= 0, y >>>= 0;
      return op === '<' ? x < y : op === '<=' ? x <= y : op === '>' ? x > y : x >= y;
    }
  }
};
const RET = 1, BRK = 2, CONT = 4;
/** Which ways out a statement may take. */
function jumps(s) {
  if (!s) return 0;
  if (s.jumps !== undefined) return s.jumps;
  const all = (list) => list.reduce((a, q) => a | jumps(q), 0);
  let r = 0;
  if (s.k === 'return') r = RET;
  else if (s.k === 'break') r = BRK;
  else if (s.k === 'continue') r = CONT;
  else if (s.k === 'block') r = all(s.list);
  else if (s.k === 'if') r = jumps(s.a) | jumps(s.b);
  else if (s.k === 'for') r = jumps(s.body) & RET;
  else if (s.k === 'switch') r = s.cases.reduce((a, c) => a | all(c.list), 0) & ~BRK;
  return (s.jumps = r);
}
/** Calls `f` with every node of a tree. */
export function visit(n, f) {
  if (!n || typeof n !== 'object') return;
  if (Array.isArray(n)) return void n.forEach((q) => visit(q, f));
  if (n.k) f(n);
  for (const key of ['a', 'b', 'c', 'e', 'i', 'args', 'list', 'init', 'step', 'body', 'vars', 'cases', 'on']) if (n[key] && typeof n[key] === 'object') visit(n[key], f);
}
const size = (n) => {
  let c = 0;
  visit(n, () => c++);
  return c;
};

export class Writer {
  constructor({globals, functions}, kind, version) {
    Object.assign(this, {kind, version, functions, out: [], id: 0, scope: null, used: new Map(), state: [], uniforms: [], samplers: [], blocks: [], words: 0, ins: [], inWords: 0, outs: [], colors: [], start: 'main', kills: false, depth: false, flags: {}});
    this.top = new Map();
    this.writes = new Set();
    visit(functions.map((f) => f.body), (n) => {
      if (n.k === 'as' || n.k === 'inc' || n.k === '&') this.writes.add(root(n.a));
    });
    for (const g of globals) this.global(g);
  }
  line(s) {
    this.out.push(s);
  }
  let(e) {
    const n = `t${this.id++}`;
    this.out.push(`let ${n}=${e};`);
    return n;
  }
  fail(what, n) {
    throw wrong(what, n?.line);
  }

  /* ------------------------------------------------------------------------------------------------------------ what stands outside */

  global(g) {
    if (g.k === 'block') {
      if (g.as) this.top.set(g.as.name, {kind: 'block', t: g.as.t, g});
      else for (const f of g.t.fields) this.top.set(f.name, {kind: 'block', t: f.t, g, at: f.at});
      return;
    }
    const {q} = g;
    for (const v of g.vars) {
      const kind = q.has('uniform') ? 'uniform' : q.has('attribute') || q.has('in') || (q.has('varying') && this.kind === 'fragment') ? 'in' : q.has('out') || q.has('varying') ? 'out' : q.has('const') ? 'const' : 'global';
      this.top.set(v.name, {kind, t: v.t, name: v.name, init: v.init, flat: q.has('flat'), location: q.location, line: v.line});
    }
  }
  /** Something from outside, when it is used for the first time. */
  outer(name, n) {
    let g = this.top.get(name);
    if (!g) {
      g = this.builtin(name);
      if (!g) this.fail(`'${name}' is not known`, n);
      this.top.set(name, g);
    }
    if (g.place) return g;
    const {t} = g, all = (k) => Array.from({length: t.n}, (_, i) => k + i);
    switch (g.kind) {
      case 'uniform': {
        if (t.b === 's') {
          const first = this.samplers.length, base = t.of ?? t;
          for (let i = 0; i < (t.len ?? 1); i++) this.samplers.push({name: t.of ? `${name}[${i}]` : name, dim: base.dim, k: base.k, cmp: base.cmp, type: base.name});
          this.uniforms.push({name: t.of ? `${name}[0]` : name, type: base.name, size: t.len ?? 1, sampler: first});
          g.place = {t, sampler: first};
          return g;
        }
        g.place = {t, root: {kind: 'u'}, at: all(this.words)};
        this.leaves(name, t, this.words, this.uniforms);
        this.words += t.n;
        return g;
      }
      case 'block': {
        const {g: b} = g;
        if (!b.at) {
          b.at = {word: this.words};
          const list = [];
          this.std140(b.t, 0, this.words, list, b.as ? `${b.name}.` : '');
          this.blocks.push({name: b.name, at: this.words, n: b.t.n, size: Math.ceil(b.t.size140 / 16) * 16, list});
          this.words += b.t.n;
        }
        g.place = {t, root: {kind: 'u'}, at: all(b.at.word + (g.at ?? 0))};
        return g;
      }
      case 'in': {
        g.place = {t, root: {kind: 'i'}, at: all(this.first + this.inWords)};
        this.ins.push({name, type: (t.of ?? t).name, n: t.n, len: t.len ?? 1, at: this.inWords, flat: g.flat || t.b === 'i' || t.b === 'u' || t.b === 'r', location: g.location, whole: t.b === 'i' || t.b === 'u'});
        this.inWords += t.n;
        return g;
      }
      case 'const': {
        // the same at every place
        const e = this.plain(() => this.ex(g.init));
        if (t.of && e.v.every(known)) {
          this.state.push({name: `K${++this.id}`, table: e.v.map((x) => x.c), b: base(t)});
          g.place = {t, root: {kind: 'k', name: this.state[this.state.length - 1].name, b: base(t)}, at: all(0)};
          return g;
        }
        if (e.v.every(known)) return (g.place = {t, value: e.v}), g;
        if (!t.of) return (g.place = {t, again: g.init}), g;
      }
      // falls through: a list that has to be worked out
      default: {
        const field = `g${this.state.length}`;
        this.state.push({name: field, n: t.n, init: g.init, t});
        g.place = {t, root: {kind: 'g', name: `g.${field}`, mask: 'top'}, at: all(0)};
        if (g.kind === 'out') this.outs.push({name, n: t.n, field, location: g.location, t});
        return g;
      }
    }
  }
  /** Something constant is written without leaving a trace in the function that asks for it, if it has none. */
  plain(f) {
    return f();
  }
  /** The parts of a uniform as WebGL names them. */
  leaves(name, t, at, out) {
    if (t.fields) for (const f of t.fields) this.leaves(`${name}.${f.name}`, f.t, at + f.at, out);
    else if (t.of && (t.of.fields || t.of.of)) for (let i = 0; i < t.len; i++) this.leaves(`${name}[${i}]`, t.of, at + i * t.of.n, out);
    else out.push({name: t.of ? `${name}[0]` : name, type: (t.of ?? t).name, size: t.len ?? 1, at, n: (t.of ?? t).n, b: (t.of ?? t).b});
  }
  /** Where the numbers of a block lie in its buffer: [word in the buffer, word here, how many]. */
  std140(t, off, at, out) {
    const up = (x, n) => Math.ceil(x / n) * n;
    if (t.fields) {
      let o = off;
      for (const f of t.fields) {
        o = up(o, this.align(f.t));
        this.std140(f.t, o, at + f.at, out);
        o += this.span(f.t);
      }
      t.size140 = up(o - off, 16);
    } else if (t.of) for (let i = 0; i < t.len; i++) this.std140(t.of, off + i * up(this.span(t.of), 16), at + i * t.of.n, out);
    else if (t.c) for (let i = 0; i < t.c; i++) out.push([off / 4 + 4 * i, at + i * t.r, t.r]);
    else out.push([off / 4, at, t.n]);
  }
  align(t) {
    return t.fields || t.of || t.c ? 16 : t.n === 1 ? 4 : t.n === 2 ? 8 : 16;
  }
  span(t) {
    const up = (x, n) => Math.ceil(x / n) * n;
    if (t.of) return t.len * up(this.span(t.of), 16);
    if (t.c) return t.c * 16;
    if (t.fields) return up(t.fields.reduce((o, f) => up(o, this.align(f.t)) + this.span(f.t), 0), 16);
    return t.n * 4;
  }
  builtin(name) {
    const read = (t, at) => ({kind: 'read', t, place: {t, root: {kind: 'i'}, at: Array.from({length: t.n}, (_, i) => at + i)}});
    if (this.kind === 'fragment') {
      if (name === 'gl_FragCoord') return read(TYPES.get('vec4'), 0);
      if (name === 'gl_FrontFacing') return (this.flags.front = true), read(BOOL, 4);
      if (name === 'gl_PointCoord') return read(TYPES.get('vec2'), 5);
      if (name === 'gl_FragDepth' || name === 'gl_FragDepthEXT') return (this.depth = true), this.top.get('gl_FragDepth') ?? {kind: 'out', t: FLOAT, location: 'depth'};
      if (name === 'gl_FragColor' && this.version === 100) return {kind: 'out', t: TYPES.get('vec4'), location: 0};
      if (name === 'gl_FragData' && this.version === 100) return {kind: 'out', t: array(TYPES.get('vec4'), 8), location: 0};
    } else {
      if (name === 'gl_Position') return {kind: 'out', t: TYPES.get('vec4'), location: 'position'};
      if (name === 'gl_PointSize') return {kind: 'out', t: FLOAT, location: 'size'};
      if (name === 'gl_VertexID') return (this.flags.ids = true), read(INT, 0);
      if (name === 'gl_InstanceID') return (this.flags.ids = true), read(INT, 1);
    }
    const max = {gl_MaxDrawBuffers: 8, gl_MaxVertexAttribs: 16, gl_MaxTextureImageUnits: 32, gl_MaxVertexTextureImageUnits: 32, gl_MaxCombinedTextureImageUnits: 64, gl_MaxVertexUniformVectors: 4096, gl_MaxFragmentUniformVectors: 4096, gl_MaxVaryingVectors: 31}[name];
    return max ? {kind: 'const', t: INT, place: {t: INT, value: [C(max)]}} : null;
  }

  /* ------------------------------------------------------------------------------------------------------------------ places */

  find(name) {
    for (let s = this.scope; s; s = s.up) if (s.names.has(name)) return s.names.get(name);
    return null;
  }
  /** Where something lies: {t, root, at: [the place of every number], dyn: a place that is worked out}, {t, value} or {t, sampler}. */
  place(n) {
    switch (n.k) {
      case 'id': {
        const v = this.find(n.name);
        if (v) return v;
        const g = this.outer(n.name, n);
        return g.place.again ? this.ex(g.place.again, g.t) && {t: g.t, value: this.ex(g.place.again).v} : g.place;
      }
      case '.': {
        const p = this.whole(this.place(n.a)), {t} = p;
        if (p.root?.kind === 'b') return this.inner(p, n);
        if (t.fields) {
          const f = t.fields.find((q) => q.name === n.name);
          if (!f) this.fail(`${t.name} has no '${n.name}'`, n);
          return this.part(p, f.t, f.at);
        }
        const set = LETTERS.find((l) => [...n.name].every((c) => l.includes(c))), pick = set && [...n.name].map((c) => set.indexOf(c));
        if (!pick || t.of || t.c || pick.some((i) => i >= t.n)) this.fail(`${t.name} has no '${n.name}'`, n);
        const vt = vec(t.b, pick.length);
        return p.value ? {t: vt, value: pick.map((i) => p.value[i])} : {...p, t: vt, at: pick.map((i) => p.at[i])};
      }
      case '[': {
        const p = this.whole(this.place(n.a)), {t} = p, i = this.ex(n.i).v[0];
        if (p.root?.kind === 'b') return this.inner(p, n, i);
        const of = t.of ?? (t.c ? vec('f', t.r) : ONE[t.b]), len = t.len ?? t.c ?? t.n;
        if (known(i)) {
          const at = Math.min(Math.max(i.c, 0), len - 1);
          return p.sampler !== undefined ? {t: of, sampler: p.sampler + at} : this.part(p, of, at * of.n);
        }
        if (p.sampler !== undefined) return {t: of, sampler: p.sampler, plus: typeof i === 'object' ? i.s : `arr(${i})[0].to_bits() as i32`};
        const step = this.let(`index(${put(i, 'i')},${len},${of.n})`);
        if (p.value) {
          const name = `t${this.id++}`;
          this.line(`let ${name}=[${p.value.map((x) => put(x, base(t))).join(',')}];`);
          return {t: of, root: {kind: 'm', name}, at: Array.from({length: of.n}, (_, q) => q), dyn: step};
        }
        return {...this.part(p, of, 0), dyn: p.dyn ? this.let(`iadd(${p.dyn},${step})`) : step};
      }
      default: return {t: null, value: null, ...this.valued(n)};
    }
  }
  /* what WGSL does in another way (see wgsl.mjs) */
  /** What a pointer points to. */
  whole(p) {
    return p;
  }
  /** Values that belong together, all of one kind. */
  meet(...list) {
    return list;
  }
  /** A value as the kind that is wanted. */
  fit(e) {
    return e;
  }
  valued(n) {
    const e = this.ex(n);
    return e.sampler !== undefined || e.ref || e.res ? e : {t: e.t, value: e.v, soft: e.soft};
  }
  part(p, t, at) {
    return p.value ? {t, value: p.value.slice(at, at + t.n)} : {...p, t, at: p.at.slice(at, at + t.n)};
  }
  load(p) {
    if (p.value) return {t: p.t, v: p.value, soft: p.soft};
    if (p.sampler !== undefined || p.ref || p.res) return p;
    if (p.root.kind === 'b') return this.recall(p);
    const {root: r, at, dyn} = p, b = base(p.t);
    const v = at.map((i) => {
      if (r.kind === 'v') {
        // one number of a vector that is chosen by its place
        if (dyn) return this.let(r.names.reduceRight((rest, q, j) => (rest ? `sel(ieq(${dyn},ki(${j - i})),${q},${rest})` : q), ''));
        return r.names[i];
      }
      if (dyn) {
        const [ptr, wide] = r.kind === 'u' ? ['e.u', false] : r.kind === 'i' ? ['e.i as *const f32', true] : r.kind === 'k' ? [`${r.name}.as_ptr() as *const f32`, false] : [`${r.name}.as_ptr() as *const f32`, true], x = this.let(`at(${ptr},${wide},${dyn},${i})`);
        return b === 'b' && r.kind === 'u' ? this.let(`ine(${x},zero())`) : x;
      }
      if (r.kind === 'u') return b === 'b' ? this.let(`ine(un(e,${i}),zero())`) : `un(e,${i})`;
      if (r.kind === 'i') return `inn(e,${i})`;
      if (r.kind === 'k') return `k(f32::from_bits(${r.name}[${i}]))`;
      return `${r.name}[${i}]`;
    });
    return {t: p.t, v: this.careful && r.kind !== 'u' && r.kind !== 'i' && r.kind !== 'k' ? v.map((x) => (/^t\d+$/.test(x) ? x : this.let(x))) : v};
  }
  /** Writes a value to where only some of the eight points may want it. */
  store(p, v, n) {
    if (p.root?.kind === 'b') return this.keep(p, v, n);
    if (!p.root || !['v', 'm', 'g'].includes(p.root.kind) || p.root.fixed) this.fail('this cannot be written to', n);
    const {root: r, at, dyn} = p, b = base(p.t), free = r.mask === this.m, w = v.map((x) => put(x, b));
    // a.xy = a.yx: read before it is written
    const ready = w.length > 1 && r.kind !== 'v' ? w.map((x) => (x.includes(r.name) ? this.let(x) : x)) : w.length > 1 ? w.map((x) => (r.names.includes(x) ? this.let(x) : x)) : w;
    at.forEach((i, j) => {
      if (r.kind === 'v') {
        if (!dyn) return void this.line(`${r.names[i]}=${free ? ready[j] : `sel(${this.m},${ready[j]},${r.names[i]})`};`);
        r.names.forEach((q, k) => this.line(`${q}=sel(and(${this.m},ieq(${dyn},ki(${k - i}))),${ready[j]},${q});`));
      } else if (dyn) this.line(`put(${r.name}.as_mut_ptr(),${dyn},${i},${this.m},${ready[j]});`);
      else this.line(`${r.name}[${i}]=${free ? ready[j] : `sel(${this.m},${ready[j]},${r.name}[${i}])`};`);
    });
  }

  /* -------------------------------------------------------------------------------------------------------------- expressions */

  op(op, b, x, y) {
    if (known(x) && known(y)) return C(fold(op, b, x.c, y.c));
    if (b === 'f') {
      if (op === '*' && (known(x) || known(y))) {
        const [c, o] = known(x) ? [x.c, y] : [y.c, x];
        if (c === 1) return o;
        if (c === 0) return C(0);
        if (c === -1) return this.let(`neg(${put(o, b)})`);
      }
      if (op === '+' && known(x) && x.c === 0) return y;
      if ((op === '+' || op === '-') && known(y) && y.c === 0) return x;
      if (op === '-' && known(x) && x.c === 0) return this.let(`neg(${put(y, b)})`);
      if (op === '/' && known(y)) {
        if (y.c === 1) return x;
        // a power of two has an exact inverse
        if (y.c !== 0 && Number.isInteger(Math.log2(Math.abs(y.c)))) return this.let(`mul(${put(x, b)},k(${real(1 / y.c)}))`);
      }
    } else if (typeof x === 'object' && typeof y === 'object' && '+-*'.includes(op)) return {s: `(${x.s ?? x.c}${op}${y.s ?? y.c})`};
    else if (b === 'b') {
      const c = known(x) ? x : known(y) ? y : null, o = c === x ? y : x;
      if (c && op === '&&') return c.c ? o : C(false);
      if (c && op === '||') return c.c ? C(true) : o;
    }
    const f = OPS[b]?.[op];
    if (!f) throw wrong(`'${op}' does not work here`);
    return this.let(`${f}(${put(x, b)},${put(y, b)})`);
  }
  /** a * b + c, or with `sign` -1: a * b - c, -2: c - a * b */
  fma(a, b, c, sign = 1) {
    if (!(known(a) && known(b)) && !(known(a) && [0, 1, -1].includes(a.c)) && !(known(b) && [0, 1, -1].includes(b.c)) && !(known(c) && c.c === 0)) return this.let(`${sign === 1 ? 'fma' : sign === -1 ? 'fms' : 'fnma'}(${put(a, 'f')},${put(b, 'f')},${put(c, 'f')})`);
    const p = this.op('*', 'f', a, b);
    return sign === 1 ? this.op('+', 'f', p, c) : sign === -1 ? this.op('-', 'f', p, c) : this.op('-', 'f', c, p);
  }
  dot(a, b) {
    return a.reduce((s, x, i) => (s === null ? this.op('*', 'f', x, b[i]) : this.fma(x, b[i], s)), null);
  }
  /** The same for every number; a single one goes with all. */
  each(t, f, ...list) {
    return {t, v: Array.from({length: t.n}, (_, i) => f(...list.map((e) => e.v[e.v.length === 1 ? 0 : i])))};
  }
  f1(name, e, how) {
    return this.each(e.t, (x) => (known(x) && how ? C(Math.fround(how(x.c))) : this.let(`${name}(${put(x, e.t.b)})`)), e);
  }
  binary(op, x, y, n) {
    const {t: a} = x, {t: b} = y;
    if (op === '*' && a.c && b.c) {
      const t = TYPES.get(b.c === a.r ? `mat${b.c}` : `mat${b.c}x${a.r}`);
      return {t, v: Array.from({length: b.c * a.r}, (_, i) => this.dot(Array.from({length: a.c}, (_, q) => x.v[q * a.r + (i % a.r)]), y.v.slice(Math.floor(i / a.r) * b.r, (Math.floor(i / a.r) + 1) * b.r)))};
    }
    if (op === '*' && a.c && b.n > 1) return {t: vec('f', a.r), v: Array.from({length: a.r}, (_, r) => this.dot(Array.from({length: a.c}, (_, q) => x.v[q * a.r + r]), y.v))};
    if (op === '*' && b.c && a.n > 1) return {t: vec('f', b.c), v: Array.from({length: b.c}, (_, q) => this.dot(x.v, y.v.slice(q * b.r, (q + 1) * b.r)))};
    if (op === '==' || op === '!=') {
      if (a.name !== b.name) this.fail(`${a.name} ${op} ${b.name}`, n);
      return {t: BOOL, v: [x.v.map((p, i) => this.op(op, bases(a)[i], p, y.v[i])).reduce((p, q) => this.op(op === '==' ? '&&' : '||', 'b', p, q))]};
    }
    if (a.b !== b.b && op !== '<<' && op !== '>>') this.fail(`${a.name} ${op} ${b.name}`, n);
    if (a.n > 1 && b.n > 1 && a.n !== b.n) this.fail(`${a.name} ${op} ${b.name}`, n);
    const t = a.n >= b.n ? a : b;
    return this.each(COMPARE.has(op) ? BOOL : t, (p, q) => this.op(op, a.b, p, q), x, y);
  }
  /** A value: {t, v: its numbers}. */
  ex(n) {
    switch (n.k) {
      case 'num': return {t: n.t, v: [C(n.v)]};
      case 'id': case '.': case '[': return this.load(this.place(n));
      case 'length': return {t: INT, v: [C(this.place(n.a).t.len)]};
      case ',': this.ex(n.a); return this.ex(n.b);
      case 'un': {
        const e = this.ex(n.a);
        if (n.op === '+') return e;
        if (n.op === '!') return this.each(e.t, (x) => (known(x) ? C(!x.c) : this.let(`not(${x})`)), e);
        if (n.op === '~') return this.each(e.t, (x) => (known(x) ? C(~x.c) : this.let(`not(${put(x, 'i')})`)), e);
        return this.each(e.t, (x) => (known(x) ? C(-x.c) : this.let(e.t.b === 'f' ? `neg(${x})` : `ineg(${put(x, 'i')})`)), e);
      }
      case 'bin': {
        if ((n.op === '&&' || n.op === '||') && acts(n.b, this)) return this.ex({k: '?', c: n.a, a: n.op === '&&' ? n.b : {k: 'num', v: true, t: BOOL}, b: n.op === '&&' ? {k: 'num', v: false, t: BOOL} : n.b, line: n.line});
        // a * b + c in one step
        if (n.op === '+' || n.op === '-') {
          const left = n.a.k === 'bin' && n.a.op === '*', right = n.b.k === 'bin' && n.b.op === '*';
          if (left || right) {
            const m = left ? n.a : n.b, p = left ? null : this.ex(n.a), a_ = this.ex(m.a), b_ = this.ex(m.b), [a, b, o] = this.meet(a_, b_, p ?? this.ex(n.b));
            if (a.t.b === 'f' && !(a.soft && b.soft && o.soft) && !a.t.of && !((a.t.c || b.t.c) && a.t.n > 1 && b.t.n > 1)) {
              const t = [a.t, b.t, o.t].reduce((p1, q) => (q.n > p1.n ? q : p1));
              if ([a, b, o].some((q) => q.t.n > 1 && q.t.n !== t.n)) this.fail(`${a.t.name} * ${b.t.name} ${n.op} ${o.t.name}`, n);
              return this.each(t, (x, y, z) => this.fma(x, y, z, n.op === '+' ? 1 : left ? -1 : -2), a, b, o);
            }
            const q = this.binary('*', a, b, m);
            return left ? this.binary(n.op, q, o, n) : this.binary(n.op, o, q, n);
          }
        }
        const a = this.ex(n.a);
        return this.binary(n.op, a, this.ex(n.b), n);
      }
      case '?': {
        const c = this.ex(n.c).v[0];
        if (known(c)) return this.ex(c.c ? n.a : n.b);
        if (acts(n.a, this) || acts(n.b, this)) {
          // only for those who want it
          const names = [], at = this.out.length;
          let t = null;
          const cond = typeof c === 'string' && /^t\d+$/.test(c) ? c : this.let(put(c, 'b'));
          for (const [e, m] of [[n.a, `and(${this.m},${cond})`], [n.b, `andn(${cond},${this.m})`]]) this.under(this.let(m), () => {
            const v = this.ex(e);
            t ??= v.t;
            v.v.forEach((x, i) => this.line(`${(names[i] ??= `v${this.id++}`)}=${e === n.a ? put(x, base(t)) : `sel(${this.m},${put(x, base(t))},${names[i]})`};`));
          });
          this.out.splice(at, 0, ...names.map((q) => `let mut ${q}=zero();`));
          return {t, v: names};
        }
        const a = this.ex(n.a), b = this.ex(n.b), d = put(c, 'b');
        if (a.t.name !== b.t.name) this.fail(`? ${a.t.name} : ${b.t.name}`, n);
        return this.each(a.t, (x, y) => (known(x) && known(y) && x.c === y.c ? x : this.let(`sel(${d},${put(x, base(a.t))},${put(y, base(a.t))})`)), a, b);
      }
      case 'as': {
        const p = this.whole(this.place(n.a));
        let v = this.ex(n.b);
        if (n.op !== '=') v = this.binary(n.op.slice(0, -1), this.load(p), v, n);
        v = this.fit(v, p.t, n);
        if (v.t.name !== p.t.name) this.fail(`${p.t.name} = ${v.t.name}`, n);
        this.store(p, v.v, n);
        return v;
      }
      case 'inc': {
        const p = this.whole(this.place(n.a)), before = this.load(p), v = this.binary(n.op, n.after ? {t: before.t, v: before.v.map((x) => (typeof x === 'string' && !/^t/.test(x) ? this.let(x) : x))} : before, {t: ONE[p.t.b], v: [C(1)]}, n);
        this.store(p, v.v, n);
        return n.after ? before : v;
      }
      case 'call': return n.t ? this.make(n.t, n.args.map((a) => this.ex(a)), n) : this.call(n);
      default: return this.fail(`'${n.k}' cannot be read`, n);
    }
  }
  turn(x, from, to) {
    if (from === to || (from !== 'f' && to !== 'f' && from !== 'b' && to !== 'b')) return x;
    if (known(x)) return C(to === 'b' ? !!x.c : to === 'f' ? (from === 'u' ? x.c >>> 0 : Math.fround(+x.c)) : from === 'b' ? +x.c : Math.trunc(x.c) | 0);
    const v = put(x, from);
    if (to === 'b') return this.let(from === 'f' ? `ne(${v},zero())` : `ine(${v},zero())`);
    if (from === 'b') return this.let(to === 'f' ? `and(${v},k(1f32))` : `and(${v},ki(1))`);
    return this.let(to === 'f' ? (from === 'u' ? `utof(${v})` : `itof(${v})`) : to === 'u' ? `ftou(${v})` : `ftoi(${v})`);
  }
  /** vec3(…), mat4(…), a struct or a list */
  make(t, args, n) {
    if (t.of || t.fields) return {t, v: args.flatMap((a) => a.v)};
    const list = args.flatMap((a) => a.v.map((x) => this.turn(x, a.t.b, t.b)));
    if (t.c) {
      if (args.length === 1 && args[0].t.c) {
        const {c, r} = args[0].t;
        return {t, v: Array.from({length: t.n}, (_, i) => (Math.floor(i / t.r) < c && i % t.r < r ? list[Math.floor(i / t.r) * r + (i % t.r)] : C(Math.floor(i / t.r) === i % t.r ? 1 : 0)))};
      }
      if (list.length === 1) return {t, v: Array.from({length: t.n}, (_, i) => (Math.floor(i / t.r) === i % t.r ? list[0] : C(0)))};
    } else if (list.length === 1) return {t, v: Array(t.n).fill(list[0])};
    if (list.length < t.n) this.fail(`${t.name} of ${list.length} numbers`, n);
    return {t, v: list.slice(0, t.n)};
  }

  call(n) {
    const list = this.functions.filter((f) => f.name === n.name);
    if (!list.length) {
      const f = BUILTIN[n.name];
      if (!f) this.fail(`'${n.name}()' is not known`, n);
      const args = n.args.map((a) => this.ex(a));
      try {
        return f.call(this, args, n);
      } catch (e) {
        if (e.glsl) throw e;
        return this.fail(`${n.name}(${args.map((a) => a.t.name).join(', ')}) is not known`, n);
      }
    }
    // the values that go in first, then the places that come out
    const args = n.args.map((a) => this.place(a)), f = list.find((q) => q.params.length === args.length && q.params.every((p, i) => p.t.name === args[i].t.name));
    if (!f) this.fail(`no '${n.name}()' for (${args.map((a) => a.t.name).join(', ')})`, n);
    const give = f.params.map((p, i) => {
      if (p.t.b === 's') return args[i].text ?? (args[i].t.of ? this.fail('a list of pictures as an argument', n) : `tx(e,${args[i].plus ? `(${args[i].sampler}+(${args[i].plus}))` : args[i].sampler})`);
      if (p.way === 'out') return null;
      const {root: r, at, dyn} = args[i];
      if (r && (r.kind === 'm' || r.kind === 'g') && !dyn && at[0] === 0 && p.t.of && r.kind === 'm') return `&${r.name}`;
      return `&[${this.load(args[i]).v.map((x, j) => put(x, bases(p.t)[j])).join(',')}]`;
    }).filter((x) => x !== null);
    const w = this.function(f), r = `t${this.id++}`;
    this.line(`let ${r}=${w.name}(e,g,${this.m}${give.map((x) => `,${x}`).join('')});`);
    let at = f.t.n;
    f.params.forEach((p, i) => {
      if (p.way === 'in') return;
      this.store(args[i], Array.from({length: p.t.n}, (_, j) => `${r}[${at + j}]`), n);
      at += p.t.n;
    });
    return {t: f.t, v: Array.from({length: f.t.n}, (_, j) => `${r}[${j}]`)};
  }

  /* --------------------------------------------------------------------------------------------------------------- statements */

  /** What `f` writes is only done when the mask has somebody. */
  under(m, f) {
    const {m: before, scope} = this;
    this.line(`if any(${m}){`);
    this.m = m;
    this.scope = {names: new Map(), up: scope};
    f();
    this.scope = scope;
    this.m = before;
    this.line('}');
  }
  declare(name, t, v, fixed) {
    const b = bases(t);
    let p;
    if (t.of) {
      const q = `v${this.id++}`;
      this.line(`let mut ${q}=[${v ? v.map((x, i) => put(x, b[i])).join(',') : `zero();${t.n}`}];`);
      p = {t, root: {kind: 'm', name: q, mask: this.m}, at: Array.from({length: t.n}, (_, i) => i)};
    } else if (fixed && v) {
      // it keeps its value: constants stay constants
      p = {t, value: v.map((x) => (typeof x === 'object' || /^t\d+(\[\d+\])?$/.test(x) ? x : this.let(x)))};
    } else {
      const names = Array.from({length: t.n}, (_, i) => {
        const q = `v${this.id++}`;
        this.line(`let mut ${q}=${v ? put(v[i], b[i]) : 'zero()'};`);
        return q;
      });
      p = {t, root: {kind: 'v', names, mask: this.m}, at: names.map((_, i) => i)};
    }
    this.scope.names.set(name, p);
  }
  /** The points that are still here after a statement that some may have left by. */
  still(j) {
    let m = this.m;
    if (j & BRK) m = `and(${m},${this.brk})`;
    if (j & CONT) m = `andn(${this.cont},${m})`;
    if (j & RET) m = `andn(rm,${m})`;
    return this.let(m);
  }
  list(all) {
    for (let i = 0; i < all.length; i++) {
      const j = jumps(all[i]);
      this.st(all[i]);
      if (!j || i === all.length - 1) continue;
      if (all[i].k === 'return' || all[i].k === 'break' || all[i].k === 'continue') return;
      const {m} = this, next = this.still(j);
      this.line(`if any(${next}){`);
      this.m = next;
      this.list(all.slice(i + 1));
      this.m = m;
      this.line('}');
      return;
    }
  }
  st(s) {
    this.careful = false;
    switch (s.k) {
      case 'block': {
        const {scope} = this;
        this.scope = {names: new Map(), up: scope};
        this.line('{');
        this.list(s.list);
        this.line('}');
        this.scope = scope;
        return;
      }
      case 'decl':
        for (const v of s.vars) {
          this.check(v.init);
          const e = v.init ? this.ex(v.init) : null;
          if (e && e.t.name !== v.t.name) this.fail(`${v.t.name} = ${e.t.name}`, v);
          this.declare(v.name, v.t, e?.v, !this.fn.writes.has(v.name));
        }
        return;
      case 'expr': this.check(s.e, true); this.ex(s.e); return;
      case 'if': {
        this.check(s.c);
        const c = this.ex(s.c).v[0];
        if (known(c)) {
          const b = c.c ? s.a : s.b;
          return b ? this.st(b.k === 'block' ? b : {k: 'block', list: [b]}) : undefined;
        }
        const a = this.let(`and(${this.m},${put(c, 'b')})`), b = s.b && this.let(`andn(${put(c, 'b')},${this.m})`);
        this.under(a, () => this.st(s.a));
        if (s.b) this.under(b, () => this.st(s.b));
        return;
      }
      case 'for': return this.loop(s);
      case 'switch': {
        const v = this.ex(s.c), on = `v${this.id++}`, x = this.let(put(v.v[0], v.t.b)), {m, brk} = this, hits = s.cases.map((c) => (c.on ? this.let(`ieq(${x},${put(this.ex(c.on).v[0], v.t.b)})`) : null));
        this.line(`let mut ${on}=zero();`);
        this.brk = on;
        s.cases.forEach((c, i) => {
          const here = hits[i] ?? `not(${hits.filter(Boolean).reduce((a, b) => `or(${a},${b})`, 'zero()')})`;
          this.line(`${on}=or(${on},and(${m},${here}));`);
          if (c.list.length) this.under(this.let(on), () => this.list(c.list));
        });
        this.brk = brk;
        return;
      }
      case 'return': {
        if (s.e) this.check(s.e);
        const {fn} = this, e = s.e && this.fit(this.ex(s.e), fn.f.t, s);
        if (e && e.t.name !== fn.f.t.name) this.fail(`${fn.f.t.name} ${fn.f.name}() returns ${e.t.name}`, s);
        if (fn.simple) fn.value = e?.v ?? [];
        else {
          e?.v.forEach((x, i) => this.line(`r${i}=sel(${this.m},${put(x, bases(e.t)[i])},r${i});`));
          this.line(`rm=or(rm,${this.m});`);
        }
        return;
      }
      case 'break': return this.line(`${this.brk}=andn(${this.m},${this.brk});`);
      case 'continue': return this.line(`${this.cont}=or(${this.cont},${this.m});`);
      case 'discard':
        this.kills = true;
        return this.line(`g.kill=or(g.kill,${this.m});`);
      default: this.fail(`'${s.k}' does not work here`, s);
    }
  }
  /** Values are taken aside when something in the expression changes what it reads. */
  check(e, whole) {
    this.careful = false;
    visit(e, (n) => {
      if (((n.k === 'as' || n.k === 'inc') && !(whole && n === e)) || (n.k === 'call' && !n.t && this.functions.some((f) => f.name === n.name))) this.careful = true;
    });
  }
  /** {name, list: the values of the counter} of a loop that is always gone in the same way. */
  counted(s) {
    const v = s.init?.k === 'decl' && s.init.vars.length === 1 ? s.init.vars[0] : null;
    if (!v?.init || (v.t !== INT && v.t !== UINT) || !s.c || !s.step || s.last) return null;
    let writes = false;
    visit(s.body, (n) => {
      if ((n.k === 'as' || n.k === 'inc') && root(n.a) === v.name) writes = true;
      if (n.k === 'call' && n.args.some((a) => root(a) === v.name && a.k === 'id') && this.functions.some((f) => f.name === n.name && f.params.some((p) => p.way !== 'in'))) writes = true;
    });
    const mine = (n) => n.k === 'id' && n.name === v.name, num = (n) => {
      if (n.k !== 'num' && size(n) > 12) return null;
      const at = this.out.length, e = acts(n, this) ? null : this.ex(n);
      this.out.length = at;
      return e && known(e.v[0]) ? e.v[0].c : null;
    };
    if (writes || s.c.k !== 'bin' || !mine(s.c.a) || !COMPARE.has(s.c.op)) return null;
    const from = num(v.init), to = num(s.c.b), by = s.step.k === 'inc' && mine(s.step.a) ? (s.step.op === '+' ? 1 : -1) : s.step.k === 'as' && mine(s.step.a) && (s.step.op === '+=' || s.step.op === '-=') ? num(s.step.b) * (s.step.op === '+=' ? 1 : -1) : null;
    if (from === null || to === null || !by) return null;
    const list = [];
    for (let i = from; fold(s.c.op, 'i', i, to); i += by) {
      list.push(i);
      if (list.length > 65536) return null;
    }
    return {name: v.name, t: v.t, from, by, list};
  }
  loop(s) {
    const {scope, m, brk, cont} = this, c = this.counted(s), j = jumps(s.body);
    this.scope = {names: new Map(), up: scope};
    this.line('{');
    const lm = `v${this.id++}`, cm = `v${this.id++}`;
    /** The body, for the points that are still in the loop. */
    const round = () => {
      const on = j ? this.let(lm) : m;
      if (j & CONT) this.line(`let mut ${cm}=zero();`);
      this.brk = lm;
      this.cont = cm;
      this.m = on;
      const before = this.scope;
      this.scope = {names: new Map(), up: before};
      this.line('{');
      this.list(s.body.k === 'block' ? s.body.list : [s.body]);
      this.line('}');
      this.scope = before;
      this.m = m;
      if (j & RET) this.line(`${lm}=andn(rm,${lm});`);
    };
    if (c) {
      if (j) this.line(`let mut ${lm}=${m};`);
      if (c.list.length <= 32 && c.list.length * size(s.body) <= 6000) {
        for (const i of c.list) {
          this.scope.names.set(c.name, {t: c.t, value: [C(i)]});
          if (j) this.line(`if any(${lm}){`);
          round();
          if (j) this.line('}');
        }
      } else {
        const i = `i${this.id++}`;
        this.line(`for ${i} in 0..${c.list.length}i32{`);
        if (j) this.line(`if !any(${lm}){break;}`);
        this.scope.names.set(c.name, {t: c.t, value: [{s: `(${c.from}+${i}*${c.by})`}]});
        round();
        this.line('}');
      }
    } else {
      if (s.init) this.st(s.init);
      const n = `i${this.id++}`, test = () => {
        if (!s.c) return;
        this.check(s.c);
        this.m = lm;
        const v = this.ex(s.c).v[0];
        this.m = m;
        this.line(`${lm}=and(${lm},${put(v, 'b')});if !any(${lm}){break;}`);
      };
      this.line(`let mut ${lm}=${m};let mut ${n}=0;loop{${n}+=1;if ${n}>1000000||!any(${lm}){break;}`);
      if (!s.last) test();
      const all = this.let(lm);
      // whatever leaves the loop leaves the mask, too
      const save = j;
      if (save) round();
      else {
        this.m = all;
        const before = this.scope;
        this.scope = {names: new Map(), up: before};
        this.line('{');
        this.list(s.body.k === 'block' ? s.body.list : [s.body]);
        this.line('}');
        this.scope = before;
        this.m = m;
      }
      if (s.after) {
        const {brk: before} = this;
        this.brk = lm;
        this.under(this.let(lm), () => this.st(s.after));
        this.brk = before;
      }
      if (s.step) {
        this.check(s.step, true);
        this.m = this.let(lm);
        this.ex(s.step);
        this.m = m;
      }
      if (s.last) test();
      this.line('}');
    }
    this.line('}');
    Object.assign(this, {scope, m, brk, cont});
  }

  /** The Rust function of a function: {name}. */
  function(f) {
    let w = this.used.get(f);
    if (w) return w;
    w = {f, name: `f${this.used.size}_${f.name.replace(/\W/g, '')}`, waits: this.waits?.(f) ? '.await' : '', text: '', writes: new Set()};
    this.used.set(f, w);
    visit(f.body, (n) => {
      if (n.k === 'as' || n.k === 'inc' || n.k === '&') w.writes.add(root(n.a));
      if (n.k === 'call' && !n.t) for (const q of this.functions) if (q.name === n.name) q.params.forEach((p, i) => p.way !== 'in' && n.args[i] && w.writes.add(root(n.args[i])));
    });
    const kept = {out: this.out, scope: this.scope, m: this.m, fn: this.fn, brk: this.brk, cont: this.cont, careful: this.careful};
    Object.assign(this, {out: [], scope: {names: new Map(), up: null}, m: 'm', fn: w, brk: null, cont: null, careful: false});
    let returns = 0;
    visit(f.body, (n) => (returns += n.k === 'return' ? 1 : 0));
    const {list} = f.body, last = list[list.length - 1];
    w.simple = returns === 0 || (returns === 1 && last.k === 'return');
    const params = [];
    f.params.forEach((p, i) => {
      if (this.given?.(f, p, i, params)) return;
      if (p.t.b === 's') {
        params.push(`a${i}:&Tex`);
        this.scope.names.set(p.name, {t: p.t, sampler: -1, text: `a${i}`});
        return;
      }
      if (p.way !== 'out') params.push(`a${i}:&[F;${p.t.n}]`);
      if (p.way === 'in' && !w.writes.has(p.name)) {
        this.scope.names.set(p.name, p.t.of ? {t: p.t, root: {kind: 'm', name: `a${i}`, fixed: true}, at: Array.from({length: p.t.n}, (_, j) => j)} : {t: p.t, value: Array.from({length: p.t.n}, (_, j) => `a${i}[${j}]`)});
        return;
      }
      this.declare(p.name, p.t, p.way === 'out' ? null : Array.from({length: p.t.n}, (_, j) => `a${i}[${j}]`), false);
    });
    const comes = f.params.filter((p) => (p.way === 'out' || p.way === 'inout') && p.t.b !== 's'), n = f.t.n + comes.reduce((a, p) => a + p.t.n, 0), places = comes.map((p) => this.whole(this.scope.names.get(p.name)));
    if (!w.simple) {
      this.line('let mut rm=zero();');
      for (let i = 0; i < f.t.n; i++) this.line(`let mut r${i}=zero();`);
    }
    this.scope = {names: new Map(), up: this.scope};
    this.list(list);
    this.careful = false;
    const back = [...(w.simple ? (w.value ?? []).map((x, i) => put(x, bases(f.t)[i])) : Array.from({length: f.t.n}, (_, i) => `r${i}`)), ...places.flatMap((p) => this.load(p).v)];
    w.text = `#[inline]\n${w.waits ? 'async ' : ''}unsafe fn ${w.name}(e:&Env,g:&mut G,m:F${params.map((p) => `,${p}`).join('')})->[F;${n}]{\n${this.out.join('\n')}\n[${back.join(',')}]\n}\n`;
    Object.assign(this, kept);
    return w;
  }

  /** What is called from outside. */
  frame(inside) {
    return `#[no_mangle]\npub unsafe extern "C" fn run(e:&Env,o:*mut F){\n${inside}\n}\n`;
  }
  /** The whole shader. */
  shader() {
    // what comes in: for a fragment its place, its side, the place in a point and who is here; for a vertex its number and that of its copy
    this.first = this.kind === 'fragment' ? 8 : 2;
    const main = this.functions.find((f) => f.name === this.start && !f.params.length);
    if (!main) throw wrong('there is no main()');
    const w = this.function(main);
    // the values that global variables begin with
    const kept = this.out;
    Object.assign(this, {out: [], m: 'top', scope: {names: new Map(), up: null}, fn: w});
    for (let i = 0; i < this.state.length; i++) {
      const s = this.state[i];
      if (s.init) this.ex(s.init).v.forEach((x, j) => this.line(`g.${s.name}[${j}]=${put(x, bases(s.t)[j])};`));
    }
    const begin = this.out;
    this.out = kept;
    const end = [], named = (l) => this.outs.find((o) => o.location === l);
    let outs = [];
    if (this.kind === 'fragment') {
      const list = this.outs.filter((o) => o.location !== 'depth');
      list.forEach((o, i) => (o.location ??= list.length === 1 ? 0 : i));
      const at = (n, v) => end.push(`*o.add(${n})=${v};`), depth = named('depth');
      at(0, this.kills ? 'andn(g.kill,m)' : 'm');
      if (depth) at(1, `g.${depth.field}[0]`);
      for (const o of list) for (let i = 0; i < (o.t.len ?? 1); i++) {
        const n = (o.t.of ?? o.t).n;
        for (let q = 0; q < 4; q++) at(2 + 4 * this.colors.length + q, q < n ? `g.${o.field}[${i * n + q}]` : q === 3 ? 'k(1f32)' : 'zero()');
        this.colors.push({location: o.location + i, b: (o.t.of ?? o.t).b});
      }
    } else if (this.kind === 'vertex') {
      const position = named('position'), dot = named('size');
      for (let i = 0; i < 4; i++) end.push(`*o.add(${i})=${position ? `g.${position.field}[${i}]` : 'zero()'};`);
      end.push(`*o.add(4)=${dot ? `g.${dot.field}[0]` : 'k(1f32)'};`);
      let at = 5;
      outs = this.outs.filter((o) => typeof o.location !== 'string').map((o) => {
        for (let i = 0; i < o.n; i++) end.push(`*o.add(${at + i})=g.${o.field}[${i}];`);
        at += o.n;
        return {name: o.name, n: o.n, at: at - o.n, type: (o.t.of ?? o.t).name};
      });
    }
    const word = new DataView(new ArrayBuffer(4)), bitsOf = (x, b) => {
      if (b === 'f') word.setFloat32(0, x);
      else word.setInt32(0, b === 'b' ? (x ? -1 : 0) : x);
      return word.getUint32(0);
    };
    const tables = this.state.filter((s) => s.table), fields = this.state.filter((s) => !s.table), text = `// made by core/glsl.mjs
#![allow(warnings)]
extern crate shade;
use shade::*;
${tables.map((s) => `static ${s.name}:[u32;${s.table.length}]=[${s.table.map((x) => bitsOf(x, s.b)).join(',')}];\n`).join('')}struct G{kill:F,${fields.map((s) => `${s.name}:[F;${s.n}]`).join(',')}}
${[...this.used.values()].map((q) => q.text).join('')}${this.frame(`let m=${this.kind === 'vertex' ? 'full()' : 'inn(e,7)'};let top=m;
let mut gl=G{kill:zero(),${fields.map((s) => `${s.name}:[zero();${s.n}]`).join(',')}};let g=&mut gl;
${begin.join('\n')}
${w.name}(e,g,m)${w.waits};
${end.join('\n')}`, w)}`;
    return {rust: text, words: this.words, uniforms: this.uniforms, samplers: this.samplers, blocks: this.blocks, ins: this.ins, inWords: this.inWords, outs, colors: this.colors, kills: this.kills, depth: this.depth, size: this.kind === 'vertex' && !!named('size'), flags: this.flags};
  }
}
export const root = (n) => {
  while (n && (n.k === '.' || n.k === '[' || n.k === '&' || n.k === 'at')) n = n.a;
  return n?.k === 'id' ? n.name : null;
};
/** What a type is made of, number by number. */
export const bases = (t) => (t.b3 ??= t.fields ? t.fields.flatMap((f) => bases(f.t)) : t.of ? Array.from({length: t.len}, () => bases(t.of)).flat() : Array(t.n).fill(t.b));
export const base = (t) => bases(t)[0] ?? 'f';
/** True when an expression does more than give a value, or costs much. */
const acts = (n, w) => {
  let r = false;
  visit(n, (q) => {
    if (q.k === 'as' || q.k === 'inc' || (q.k === 'call' && !q.t && (/^(tex|atomic)/.test(q.name) || w.functions.some((f) => f.name === q.name)))) r = true;
  });
  return r;
};

/* ------------------------------------------------------------------------------------------------------------- functions of GLSL */

const widest = (...l) => l.reduce((a, b) => (b.t.n > a.t.n ? b : a)).t;
const simple = (name, how) => function (a) {
  return this.f1(name, a[0], how);
};
const kinds = (f, i, u = i, how) => function (a) {
  const t = widest(...a), {b} = a[0].t;
  return this.each(t, (...x) => (how && x.every(known) ? C(b === 'f' ? Math.fround(how(...x.map((q) => q.c))) : how(...x.map((q) => q.c)) | 0) : this.let(`${b === 'f' ? f : b === 'u' ? u : i}(${x.map((q) => put(q, b)).join(',')})`)), ...a);
};
const compare = (op) => function ([a, b]) {
  return this.each(vec('b', a.t.n), (x, y) => this.op(op, a.t.b, x, y), a, b);
};
const bitcast = (to) => ([a]) => ({t: vec(to, a.t.n), v: a.v.map((x) => put(x, a.t.b))});
/** Looks into a picture. `how`: '' by the neighbours, l by a level, g by steps; `proj`: divided by the last number; `off`: some texels beside. */
const look = (how, proj, off) => function (a, n) {
  const [s, p] = a, {t} = s, r = `t${this.id++}`;
  let tx = s.text ?? `tx(e,${s.plus ? `(${s.sampler}+(${s.plus}))` : s.sampler})`;
  if (t?.b !== 's') this.fail(`${n.name}() without a picture`, n);
  let v = p.v.map((x) => put(x, 'f')), ref = null;
  if (proj) {
    const w = v[v.length - 1];
    v = v.slice(0, t.at + (t.cmp ? 1 : 0)).map((x) => this.let(`div(${x},${w})`));
  }
  if (t.cmp) ref = v[t.dim === '2D' ? 2 : 3];
  v = v.slice(0, t.at);
  const more = a.slice(2);
  if (off) {
    const o = more.splice(how === '' ? 0 : how === 'g' ? 2 : 1, 1)[0];
    if (!o.v.every(known)) this.fail(`${n.name}() by numbers that are not constant`, n);
    tx = `&further(${tx},[${[0, 1, 2].map((i) => o.v[i]?.c ?? 0).join(',')}])`;
  }
  const three = (l) => `[${[0, 1, 2].map((i) => l[i] ?? 'zero()').join(',')}]`, at = `&${three(v)}`;
  if (t.cmp) {
    this.line(`let ${r}=texc(${tx},${at},${ref},${how === 'l' ? put(more[0].v[0], 'f') : 'zero()'});`);
    return {t: FLOAT, v: [r]};
  }
  if (how === 'g') this.line(`let ${r}=texg(${tx},${at},&${three(more[0].v.map((x) => put(x, 'f')))},&${three(more[1].v.map((x) => put(x, 'f')))},zero());`);
  else if (how === 'l' || this.kind === 'vertex') this.line(`let ${r}=texl(${tx},${at},${more[0] ? put(more[0].v[0], 'f') : 'zero()'});`);
  else this.line(`let ${r}=tex(${tx},${at},${more[0] ? put(more[0].v[0], 'f') : 'zero()'});`);
  return {t: vec(t.k, 4), v: [0, 1, 2, 3].map((i) => `${r}[${i}]`)};
};
const fetch = (off) => function (a) {
  const [s, p, l] = a, tx = s.text ?? `tx(e,${s.plus ? `(${s.sampler}+(${s.plus}))` : s.sampler})`, o = off ? a[3].v : [], v = [0, 1, 2].map((i) => (p.v[i] === undefined ? 'zero()' : o[i] ? this.let(`iadd(${put(p.v[i], 'i')},${put(o[i], 'i')})`) : put(p.v[i], 'i'))), r = this.let(`texf(${tx},${v.join(',')},${l ? put(l.v[0], 'i') : 'zero()'})`);
  return {t: vec(s.t.k, 4), v: [0, 1, 2, 3].map((i) => `${r}[${i}]`)};
};
const minor = (m, n, c, r) => m.filter((_, i) => Math.floor(i / n) !== c && i % n !== r);
const det = (w, m, n) => {
  if (n === 1) return m[0];
  if (n === 2) return w.fma(m[0], m[3], w.op('*', 'f', m[2], m[1]), -1);
  let s = null;
  for (let c = 0; c < n; c++) {
    const d = w.op('*', 'f', m[c * n], det(w, minor(m, n, c, 0), n - 1));
    s = s === null ? d : w.op(c % 2 ? '-' : '+', 'f', s, d);
  }
  return s;
};
export const BUILTIN = {
  __proto__: null,
  radians([a]) {
    return this.each(a.t, (x) => this.op('*', 'f', x, C(Math.fround(Math.PI / 180))), a);
  },
  degrees([a]) {
    return this.each(a.t, (x) => this.op('*', 'f', x, C(Math.fround(180 / Math.PI))), a);
  },
  sin: simple('sin', Math.sin), cos: simple('cos', Math.cos), tan: simple('tan', Math.tan), asin: simple('asin', Math.asin), acos: simple('acos', Math.acos), sinh: simple('sinh'), cosh: simple('cosh'), tanh: simple('tanh'), asinh: simple('asinh'), acosh: simple('acosh'), atanh: simple('atanh'),
  atan: kinds('atan'), exp: simple('exp', Math.exp), log: simple('log', Math.log), exp2: simple('exp2', (x) => 2 ** x), log2: simple('log2', Math.log2), sqrt: simple('sqrt', Math.sqrt), inversesqrt: simple('rsqrt', (x) => 1 / Math.sqrt(x)),
  pow([a, b]) {
    return this.each(a.t, (x, y) => {
      if (known(x) && known(y)) return C(Math.fround(x.c ** y.c));
      if (known(y) && y.c === 2) return this.op('*', 'f', x, x);
      return this.let(`pow(${put(x, 'f')},${put(y, 'f')})`);
    }, a, b);
  },
  abs: kinds('abs', 'iabs', 'iabs', Math.abs), sign: kinds('sign', 'isign'), floor: simple('floor', Math.floor), trunc: simple('trunc', Math.trunc), round: simple('round'), roundEven: simple('round'), ceil: simple('ceil', Math.ceil), fract: simple('fract', (x) => x - Math.floor(x)),
  mod([a, b]) {
    return this.each(a.t, (x, y) => (known(x) && known(y) ? C(Math.fround(x.c - y.c * Math.floor(x.c / y.c))) : this.let(`fnma(${put(y, 'f')},floor(div(${put(x, 'f')},${put(y, 'f')})),${put(x, 'f')})`)), a, b);
  },
  min: kinds('min', 'imin', 'umin', Math.min), max: kinds('max', 'imax', 'umax', Math.max),
  clamp([a, lo, hi]) {
    const f = {f: ['min', 'max'], i: ['imin', 'imax'], u: ['umin', 'umax']}[a.t.b];
    return this.each(a.t, (x, l, h) => (known(x) && known(l) && known(h) ? C(Math.min(Math.max(x.c, l.c), h.c)) : this.let(`${f[0]}(${f[1]}(${put(x, a.t.b)},${put(l, a.t.b)}),${put(h, a.t.b)})`)), a, lo, hi);
  },
  mix([a, b, c]) {
    if (c.t.b === 'b') return this.each(a.t, (x, y, t) => this.let(`sel(${put(t, 'b')},${put(y, a.t.b)},${put(x, a.t.b)})`), a, b, c);
    return this.each(a.t, (x, y, t) => (known(t) && t.c === 0 ? x : known(t) && t.c === 1 ? y : this.fma(this.op('-', 'f', y, x), t, x)), a, b, c);
  },
  step([e, a]) {
    return this.each(a.t, (l, x) => (known(l) && known(x) ? C(x.c < l.c ? 0 : 1) : this.let(`andn(lt(${put(x, 'f')},${put(l, 'f')}),k(1f32))`)), e, a);
  },
  smoothstep([a, b, c]) {
    return this.each(c.t, (lo, hi, x) => {
      const t = this.let(`clamp(div(sub(${put(x, 'f')},${put(lo, 'f')}),sub(${put(hi, 'f')},${put(lo, 'f')})),zero(),k(1f32))`);
      return this.let(`mul(mul(${t},${t}),fnma(k(2f32),${t},k(3f32)))`);
    }, a, b, c);
  },
  isnan([a]) {
    return this.each(vec('b', a.t.n), (x) => this.let(`ne(${put(x, 'f')},${put(x, 'f')})`), a);
  },
  isinf([a]) {
    return this.each(vec('b', a.t.n), (x) => this.let(`eq(abs(${put(x, 'f')}),k(f32::INFINITY))`), a);
  },
  floatBitsToInt: bitcast('i'), floatBitsToUint: bitcast('u'), intBitsToFloat: bitcast('f'), uintBitsToFloat: bitcast('f'),
  packHalf2x16([a]) {
    return {t: UINT, v: [this.let(`or(unhalf(${put(a.v[0], 'f')}),shli::<16>(unhalf(${put(a.v[1], 'f')})))`)]};
  },
  unpackHalf2x16([a]) {
    return {t: vec('f', 2), v: [this.let(`half(${put(a.v[0], 'u')})`), this.let(`half(ushri::<16>(${put(a.v[0], 'u')}))`)]};
  },
  packUnorm2x16([a]) {
    const f = (x) => `ftoi(round(mul(clamp(${put(x, 'f')},zero(),k(1f32)),k(65535f32))))`;
    return {t: UINT, v: [this.let(`or(${f(a.v[0])},shli::<16>(${f(a.v[1])}))`)]};
  },
  unpackUnorm2x16([a]) {
    const x = put(a.v[0], 'u');
    return {t: vec('f', 2), v: [`and(${x},ki(65535))`, `ushri::<16>(${x})`].map((q) => this.let(`mul(itof(${q}),k(${real(1 / 65535)}))`))};
  },
  packSnorm2x16([a]) {
    const f = (x) => `and(ftoi(round(mul(clamp(${put(x, 'f')},k(-1f32),k(1f32)),k(32767f32)))),ki(65535))`;
    return {t: UINT, v: [this.let(`or(${f(a.v[0])},shli::<16>(${f(a.v[1])}))`)]};
  },
  unpackSnorm2x16([a]) {
    const x = put(a.v[0], 'u');
    return {t: vec('f', 2), v: [`shri::<16>(shli::<16>(${x}))`, `shri::<16>(${x})`].map((q) => this.let(`clamp(mul(itof(${q}),k(${real(1 / 32767)})),k(-1f32),k(1f32))`))};
  },
  length([a]) {
    return {t: FLOAT, v: [a.t.n === 1 ? this.f1('abs', a, Math.abs).v[0] : this.let(`sqrt(${put(this.dot(a.v, a.v), 'f')})`)]};
  },
  distance([a, b]) {
    return BUILTIN.length.call(this, [this.binary('-', a, b)]);
  },
  dot([a, b]) {
    if (a.t.n !== b.t.n) throw new Error();
    return {t: FLOAT, v: [this.dot(a.v, b.v)]};
  },
  cross([a, b]) {
    return {t: a.t, v: [[1, 2], [2, 0], [0, 1]].map(([p, q]) => this.fma(a.v[p], b.v[q], this.op('*', 'f', a.v[q], b.v[p]), -1))};
  },
  normalize([a]) {
    if (a.v.every(known)) {
      const l = Math.hypot(...a.v.map((x) => x.c));
      return {t: a.t, v: a.v.map((x) => C(Math.fround(x.c / l)))};
    }
    const l = this.let(`rsqrt(${put(this.dot(a.v, a.v), 'f')})`);
    return {t: a.t, v: a.v.map((x) => this.op('*', 'f', x, l))};
  },
  faceforward([n, i, r]) {
    const c = this.let(`lt(${put(this.dot(r.v, i.v), 'f')},zero())`);
    return this.each(n.t, (x) => this.let(`xor(${put(x, 'f')},andn(${c},k(-0.0f32)))`), n);
  },
  reflect([i, n]) {
    const d = this.op('*', 'f', this.dot(n.v, i.v), C(2));
    return this.each(i.t, (x, y) => this.fma(d, y, x, -2), i, n);
  },
  refract([i, n, r]) {
    const e = put(r.v[0], 'f'), d = put(this.dot(n.v, i.v), 'f'), q = this.let(`fnma(mul(${e},${e}),fnma(${d},${d},k(1f32)),k(1f32))`), s = this.let(`fma(${e},${d},sqrt(max(${q},zero())))`), in_ = this.let(`ge(${q},zero())`);
    return this.each(i.t, (x, y) => this.let(`and(${in_},fms(${e},${put(x, 'f')},mul(${s},${put(y, 'f')})))`), i, n);
  },
  matrixCompMult([a, b]) {
    return this.each(a.t, (x, y) => this.op('*', 'f', x, y), a, b);
  },
  outerProduct([a, b]) {
    return {t: TYPES.get(a.t.n === b.t.n ? `mat${a.t.n}` : `mat${b.t.n}x${a.t.n}`), v: b.v.flatMap((y) => a.v.map((x) => this.op('*', 'f', x, y)))};
  },
  transpose([a]) {
    const {c, r} = a.t;
    return {t: TYPES.get(c === r ? `mat${c}` : `mat${r}x${c}`), v: Array.from({length: c * r}, (_, i) => a.v[(i % c) * r + Math.floor(i / c)])};
  },
  determinant([a]) {
    return {t: FLOAT, v: [det(this, a.v, a.t.c)]};
  },
  inverse([a]) {
    const n = a.t.c, d = this.let(`rcp(${put(det(this, a.v, n), 'f')})`);
    return {t: a.t, v: Array.from({length: n * n}, (_, i) => {
      const c = Math.floor(i / n), r = i % n, x = this.op('*', 'f', det(this, minor(a.v, n, r, c), n - 1), d);
      return (c + r) % 2 ? this.let(`neg(${put(x, 'f')})`) : x;
    })};
  },
  lessThan: compare('<'), lessThanEqual: compare('<='), greaterThan: compare('>'), greaterThanEqual: compare('>='), equal: compare('=='), notEqual: compare('!='),
  any([a]) {
    return {t: BOOL, v: [a.v.reduce((x, y) => this.op('||', 'b', x, y))]};
  },
  all([a]) {
    return {t: BOOL, v: [a.v.reduce((x, y) => this.op('&&', 'b', x, y))]};
  },
  not([a]) {
    return this.each(a.t, (x) => (known(x) ? C(!x.c) : this.let(`not(${x})`)), a);
  },
  dFdx: simple('ddx', () => 0), dFdy: simple('ddy', () => 0),
  fwidth([a]) {
    return this.each(a.t, (x) => (known(x) ? C(0) : this.let(`add(abs(ddx(${x})),abs(ddy(${x})))`)), a);
  },
  texture: look(''), textureLod: look('l'), textureGrad: look('g'), textureProj: look('', true), textureProjLod: look('l', true), textureProjGrad: look('g', true), textureOffset: look('', false, true), textureLodOffset: look('l', false, true), textureGradOffset: look('g', false, true),
  texelFetch: fetch(false), texelFetchOffset: fetch(true),
  textureSize([s, l]) {
    const tx = s.text ?? `tx(e,${s.plus ? `(${s.sampler}+(${s.plus}))` : s.sampler})`, r = this.let(`texs(${tx},${l ? put(l.v[0], 'i') : 'zero()'})`), n = s.t.dim === '2D' || s.t.dim === 'Cube' ? 2 : 3;
    return {t: vec('i', n), v: [0, 1, 2].slice(0, n).map((i) => `${r}[${i}]`)};
  },
};
Object.assign(BUILTIN, {texture2D: BUILTIN.texture, textureCube: BUILTIN.texture, texture2DLodEXT: BUILTIN.textureLod, texture2DLod: BUILTIN.textureLod, textureCubeLod: BUILTIN.textureLod, textureCubeLodEXT: BUILTIN.textureLod, texture2DGradEXT: BUILTIN.textureGrad, textureCubeGradEXT: BUILTIN.textureGrad, texture2DProj: BUILTIN.textureProj, texture2DProjLodEXT: BUILTIN.textureProjLod, texture2DProjLod: BUILTIN.textureProjLod});
BUILTIN.atan = function (a) {
  return a.length === 1 ? this.f1('atan', a[0], Math.atan) : this.each(a[0].t, (y, x) => this.let(`atan2(${put(y, 'f')},${put(x, 'f')})`), a[0], a[1]);
};
BUILTIN.modf = function (a, n) {
  const w = this.f1('trunc', a[0], Math.trunc);
  this.store(this.place(n.args[1]), w.v, n);
  return this.binary('-', a[0], w);
};

/** A shader (`kind` is vertex or fragment) as Rust, with what it wants and gives. Throws an error with `glsl` when it cannot be read. */
export function shader(source, kind) {
  const {version, list} = preprocess(source);
  return new Writer(new Reader(list).program(), kind, version).shader();
}
