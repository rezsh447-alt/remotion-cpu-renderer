/** Reads the shaders of WebGPU (WGSL) and gives them to the Writer of glsl.mjs, which makes Rust of them. What is different here: numbers whose kind
 *  is still open, pointers, memory that a shader reads and writes by itself, pictures and samplers that come separately, and groups that wait for
 *  each other. */
import {array, base, bases, BOOL, BUILTIN, C, COMPARE, FLOAT, INT, known, ONE, put, real, TYPES, UINT, vec, visit, VOID, Writer, wrong} from './glsl.mjs';

const TOKEN = /\s+|0[xX][\da-fA-F]*(?:\.[\da-fA-F]*)?(?:[pP][+-]?\d+[fh]?|[iu])?|(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?[iufh]?|[\p{ID_Start}_]\p{ID_Continue}*|<<=|>>=|->|\+\+|--|<<|>>|<=|>=|==|!=|&&|\|\||[-+*/%&|^]=|\S/gu;
const NAME = /^[\p{ID_Start}_]/u, RANK = {'||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6, '<': 7, '>': 7, '<=': 7, '>=': 7, '<<': 8, '>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10};
const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=']);
const POINTER = {name: 'a pointer', b: 'p', n: 0}, NUMBERS = {f: FLOAT, i: INT, u: UINT};
function split(source) {
  // comments may stand in comments
  let text = '';
  for (let i = 0, deep = 0; i < source.length; i++) {
    const two = source.substr(i, 2);
    if (two === '/*') deep++, i++, text += ' ';
    else if (deep && two === '*/') deep--, i++;
    else if (!deep && two === '//') {
      while (i < source.length && source[i] !== '\n') i++;
      text += '\n';
    } else if (!deep || source[i] === '\n') text += source[i];
  }
  const list = [];
  let line = 1;
  for (const [s] of text.matchAll(TOKEN)) {
    if (/^\s/.test(s)) line += s.split('\n').length - 1;
    else list.push({s, line});
  }
  return list;
}
const up = (x, n) => Math.ceil(x / n) * n;
/** How something lies in memory, in bytes. */
const lay = (t) => (t.lay ??= t.fields ? {align: Math.max(...t.fields.map((f) => f.align)), size: t.size} : t.of ? {align: lay(t.of).align, size: t.len * stride(t)} : t.c ? {align: t.r === 2 ? 8 : 16, size: t.c * (t.r === 2 ? 8 : 16)} : {align: t.n === 1 ? 4 : t.n === 2 ? 8 : 16, size: 4 * t.n});
const stride = (t) => up(lay(t.of).size, lay(t.of).align);
/** The word of each of its numbers. */
const spots = (t) => (t.spots ??= t.fields ? t.fields.flatMap((f) => spots(f.t).map((w) => f.word + w)) : t.of ? Array.from({length: t.len}, (_, i) => spots(t.of).map((w) => (i * stride(t)) / 4 + w)).flat() : Array.from({length: t.n}, (_, i) => (t.c && t.r === 3 ? Math.floor(i / 3) * 4 + (i % 3) : i)));

/* ----------------------------------------------------------------------------------------------------------------------- reading */

export class Reader {
  /** `given`: values for what a pipeline may set. */
  constructor(source, given = {}) {
    Object.assign(this, {list: split(source), p: 0, given, types: new Map(), globals: new Map(), consts: new Map(), found: new Map(), functions: []});
    this.index();
    for (const [name, d] of this.found) if (d.kind === 'fn') this.functions.push(this.at(d.p, () => this.fn(name)));
  }
  get s() { return this.list[this.p]?.s; }
  get line() { return (this.list[this.p] ?? this.list[this.list.length - 1])?.line; }
  next() { return this.list[this.p++]?.s; }
  is(s) {
    if (this.s !== s) return false;
    this.p++;
    return true;
  }
  want(s) {
    if (!this.is(s)) throw wrong(`'${s}' expected before '${this.s ?? 'the end'}'`, this.line);
  }
  /** The end of a list in < >; it may be the first half of >> or >=. */
  close() {
    const {s} = this;
    if (!s?.startsWith('>')) throw wrong(`'>' expected before '${s ?? 'the end'}'`, this.line);
    if (s === '>') this.p++;
    else this.list[this.p] = {s: s.slice(1), line: this.line};
  }
  at(p, f) {
    const before = this.p;
    this.p = p;
    const r = f();
    this.p = before;
    return r;
  }
  /** Everything has a name and may stand after what uses it. */
  index() {
    const skip = () => {
      let deep = 0;
      do {
        const s = this.next();
        if (s === undefined) throw wrong('something has no end', this.line);
        if (s === '(' || s === '{' || s === '[') deep++;
        else if (s === ')' || s === '}' || s === ']') deep--;
        if (!deep && (s === ';' || s === '}')) return;
      } while (this.p < this.list.length);
    };
    while (this.p < this.list.length) {
      if (this.is(';')) continue;
      const {p} = this;
      while (this.is('@')) {
        this.p++;
        if (this.s === '(') for (let deep = 0; ; ) {
          const s = this.next();
          deep += s === '(' ? 1 : s === ')' ? -1 : 0;
          if (!deep) break;
        }
      }
      const kind = this.next();
      if (kind === 'enable' && this.s === 'f16') throw wrong('numbers of 16 bits are not known', this.line);
      if (['enable', 'requires', 'diagnostic', 'const_assert'].includes(kind)) {
        while (this.next() !== ';' && this.p < this.list.length);
        continue;
      }
      if (!['struct', 'fn', 'var', 'const', 'override', 'alias'].includes(kind)) throw wrong(`'${kind}' was not expected`, this.line);
      if (kind === 'var' && this.is('<')) while (!this.is('>')) this.p++;
      const name = this.s;
      this.found.set(name, {kind, p});
      skip();
    }
  }
  attributes() {
    const a = {};
    while (this.is('@')) {
      const name = this.next(), args = [];
      if (this.is('(')) while (!this.is(')')) {
        args.push(/^(builtin|interpolate|diagnostic)$/.test(name) ? this.next() : this.binary(0));
        while (!this.is(',') && this.s !== ')') this.p++;
      }
      a[name] = /^(builtin|interpolate|diagnostic)$/.test(name) ? args[0] : name === 'workgroup_size' ? args.map((e) => this.number(e)) : args.length ? this.number(args[0]) : true;
    }
    return a;
  }

  /* types */

  /** The type that stands here, or null when it is something else. */
  type() {
    const {line} = this, name = this.next(), inside = () => {
      this.want('<');
      const t = this.type();
      this.close();
      return t;
    };
    const v = /^vec([234])([fiuh]?)$/.exec(name), m = /^mat([234])x([234])([fh]?)$/.exec(name);
    if (v || m) {
      const k = v ? v[2] : m[3];
      if (k === 'h') throw wrong('numbers of 16 bits are not known', line);
      if (!k && this.s !== '<') return {loose: v ? {n: +v[1]} : {t: TYPES.get(`mat${m[1]}x${m[2]}`)}};
      const b = k || inside().b;
      return v ? vec(b, +v[1]) : TYPES.get(`mat${m[1]}x${m[2]}`);
    }
    switch (name) {
      case 'f32': return FLOAT;
      case 'i32': return INT;
      case 'u32': return UINT;
      case 'bool': return BOOL;
      case 'f16': throw wrong('numbers of 16 bits are not known', line);
      case 'array': {
        if (!this.is('<')) return {loose: {list: true}};
        const of = this.type(), n = this.is(',') && !this.s.startsWith('>') ? this.number(this.binary(8)) : 0;
        this.is(',');
        this.close();
        return Object.assign(array(of, n), n ? {} : {name: `${of.name}[]`});
      }
      case 'atomic': {
        const t = inside();
        return {...t, name: `atomic<${t.name}>`, atomic: true, lay: undefined, spots: undefined};
      }
      case 'ptr': {
        this.want('<');
        const space = this.next();
        this.want(',');
        const to = this.type();
        if (this.is(',')) this.p++;
        this.close();
        return {...POINTER, name: `ptr<${space},${to.name}>`, space, to};
      }
      case 'sampler': case 'sampler_comparison': return {name, b: 's', n: 0, sampler: true};
      case 'texture_external': return {name, b: 's', n: 0, dim: '2D', at: 2, k: 'f', external: true};
      default:
    }
    const x = /^texture_(depth_|storage_)?(multisampled_)?(1d|2d|3d|cube)(_array)?$/.exec(name);
    if (x) {
      const [, special, multi, d, list] = x, t = {b: 's', n: 0, dim: {'1d': '1D', '2d': list ? '2DArray' : '2D', '3d': '3D', cube: 'Cube'}[d], at: {'1d': 1, '2d': 2, '3d': 3, cube: 3}[d], k: 'f', list: !!list, multi: !!multi, depth: special === 'depth_'};
      if (d === 'cube' && list) throw wrong(`${name} is not known`, line);
      if (t.depth) return {...t, name};
      this.want('<');
      if (special === 'storage_') {
        const format = this.next(), way = this.is(',') ? this.next() : 'write';
        this.is(',');
        this.close();
        return {...t, name: `${name}<${format}>`, k: /sint$/.test(format) ? 'i' : /uint$/.test(format) ? 'u' : 'f', format, write: way !== 'read'};
      }
      const k = this.type().b;
      this.is(',');
      this.close();
      return {...t, name: `${name}<${k}>`, k};
    }
    const t = this.named(name);
    if (!t) throw wrong(`'${name}' is not a type`, line);
    return t;
  }
  /** A structure or another name for a type. */
  named(name) {
    let t = this.types.get(name);
    const d = this.found.get(name);
    if (t || !d || (d.kind !== 'struct' && d.kind !== 'alias')) return t ?? null;
    t = this.at(d.p, () => {
      this.p += 2;
      if (d.kind === 'alias') {
        this.want('=');
        return this.type();
      }
      const fields = [];
      let at = 0, byte = 0;
      this.want('{');
      while (!this.is('}')) {
        const a = this.attributes(), n = this.next();
        this.want(':');
        const ft = this.type(), {align, size} = lay(ft), al = a.align ?? align;
        byte = up(byte, al);
        fields.push({name: n, t: ft, at, word: byte / 4, align: al, a});
        byte += a.size ?? size;
        at += ft.n;
        this.is(',');
      }
      return {name, b: 'r', n: at, fields, size: up(byte, Math.max(...fields.map((f) => f.align)))};
    });
    this.types.set(name, t);
    return t;
  }
  isType(s) {
    return /^(vec[234][fiuh]?|mat[234]x[234][fh]?|[fiu]32|f16|bool|array)$/.test(s) || ['struct', 'alias'].includes(this.found.get(s)?.kind);
  }

  /* what stands outside of functions */

  /** {kind, t, init, space, write, a} */
  global(name) {
    const d = this.found.get(name);
    if (!d || !['var', 'const', 'override'].includes(d.kind)) return null;
    let g = this.globals.get(name);
    if (g) return g;
    g = this.at(d.p, () => {
      const a = this.attributes(), kind = this.next();
      let space = null, way = 'read';
      if (kind === 'var' && this.is('<')) {
        space = this.next();
        if (this.is(',')) way = this.next();
        this.is(',');
        this.close();
      }
      this.p++;
      const t = this.is(':') ? this.type() : null, init = this.is('=') ? this.binary(0) : null;
      return {kind, name, t, init, space, write: way !== 'read', a, line: this.line};
    });
    if (g.kind === 'override') {
      const v = this.given[g.a.id ?? name];
      if (v !== undefined) g.init = {k: 'num', v: g.t?.b === 'b' ? !!v : Number(v), t: g.t ?? FLOAT, soft: g.t?.b === 'b' ? 0 : 2};
      if (!g.init) throw wrong(`the constant '${name}' has no value`, g.line);
    }
    this.globals.set(name, g);
    return g;
  }
  number(e) {
    const v = this.fold(e);
    if (typeof v !== 'number' || Number.isNaN(v)) throw wrong('a number that is not constant', e.line);
    return Math.trunc(v);
  }
  fold(e) {
    switch (e?.k) {
      case 'num': return e.v;
      case 'id': {
        if (this.consts.has(e.name)) return this.consts.get(e.name);
        const g = this.global(e.name);
        return g && g.kind !== 'var' ? this.fold(g.init) : undefined;
      }
      case 'un': return e.op === '-' ? -this.fold(e.a) : e.op === '~' ? ~this.fold(e.a) : undefined;
      case 'call': {
        const a = e.args.map((q) => this.fold(q));
        if (e.t && e.t.n === 1 && a.length === 1) return e.t.b === 'f' ? a[0] : Math.trunc(a[0]);
        const f = {min: Math.min, max: Math.max, floor: Math.floor, ceil: Math.ceil, abs: Math.abs, sqrt: Math.sqrt}[e.name];
        return f && !a.includes(undefined) ? f(...a) : undefined;
      }
      case 'bin': {
        const a = this.fold(e.a), b = this.fold(e.b);
        return a === undefined || b === undefined ? undefined : calc(e.op, Number.isInteger(a) && Number.isInteger(b), a, b);
      }
      default: return undefined;
    }
  }
  fn(name) {
    const a = this.attributes(), params = [], {line} = this;
    this.p += 2;
    this.want('(');
    while (!this.is(')')) {
      const pa = this.attributes(), n = this.next();
      this.want(':');
      params.push({name: n, t: this.type(), way: 'in', a: pa});
      this.is(',');
    }
    let t = VOID, out = {};
    if (this.is('->')) {
      out = this.attributes();
      t = this.type();
    }
    this.attributes();
    this.consts = new Map();
    return {name, a, params, t, out, body: this.block(), line};
  }

  /* statements */

  block() {
    const list = [], {line} = this;
    this.attributes();
    this.want('{');
    while (!this.is('}')) {
      if (this.p >= this.list.length) throw wrong('a block without an end', line);
      const s = this.statement();
      if (s) list.push(s);
    }
    return {k: 'block', list, line};
  }
  statement() {
    this.attributes();
    const {line, s} = this;
    if (s === ';') return void this.p++;
    if (s === '{') return this.block();
    if (this.is('if')) {
      const c = this.binary(0), a = this.block();
      return {k: 'if', c, a, b: this.is('else') ? (this.s === 'if' ? this.statement() : this.block()) : null, line};
    }
    if (this.is('for')) {
      this.want('(');
      const init = this.s === ';' ? null : this.simple();
      this.want(';');
      const c = this.s === ';' ? null : this.binary(0);
      this.want(';');
      const step = this.s === ')' ? null : this.simple().e;
      this.want(')');
      return {k: 'for', init, c, step, body: this.block(), line};
    }
    if (this.is('while')) return {k: 'for', init: null, c: this.binary(0), step: null, body: this.block(), line};
    if (this.is('loop')) {
      const body = this.block(), last = body.list[body.list.length - 1];
      let continues = false;
      const inside = (l) => l.forEach((q) => (q?.k === 'continue' ? (continues = true) : q?.k === 'block' ? inside(q.list) : q?.k === 'if' ? inside([q.a, q.b]) : q?.k === 'switch' ? q.cases.forEach((c) => inside(c.list)) : 0));
      if (last?.k === 'continuing') {
        body.list.pop();
        inside(body.list);
        // what comes after each round belongs to it, unless something jumps there
        if (continues) return {k: 'for', init: null, c: null, step: null, after: last.body, body, line};
        body.list.push(...last.body.list);
      }
      return {k: 'for', init: null, c: null, step: null, body, line};
    }
    if (this.is('continuing')) return {k: 'continuing', body: this.block(), line};
    if (this.is('switch')) {
      const c = this.binary(0), cases = [];
      this.want('{');
      while (!this.is('}')) {
        const on = [];
        if (this.is('default')) on.push(null);
        else {
          this.want('case');
          do {
            if (this.s === ':' || this.s === '{') break;
            on.push(this.is('default') ? null : this.binary(0));
          } while (this.is(','));
        }
        this.is(':');
        const body = this.block();
        on.forEach((o, i) => cases.push({on: o, list: i < on.length - 1 ? [] : [body, {k: 'break', line}]}));
      }
      return {k: 'switch', c, cases, line};
    }
    if (this.is('return')) {
      const e = this.s === ';' ? null : this.binary(0);
      this.want(';');
      return {k: 'return', e, line};
    }
    if (this.is('break')) {
      const c = this.is('if') ? this.binary(0) : null;
      this.want(';');
      return c ? {k: 'if', c, a: {k: 'break', line}, b: null, line} : {k: 'break', line};
    }
    if (s === 'continue' || s === 'discard') {
      this.p++;
      this.want(';');
      return {k: s, line};
    }
    if (this.is('const_assert')) {
      this.binary(0);
      this.want(';');
      return null;
    }
    const r = this.simple();
    this.want(';');
    return r;
  }
  simple() {
    const {line, s} = this;
    if (s === 'let' || s === 'var' || s === 'const') {
      this.p++;
      if (this.is('<')) {
        while (!this.s.startsWith('>')) this.p++;
        this.close();
      }
      const name = this.next(), t = this.is(':') ? this.type() : null, init = this.is('=') ? this.binary(0) : null;
      if (s === 'const') this.consts.set(name, this.fold(init));
      else this.consts.delete(name);
      return {k: 'decl', vars: [{name, t, init, way: s, line}], line};
    }
    if (s === '_' && this.list[this.p + 1]?.s === '=') {
      this.p += 2;
      return {k: 'expr', e: this.binary(0), line};
    }
    const a = this.unary();
    if (this.s === '++' || this.s === '--') return {k: 'expr', e: {k: 'inc', op: this.next()[0], a, after: true, line}, line};
    if (ASSIGN.has(this.s)) {
      const op = this.next();
      return {k: 'expr', e: {k: 'as', op, a, b: this.binary(0), line}, line};
    }
    return {k: 'expr', e: a, line};
  }

  /* expressions */

  binary(low) {
    let a = this.unary();
    while (RANK[this.s] > low) {
      const {line} = this, op = this.next();
      a = {k: 'bin', op, a, b: this.binary(RANK[op]), line};
    }
    return a;
  }
  unary() {
    const {s, line} = this;
    if (s === '-' || s === '!' || s === '~') {
      this.p++;
      return {k: 'un', op: s, a: this.unary(), line};
    }
    if (s === '&' || s === '*') {
      this.p++;
      return {k: s === '&' ? '&' : 'at', a: this.unary(), line};
    }
    // two of them at once
    if (s === '&&' || s === '--') {
      this.list[this.p] = {s: s[0], line};
      return s === '&&' ? {k: '&', a: this.unary(), line} : {k: 'un', op: '-', a: this.unary(), line};
    }
    let a = this.primary();
    for (;;) {
      if (this.is('.')) a = {k: '.', a, name: this.next(), line};
      else if (this.is('[')) {
        a = {k: '[', a, i: this.binary(0), line};
        this.want(']');
      } else return a;
    }
  }
  args() {
    const args = [];
    this.want('(');
    while (!this.is(')')) {
      args.push(this.binary(0));
      if (!this.is(',') && this.s !== ')') throw wrong(`'${this.s}' was not expected`, this.line);
    }
    return args;
  }
  primary() {
    const {line} = this, s = this.next();
    if (s === '(') {
      const e = this.binary(0);
      this.want(')');
      return e;
    }
    if (s === undefined) throw wrong('the shader ends too early', line);
    if (/^[\d.]/.test(s) && s !== '.') {
      const hex = /^0[xX]/.test(s), k = hex ? (/[pP]/.test(s) ? /[fh]$/.exec(s)?.[0] : /[iu]$/.exec(s)?.[0]) : /[iufh]$/.exec(s)?.[0], text = k ? s.slice(0, -1) : s, whole = hex ? !/[.pP]/.test(text) : /^\d+$/.test(text);
      if (k === 'h') throw wrong('numbers of 16 bits are not known', line);
      let v;
      if (hex && !whole) {
        const [, a, b = '', e = '0'] = /^0[xX]([\da-fA-F]*)\.?([\da-fA-F]*)(?:[pP]([+-]?\d+))?$/.exec(text);
        v = parseInt(`${a}${b}` || '0', 16) * 2 ** (parseInt(e) - 4 * b.length);
      } else v = Number(text);
      if (k === 'f') return {k: 'num', v: Math.fround(v), t: FLOAT, line};
      if (k) return {k: 'num', v: v | 0, t: k === 'u' ? UINT : INT, line};
      return {k: 'num', v, t: whole ? INT : FLOAT, soft: whole ? 1 : 2, line};
    }
    if (s === 'true' || s === 'false') return {k: 'num', v: s === 'true', t: BOOL, line};
    if (!NAME.test(s)) throw wrong(`'${s}' was not expected`, line);
    if (s === 'bitcast') {
      this.want('<');
      const to = this.type();
      this.close();
      return {k: 'call', name: s, to, args: this.args(), line};
    }
    if (this.isType(s) && (this.s === '(' || this.s === '<')) {
      this.p--;
      const t = this.type();
      return {k: 'call', name: s, t: t.loose ? null : t, loose: t.loose, args: this.args(), line};
    }
    return this.s === '(' ? {k: 'call', name: s, args: this.args(), line} : {k: 'id', name: s, line};
  }
}
/** With numbers whose kind is still open. */
function calc(op, whole, a, b) {
  switch (op) {
    case '+': return a + b;
    case '-': return a - b;
    case '*': return a * b;
    case '/': return whole ? Math.trunc(a / b) : a / b;
    case '%': return a % b;
    case '<<': return a * 2 ** b;
    case '>>': return Math.floor(a / 2 ** b);
    case '&': return Number(BigInt(a) & BigInt(b));
    case '|': return Number(BigInt(a) | BigInt(b));
    case '^': return Number(BigInt(a) ^ BigInt(b));
    case '==': return a === b;
    case '!=': return a !== b;
    case '<': return a < b;
    case '<=': return a <= b;
    case '>': return a > b;
    case '>=': return a >= b;
    case '&&': return a && b;
    default: return a || b;
  }
}

/* ----------------------------------------------------------------------------------------------------------------------- writing */

const WAITS = /^(workgroupBarrier|storageBarrier|textureBarrier|workgroupUniformLoad)$/, SAME = {inverseSqrt: 'inversesqrt', atan2: 'atan', round: 'roundEven', faceForward: 'faceforward', dpdx: 'dFdx', dpdxCoarse: 'dFdx', dpdxFine: 'dFdx', dpdy: 'dFdy', dpdyCoarse: 'dFdy', dpdyFine: 'dFdy', fwidthCoarse: 'fwidth', fwidthFine: 'fwidth', pack2x16float: 'packHalf2x16', unpack2x16float: 'unpackHalf2x16', pack2x16unorm: 'packUnorm2x16', unpack2x16unorm: 'unpackUnorm2x16', pack2x16snorm: 'packSnorm2x16', unpack2x16snorm: 'unpackSnorm2x16'};
const BUILTINS = new Set(['radians', 'degrees', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh', 'exp', 'log', 'exp2', 'log2', 'sqrt', 'pow', 'abs', 'sign', 'floor', 'trunc', 'ceil', 'fract', 'min', 'max', 'clamp', 'mix', 'step', 'smoothstep', 'length', 'distance', 'cross', 'normalize', 'reflect', 'refract', 'transpose', 'determinant', 'any', 'all', 'fwidth', ...Object.keys(SAME)]);
const uvec = (n) => vec('u', n);

class Shader extends Writer {
  constructor(reader, kind, start) {
    super({globals: [], functions: reader.functions}, kind, 300);
    Object.assign(this, {reader, start: '@main', bufs: [], room: 0, variants: new Map(), stores: false});
    this.main = reader.functions.find((f) => f.name === start && f.a[kind]) ?? this.fail(`there is no @${kind} ${start}()`);
    this.functions = [...reader.functions, this.entry(this.main)];
  }
  /** main() of GLSL around the function that begins: what comes in as its arguments, what it gives as what goes out. */
  entry(f) {
    const {line} = f, id = (name) => ({k: 'id', name, line}), {kind} = this;
    const come = (t, a) => {
      if (t.fields) return {k: 'call', name: t.name, t, args: t.fields.map((q) => come(q.t, q.a)), line};
      if (a.builtin) return id(`@${a.builtin}`);
      const name = `@${kind === 'vertex' ? 'i' : 'l'}${a.location}`;
      this.top.set(name, {kind: 'in', t, name, flat: a.interpolate === 'flat', location: a.location});
      return id(name);
    };
    const args = f.params.map((p) => come(p.t, p.a)), call = {k: 'call', name: f.name, args, line}, list = [];
    const go = (t, a, e) => {
      let name, location;
      if (a.builtin === 'position') [name, location] = ['@position', 'position'];
      else if (a.builtin === 'frag_depth') [name, location, this.depth] = ['@frag_depth', 'depth', true];
      else if (a.builtin) this.fail(`@builtin(${a.builtin}) as something that comes out`, f);
      else [name, location] = kind === 'vertex' ? [`@l${a.location}`] : [`@o${a.location}`, a.location];
      this.top.set(name, {kind: 'out', t, name, location});
      list.push({k: 'expr', e: {k: 'as', op: '=', a: id(name), b: e, line}, line});
    };
    if (f.t.fields) {
      list.push({k: 'decl', vars: [{name: '@r', t: null, init: call, way: 'let', line}], line});
      for (const q of f.t.fields) go(q.t, q.a, {k: '.', a: id('@r'), name: q.name, line});
    } else if (f.t.n) go(f.t, f.out, call);
    else list.push({k: 'expr', e: call, line});
    return {name: '@main', t: VOID, params: [], body: {k: 'block', list, line}, line};
  }
  builtin(name) {
    const at = {vertex: {'@vertex_index': [UINT, 0], '@instance_index': [UINT, 1]}, fragment: {'@position': [TYPES.get('vec4'), 0], '@front_facing': [BOOL, 4]}, compute: {'@global_invocation_id': [uvec(3), 0], '@local_invocation_id': [uvec(3), 3], '@local_invocation_index': [UINT, 6], '@workgroup_id': [uvec(3), 8], '@num_workgroups': [uvec(3), 11]}}[this.kind][name];
    if (!at) return name[0] === '@' ? this.fail(`${name.slice(1)} as something that comes in`) : null;
    return {kind: 'read', t: at[0], place: {t: at[0], root: {kind: 'i'}, at: Array.from({length: at[0].n}, (_, i) => at[1] + i)}};
  }
  outer(name, n) {
    if (this.top.get(name)?.place) return this.top.get(name);
    const g = this.top.has(name) ? null : this.reader.global(name);
    if (!g) return super.outer(name, n);
    const set = (place) => this.top.set(name, {place}).get(name);
    if (g.kind !== 'var') {
      const {scope} = this;
      this.scope = null;
      let e = this.ex(g.init);
      this.scope = scope;
      if (g.t) e = this.fit(e, g.t, g);
      if (!e.t.of) return set({t: e.t, value: e.v, soft: e.soft});
      e = this.firm(e);
      this.top.set(name, {kind: 'const', t: e.t, init: {k: 'ready', e}});
      return super.outer(name, n);
    }
    if (g.space === 'private') {
      const t = g.t ?? this.firm(this.ex(g.init)).t;
      this.top.set(name, {kind: 'global', t, init: g.init});
      return super.outer(name, n);
    }
    if (g.space === 'workgroup') {
      const off = up(this.room, 4);
      this.room = off + Math.ceil(lay(g.t).size / 4);
      return set({t: g.t, root: {kind: 'b', slot: 'WG', write: true}, off, more: '', dyn: null});
    }
    const {group, binding} = g.a;
    if (g.t.b === 's') return set({t: g.t, res: {name, group, binding}});
    this.bufs.push({name, group, binding, write: g.write && g.space === 'storage', uniform: g.space === 'uniform'});
    return set({t: g.t, root: {kind: 'b', slot: this.bufs.length - 1, write: g.write}, off: 0, more: '', dyn: null});
  }

  /* ------------------------------------------------------------------------------------------------------------------ places */

  whole(p) { return p?.ref ?? p; }
  place(n) {
    if (n.k === '&') return {t: POINTER, ref: this.whole(this.place(n.a))};
    if (n.k === 'at') return this.place(n.a).ref ?? this.fail('this is no pointer', n);
    return super.place(n);
  }
  /** A part of something that lies in memory. */
  inner(p, n, i) {
    const {t} = p;
    if (n.k === '.') {
      if (t.fields) {
        const f = t.fields.find((q) => q.name === n.name);
        if (!f) this.fail(`${t.name} has no '${n.name}'`, n);
        return {...p, t: f.t, off: p.off + f.word};
      }
      const pick = [...n.name].map((c) => ('xyzw'.includes(c) ? 'xyzw' : 'rgba').indexOf(c));
      if (t.of || t.c || pick.some((q) => q < 0 || q >= t.n)) this.fail(`${t.name} has no '${n.name}'`, n);
      return {...p, t: vec(t.b, pick.length), pick: pick.map((q) => p.pick?.[q] ?? q)};
    }
    const of = t.of ?? (t.c ? vec('f', t.r) : ONE[t.b]), step = t.of ? stride(t) / 4 : t.c ? (t.r === 2 ? 2 : 4) : 1;
    if (known(i)) return {...p, t: of, off: p.off + Math.max(0, i.c) * step};
    if (typeof i === 'object') return {...p, t: of, more: `${p.more}+${i.s}*${step}`};
    const d = step === 1 ? i : this.let(`imul(${i},ki(${step}))`);
    return {...p, t: of, dyn: p.dyn ? this.let(`iadd(${p.dyn},${d})`) : d};
  }
  word(p, w = 0) { return p.dyn ? (p.off + w || p.more ? `iadd(${p.dyn},ki(${p.off + w}${p.more}))` : p.dyn) : `ki(${p.off + w}${p.more})`; }
  recall(p) {
    if (p.t.of && !p.t.len) this.fail('a list without a length as a value');
    const b = bases(p.t), {slot} = p.root;
    return {t: p.t.atomic ? ONE[p.t.b] : p.t, v: (p.pick ?? spots(p.t)).map((w, i) => {
      const x = this.let(p.dyn ? `bg(e,${slot},${this.word(p, w)})` : `bu(e,${slot},${p.off + w}${p.more})`);
      return b[i] === 'b' ? this.let(`ine(${x},zero())`) : x;
    })};
  }
  keep(p, v, n) {
    if (!p.root.write) this.fail('this cannot be written to', n);
    if (this.kind !== 'compute') this.stores = true;
    const b = bases(p.t), w = v.map((x, i) => (b[i] === 'b' ? `and(${put(x, 'b')},ki(1))` : put(x, b[i])));
    (p.pick ?? spots(p.t)).forEach((at, i) => this.line(`bs(e,${p.root.slot},${this.word(p, at)},${this.m},${w[i]});`));
  }

  /* ------------------------------------------------------------------------------------------- numbers whose kind is still open */

  /** Such numbers as `b`; without one as they are by themselves. */
  firm(e, b) {
    if (!e.soft) return e;
    const to = b ?? e.t.b;
    if (e.t.of || e.t.c) return {t: e.t, v: e.v};
    return {t: vec(to, e.t.n), v: e.v.map((x) => super.turn(x, e.t.b, to))};
  }
  meet(...list) {
    const one = list.find((e) => !e.soft && 'fiu'.includes(e.t.b));
    if (one) return list.map((e) => this.firm(e, one.t.b));
    const most = Math.max(...list.map((e) => e.soft ?? 0));
    return list.map((e) => (e.soft && e.soft < most && !e.t.c ? {...e, t: vec('f', e.t.n), soft: most} : e));
  }
  fit(e, t, n) {
    if (e.ref || e.res) return e;
    if (e.soft) {
      const from = bases(e.t), to = bases(t);
      if (e.v.length === to.length) return {t, v: e.v.map((x, i) => super.turn(x, from[i], to[i]))};
    }
    if (e.t.name !== t.name && !(t.atomic && e.t.b === t.b)) this.fail(`${t.name} = ${e.t.name}`, n);
    return e;
  }
  turn(x, from, to) {
    if (from === 'f' && (to === 'i' || to === 'u') && !known(x)) return this.let(`${to === 'i' ? 'toi' : 'tou'}(${put(x, 'f')})`);
    return super.turn(x, from, to);
  }
  binary(op, x, y, n) {
    if (op === '<<' || op === '>>') {
      if (x.soft && !y.soft) x = this.firm(x);
      if (!x.soft) y = y.soft ? this.firm(y, 'u') : this.each(y.t, (q) => (known(q) ? q : this.let(`and(${q},ki(31))`)), y);
    } else [x, y] = this.meet(x, y);
    const {t: a} = x, {t: b} = y, wide = a.n >= b.n ? a : b;
    if (x.soft && y.soft && !a.c && !b.c && [...x.v, ...y.v].every(known)) {
      const v = this.each(COMPARE.has(op) ? vec('b', wide.n) : wide, (p, q) => C(calc(op, x.soft === 1, p.c, q.c)), x, y);
      return COMPARE.has(op) ? v : {...v, soft: x.soft};
    }
    if (a.b !== b.b && op !== '<<' && op !== '>>') this.fail(`${a.name} ${op} ${b.name}`, n);
    if (a.b === 'b') op = {'&': '&&', '|': '||'}[op] ?? op;
    if (COMPARE.has(op) || a.b === 'b') return this.each(vec('b', wide.n), (p, q) => this.op(op, a.b, p, q), x, y);
    if (op === '%' && a.b === 'f') return this.each(wide, (p, q) => (known(p) && known(q) ? C(Math.fround(p.c % q.c)) : this.let(`fnma(${put(q, 'f')},trunc(div(${put(p, 'f')},${put(q, 'f')})),${put(p, 'f')})`)), x, y);
    if (op === '/' && a.b !== 'f') return this.each(wide, (p, q) => (known(p) && known(q) && q.c ? this.op(op, a.b, p, q) : known(q) && a.b === 'u' && q.c > 0 && Number.isInteger(Math.log2(q.c)) ? this.op('>>', 'u', p, C(Math.log2(q.c))) : this.let(`${a.b === 'u' ? 'wdiv' : 'sdiv'}(${put(p, a.b)},${put(q, a.b)})`)), x, y);
    if (op === '%' && a.b === 'u' && y.v.every((q) => known(q) && q.c > 0 && Number.isInteger(Math.log2(q.c)))) return this.each(wide, (p, q) => this.op('&', 'u', p, C(q.c - 1)), x, y);
    return super.binary(op, x, y, n);
  }
  ex(n) {
    switch (n.k) {
      case 'num': return {t: n.t, v: [C(n.v)], soft: n.soft};
      case 'ready': return n.e;
      case '&': return this.place(n);
      case 'at': return this.load(this.place(n));
      case 'un': {
        const a = this.ex(n.a);
        if (a.soft) return {...a, v: a.v.map((x) => C(n.op === '-' ? -x.c : ~x.c))};
        return super.ex({...n, a: {k: 'ready', e: a}});
      }
      case 'call': return this.call(n);
      default: return super.ex(n);
    }
  }

  /* --------------------------------------------------------------------------------------------------------------- statements */

  st(s) {
    if (s.k !== 'decl') return super.st(s);
    for (const v of s.vars) {
      this.careful = false;
      this.check(v.init);
      let e = v.init ? this.ex(v.init) : null;
      if (e?.ref) this.scope.names.set(v.name, e);
      else if (v.way === 'const') {
        if (v.t) e = this.fit(e, v.t, v);
        this.scope.names.set(v.name, {t: e.t, value: e.v, soft: e.soft});
      } else {
        if (e) e = v.t ? this.fit(e, v.t, v) : this.firm(e);
        this.declare(v.name, v.t ?? e.t, e?.v, v.way === 'let' || !this.fn.writes.has(v.name));
      }
    }
    return undefined;
  }
  loop(s) {
    const v = s.init?.k === 'decl' ? s.init.vars[0] : null;
    if (v?.init && !v.t && ['num', 'call'].includes(v.init.k)) {
      const at = this.out.length;
      v.t = this.firm(this.ex(v.init)).t;
      this.out.length = at;
    }
    return super.loop(s);
  }

  /* ---------------------------------------------------------------------------------------------------------------- functions */

  waits(f) {
    if (f.waits !== undefined) return f.waits;
    let r = false;
    f.waits = false;
    visit(f.body, (n) => {
      if (n.k !== 'call') return;
      if (WAITS.test(n.name)) r = true;
      else {
        const q = this.functions.find((o) => o.name === n.name);
        if (q && this.waits(q)) r = true;
      }
    });
    return (f.waits = r);
  }
  /** An argument that is bound to the place it comes from. */
  given(f, p, i, params) {
    if (!p.bound) return false;
    if (p.bound === 'back') {
      params.push(`a${i}:&[F;${p.t.n}]`);
      this.declare(`*${p.name}`, p.t, Array.from({length: p.t.n}, (_, j) => `a${i}[${j}]`), false);
      this.scope.names.set(p.name, {t: POINTER, ref: this.scope.names.get(`*${p.name}`)});
    } else if (p.bound.res) this.scope.names.set(p.name, p.bound);
    else {
      params.push(`a${i}:F`);
      this.scope.names.set(p.name, {t: POINTER, ref: {...p.bound, off: 0, more: '', dyn: `a${i}`, pick: undefined}});
    }
    return true;
  }
  /** A function of the shader. There is one of its kind for each picture and each memory that it is called with. */
  own(f, n) {
    if (n.args.length !== f.params.length) this.fail(`${f.name}() takes ${f.params.length} values`, n);
    const key = [f.name], back = [], give = [], params = f.params.map((p, i) => {
      if (p.t.b === 's') {
        const r = this.place(n.args[i]);
        key.push(r.res.name);
        return {...p, bound: r};
      }
      if (p.t.b === 'p') {
        const {ref} = this.place(n.args[i]);
        if (!ref) this.fail('a pointer is missing', n);
        if (ref.root.kind === 'b') {
          key.push(`${ref.root.slot}`);
          give.push(this.word(ref));
          return {...p, bound: {t: ref.t, root: ref.root}};
        }
        back.push(ref);
        give.push(`&[${this.load(ref).v.map((x, j) => put(x, bases(ref.t)[j])).join(',')}]`);
        return {...p, t: p.t.to, way: 'inout', bound: 'back'};
      }
      const e = this.fit(this.ex(n.args[i]), p.t, n);
      give.push(`&[${e.v.map((x, j) => put(x, bases(p.t)[j])).join(',')}]`);
      return p;
    }), name = key.join('|');
    if (!this.variants.has(name)) this.variants.set(name, {...f, params});
    const w = this.function(this.variants.get(name)), r = `t${this.id++}`;
    this.line(`let ${r}=${w.name}(e,g,${this.m}${give.map((x) => `,${x}`).join('')})${w.waits};`);
    let at = f.t.n;
    for (const ref of back) {
      this.store(ref, Array.from({length: ref.t.n}, (_, j) => `${r}[${at + j}]`), n);
      at += ref.t.n;
    }
    return {t: f.t, v: Array.from({length: f.t.n}, (_, j) => `${r}[${j}]`)};
  }
  call(n) {
    if (n.t || n.loose) return this.create(n);
    const f = this.functions.find((q) => q.name === n.name);
    if (f) return this.own(f, n);
    if (MORE[n.name]) return MORE[n.name].call(this, n.args, n);
    if (!BUILTINS.has(n.name)) this.fail(`'${n.name}()' is not known`, n);
    const args = this.meet(...n.args.map((a) => this.ex(a))), soft = args.every((a) => a.soft);
    try {
      const r = BUILTIN[SAME[n.name] ?? n.name].call(this, soft ? args.map((a) => ({...a, soft: undefined})) : args, n);
      return soft && r.t.b !== 'b' && r.v.every(known) ? {...r, soft: r.t.b === 'f' ? 2 : 1} : r;
    } catch (e) {
      if (e.glsl) throw e;
      return this.fail(`${n.name}(${args.map((a) => a.t.name).join(', ')}) is not known`, n);
    }
  }
  /** vec3f(…), array(…), a structure */
  create(n) {
    let {t} = n, args = n.args.map((a) => this.ex(a)), soft;
    if (!t) {
      if (n.loose.list || n.loose.n) args = this.meet(...args);
      if (args.every((a) => a.soft) && args.length) soft = args[0].soft;
      t = n.loose.t ?? (n.loose.list ? array(args[0].t, args.length) : vec(args[0]?.t.b ?? 'i', n.loose.n));
      if (n.loose.t && soft) soft = 2;
    }
    if (!args.length) return {t, v: Array(t.n).fill(C(0)), soft: n.t ? undefined : 1};
    if (t.fields || t.of) {
      const kinds = t.fields ? t.fields.map((q) => q.t) : args.map(() => t.of);
      if (kinds.length !== args.length || (t.of && t.len !== args.length)) this.fail(`${t.name} of ${args.length} values`, n);
      return {t, v: args.flatMap((a, i) => (soft ? a : this.fit(a, kinds[i], n)).v), soft};
    }
    return {...this.make(t, args, n), soft};
  }

  /* ------------------------------------------------------------------------------------------------------------ the whole shader */

  /** The place of a picture together with the sampler that looks into it. */
  pair(x, s) {
    const {res, t} = x;
    let i = this.samplers.findIndex((q) => q.tex === res && q.samp === (s?.res ?? null));
    if (i < 0) i = this.samplers.push({tex: res, samp: s?.res ?? null, t}) - 1;
    return `tx(e,${i})`;
  }
  frame(inside, w) {
    if (this.kind !== 'compute') return super.frame(inside);
    return `const WG:usize=${this.bufs.length};\n${w.waits ? 'async ' : ''}unsafe fn one(e:&Env){\n${inside}\n}\n#[no_mangle]\npub unsafe extern "C" fn run(e:*const Env,o:*mut F){\n${w.waits ? 'let mut all=Vec::new();for i in 0..o as usize{all.push(Box::pin(one(&*e.add(i))));}together(all);' : 'for i in 0..o as usize{one(&*e.add(i));}'}\n}\n`;
  }
  shader() {
    const r = super.shader(), {bufs, room, stores} = this;
    return {...r, bufs, room, stores: stores || (this.kind === 'fragment' && bufs.some((b) => b.write)), size: this.kind === 'compute' ? [0, 1, 2].map((i) => this.main.a.workgroup_size?.[i] ?? 1) : r.size, apart: !room && !this.waits(this.main)};
  }
}

/* ------------------------------------------------------------------------------------------------------------- functions of WGSL */

/** What a texture function is asked for: the picture, its sampler and the other values. */
function asked(w, a, sampled = true) {
  const x = w.place(a[0]), s = sampled ? w.place(a[1]) : null, more = a.slice(sampled ? 2 : 1).map((e) => w.firm(w.ex(e)));
  if (!x.res) w.fail('a texture function without a picture', a[0]);
  return {x, t: x.t, tx: w.pair(x, s), more};
}
const float = (w, e) => w.turn(e.v[0], e.t.b, 'f');
/** The place in the picture, for the functions of shade.rs. */
function spot(w, q, uv, layer, off) {
  const {t} = q, v = uv.v.map((x) => put(x, 'f'));
  if (off) {
    if (!off.v.every(known)) w.fail('an offset that is not constant');
    q.tx = `&further(${q.tx},[${[0, 1, 2].map((i) => off.v[i]?.c ?? 0).join(',')}])`;
  }
  if (t.dim === '1D') v.push('k(0.5f32)');
  if (layer) v.push(put(float(w, layer), 'f'));
  return `&[${[0, 1, 2].map((i) => v[i] ?? 'zero()').join(',')}]`;
}
const result = (t, r) => (t.depth ? {t: FLOAT, v: [`${r}[0]`]} : {t: vec(t.k, 4), v: [0, 1, 2, 3].map((i) => `${r}[${i}]`)});
const sample = (how) => function (a) {
  const q = asked(this, a), {t, more} = q, uv = more.shift(), layer = t.list ? more.shift() : null;
  const first = how ? more.shift() : null, second = how === 'grad' ? more.shift() : null, at = spot(this, q, uv, layer, more[0]), {tx} = q, three = (e) => `&[${[0, 1, 2].map((i) => (e.v[i] === undefined ? 'zero()' : put(e.v[i], 'f'))).join(',')}]`;
  if (how === 'cmp') return {t: FLOAT, v: [this.let(`texc(${tx},${at},${put(first.v[0], 'f')},zero())`)]};
  if (how === 'grad') return result(t, this.let(`texg(${tx},${at},${three(first)},${three(second)},zero())`));
  if (how === 'level' || this.kind !== 'fragment') return result(t, this.let(`texl(${tx},${at},${how === 'level' ? put(float(this, first), 'f') : 'zero()'})`));
  return result(t, this.let(`tex(${tx},${at},${how === 'bias' ? put(first.v[0], 'f') : 'zero()'})`));
};
const gather = (cmp) => function (a) {
  const depth = this.place(a[0]).res && true, c = depth ? 0 : this.ex(a[0]).v[0].c, q = asked(this, depth ? a : a.slice(1)), {t, more} = q, uv = more.shift(), layer = t.list ? more.shift() : null, ref = cmp ? more.shift() : null, at = spot(this, q, uv, layer, more[0]), {tx} = q;
  const r = this.let(cmp ? `texp(${tx},${at},${put(ref.v[0], 'f')})` : `texq(${tx},${at},${c})`);
  return {t: vec(t.k, 4), v: [0, 1, 2, 3].map((i) => `${r}[${i}]`)};
};
/** x, y and the third number for whole texels */
const cell = (w, t, uv, layer) => {
  const v = uv.v.map((x) => put(x, 'i'));
  if (t.dim === '1D') v.push('zero()');
  if (layer) v.push(put(layer.v[0], 'i'));
  return [0, 1, 2].map((i) => v[i] ?? 'zero()').join(',');
};
/** Which numbers a format has. */
const has = (format) => (/^rgba|^bgra/.test(format) ? 4 : /^rgb|^rg11/.test(format) ? 3 : /^rg/.test(format) ? 2 : 1);
const about = (what) => function (a) {
  const {tx} = asked(this, [a[0]], false);
  return {t: UINT, v: [{s: `(${tx}).${what}`}]};
};
const atomic = (u, i = u) => function (a, n) {
  const p = this.whole(this.place(a[0])), {b} = p.t, v = a[1] ? put(this.fit(this.ex(a[1]), ONE[b], n).v[0], b) : 'zero()';
  if (!p.t.atomic) this.fail(`${n.name}() without something atomic`, n);
  if (this.kind !== 'compute') this.stores = true;
  return {t: ONE[b], v: [this.let(`ba::<${b === 'u' ? u : i}>(e,${p.root.slot},${this.word(p)},${this.m},${v})`)]};
};
const bits = (name, signed = name) => function (a) {
  const e = this.firm(this.ex(a[0]));
  return this.each(e.t, (x) => this.let(`${e.t.b === 'i' ? signed : name}(${put(x, e.t.b)})`), e);
};
const wait = function () {
  this.line('pause().await;');
  return {t: VOID, v: []};
};
const record = (name, ...fields) => ({name, b: 'r', n: fields.reduce((a, [, t]) => a + t.n, 0), fields: fields.map(([n, t], i) => ({name: n, t, at: fields.slice(0, i).reduce((a, [, q]) => a + q.n, 0)}))});
const MORE = {
  __proto__: null,
  textureSample: sample(''), textureSampleLevel: sample('level'), textureSampleBias: sample('bias'), textureSampleGrad: sample('grad'), textureSampleCompare: sample('cmp'), textureSampleCompareLevel: sample('cmp'), textureGather: gather(false), textureGatherCompare: gather(true),
  textureSampleBaseClampToEdge(a) {
    const q = asked(this, a), {tx, t, more} = q, z = this.let(`texs(${tx},zero())`), uv = more[0].v.map((x, i) => this.let(`clamp(${put(x, 'f')},div(k(0.5f32),itof(${z}[${i}])),div(sub(itof(${z}[${i}]),k(0.5f32)),itof(${z}[${i}])))`));
    return result(t, this.let(`texl(${tx},${spot(this, q, {v: uv})},zero())`));
  },
  textureLoad(a) {
    const {t, tx, more} = asked(this, a, false), uv = more.shift(), layer = t.list ? more.shift() : null, last = more[0] ? put(more[0].v[0], 'i') : 'zero()';
    if (t.multi) return result(t, this.let(`texm(${tx},${uv.v.map((x) => put(x, 'i')).join(',')},${last})`));
    return result(t, this.let(`texf(${tx},${cell(this, t, uv, layer)},${last})`));
  },
  textureStore(a, n) {
    const {t, tx, more} = asked(this, a, false), uv = more.shift(), layer = t.list ? more.shift() : null, v = this.fit(this.ex(a[a.length - 1]), vec(t.k, 4), n).v, k = has(t.format);
    if (!t.write) this.fail('this picture cannot be written to', n);
    if (this.kind !== 'compute') this.stores = true;
    this.line(`texw(${tx},${cell(this, t, uv, layer)},${this.m},&[${v.map((x, i) => (i < k ? put(x, t.k) : i === 3 ? (t.k === 'f' ? 'k(1f32)' : 'ki(1)') : 'zero()')).join(',')}]);`);
    return {t: VOID, v: []};
  },
  textureDimensions(a) {
    const {t, tx, more} = asked(this, a, false), r = this.let(`texs(${tx},${more[0] ? put(more[0].v[0], 'i') : 'zero()'})`), n = t.dim === '1D' ? 1 : t.dim === '3D' ? 3 : 2;
    return {t: vec('u', n), v: [0, 1, 2].slice(0, n).map((i) => `${r}[${i}]`)};
  },
  textureNumLayers: about('d'), textureNumLevels: about('levels'), textureNumSamples: about('samples'),
  arrayLength(a) {
    const p = this.whole(this.place(a[0]));
    return {t: UINT, v: [{s: `bl(e,${p.root.slot},${p.off},${stride(p.t) / 4})`}]};
  },
  atomicLoad: atomic(10), atomicAdd: atomic(0), atomicSub: atomic(1), atomicAnd: atomic(2), atomicOr: atomic(3), atomicXor: atomic(4), atomicMin: atomic(5, 7), atomicMax: atomic(6, 8), atomicExchange: atomic(9),
  atomicStore(a, n) {
    atomic(9).call(this, a, n);
    return {t: VOID, v: []};
  },
  atomicCompareExchangeWeak(a, n) {
    const p = this.whole(this.place(a[0])), {b} = p.t, [x, y] = a.slice(1).map((e) => put(this.fit(this.ex(e), ONE[b], n).v[0], b)), r = this.let(`bx(e,${p.root.slot},${this.word(p)},${this.m},${x},${y})`);
    if (this.kind !== 'compute') this.stores = true;
    return {t: record(`exchanged<${b}>`, ['old_value', ONE[b]], ['exchanged', BOOL]), v: [`${r}[0]`, `${r}[1]`]};
  },
  workgroupBarrier: wait, storageBarrier: wait, textureBarrier: wait,
  workgroupUniformLoad(a) {
    wait.call(this);
    const e = this.load(this.whole(this.place(a[0])));
    wait.call(this);
    return e;
  },
  select(a, n) {
    const [x, y] = this.meet(this.ex(a[0]), this.ex(a[1])).map((e) => (e.soft ? this.firm(e) : e)), c = this.ex(a[2]);
    if (x.t.name !== y.t.name) this.fail(`select(${x.t.name}, ${y.t.name})`, n);
    const b = base(x.t);
    return this.each(x.t, (p, q, m) => (known(m) ? (m.c ? q : p) : known(p) && known(q) && p.c === q.c ? p : this.let(`sel(${put(m, 'b')},${put(q, b)},${put(p, b)})`)), x, y, c);
  },
  saturate(a) {
    const e = this.firm(this.ex(a[0]), 'f');
    return this.each(e.t, (x) => (known(x) ? C(Math.min(Math.max(x.c, 0), 1)) : this.let(`clamp(${x},zero(),k(1f32))`)), e);
  },
  bitcast(a, n) {
    const e = this.firm(this.ex(a[0]));
    if (n.to.n !== e.t.n) this.fail('bitcast() into another size', n);
    return {t: n.to, v: e.v.map((x) => put(x, e.t.b))};
  },
  dot(a, n) {
    const [x, y] = this.meet(this.ex(a[0]), this.ex(a[1]));
    if (x.t.b === 'f') return BUILTIN.dot.call(this, [x, y], n);
    return {t: ONE[x.t.b], v: [x.v.map((p, i) => this.op('*', x.t.b, p, y.v[i])).reduce((p, q) => this.op('+', x.t.b, p, q))]};
  },
  fma(a) {
    const [x, y, z] = this.meet(...a.map((e) => this.ex(e)));
    return this.each(x.t, (p, q, r) => this.fma(p, q, r), x, y, z);
  },
  modf(a) {
    const e = this.firm(this.ex(a[0]), 'f'), w = this.f1('trunc', e, Math.trunc), f = super_('-', this, e, w);
    return {t: record(`modf${e.t.n}`, ['fract', e.t], ['whole', e.t]), v: [...f.v, ...w.v]};
  },
  frexp(a) {
    const e = this.firm(this.ex(a[0]), 'f'), all = e.v.map((x) => this.let(`frexp(${put(x, 'f')})`));
    return {t: record(`frexp${e.t.n}`, ['fract', e.t], ['exp', vec('i', e.t.n)]), v: [...all.map((r) => `${r}[0]`), ...all.map((r) => `${r}[1]`)]};
  },
  ldexp(a) {
    const x = this.firm(this.ex(a[0]), 'f'), y = this.firm(this.ex(a[1]), 'i');
    return this.each(x.t, (p, q) => this.let(`ldexp(${put(p, 'f')},${put(q, 'i')})`), x, y);
  },
  quantizeToF16(a) {
    const e = this.firm(this.ex(a[0]), 'f');
    return this.each(e.t, (x) => this.let(`half(unhalf(${put(x, 'f')}))`), e);
  },
  countOneBits: bits('ones'), countLeadingZeros: bits('lead'), countTrailingZeros: bits('trail'), reverseBits: bits('turned'), firstTrailingBit: bits('low'), firstLeadingBit: bits('high', 'shigh'),
  extractBits(a) {
    const e = this.firm(this.ex(a[0])), [o, c] = [1, 2].map((i) => put(this.firm(this.ex(a[i]), 'u').v[0], 'u')), at = this.let(`umin(${o},ki(32))`), n = this.let(`umin(${c},isub(ki(32),${at}))`), left = this.let(`isub(isub(ki(32),${at}),${n})`), right = this.let(`isub(ki(32),${n})`);
    // nothing is taken when nothing is asked for
    return this.each(e.t, (x) => this.let(`and(ine(${n},zero()),${e.t.b === 'u' ? 'ushr' : 'shr'}(shl(${put(x, e.t.b)},${left}),and(${right},ki(31))))`), e);
  },
  insertBits(a) {
    const [e, f] = this.meet(this.ex(a[0]), this.ex(a[1])), [o, c] = [2, 3].map((i) => put(this.firm(this.ex(a[i]), 'u').v[0], 'u')), at = this.let(`umin(${o},ki(32))`), n = this.let(`umin(${c},isub(ki(32),${at}))`), mask = this.let(`shl(and(ine(${n},zero()),ushr(ki(-1),and(isub(ki(32),${n}),ki(31)))),${at})`);
    return this.each(e.t, (x, y) => this.let(`or(andn(${mask},${put(x, e.t.b)}),and(${mask},shl(${put(y, e.t.b)},${at})))`), e, f);
  },
  ...Object.fromEntries([['unorm', 0, 255], ['snorm', -1, 127]].flatMap(([k, lo, max]) => [[`pack4x8${k}`, function (a) {
    const e = this.firm(this.ex(a[0]), 'f');
    return {t: UINT, v: [e.v.map((x, i) => this.let(`shli::<${8 * i}>(and(ftoi(floor(fma(clamp(${put(x, 'f')},k(${lo}f32),k(1f32)),k(${max}f32),k(0.5f32)))),ki(255)))`)).reduce((p, q) => this.let(`or(${p},${q})`))]};
  }], [`unpack4x8${k}`, function (a) {
    const x = put(this.firm(this.ex(a[0]), 'u').v[0], 'u');
    return {t: vec('f', 4), v: [0, 1, 2, 3].map((i) => this.let(lo ? `max(mul(itof(shri::<24>(shli::<${24 - 8 * i}>(${x}))),k(${real(1 / 127)})),k(-1f32))` : `mul(itof(and(ushri::<${8 * i}>(${x}),ki(255))),k(${real(1 / 255)}))`))};
  }]])),
  ...Object.fromEntries([['pack4xI8'], ['pack4xU8']].map(([k]) => [k, function (a) {
    const e = this.firm(this.ex(a[0]), k === 'pack4xI8' ? 'i' : 'u');
    return {t: UINT, v: [e.v.map((x, i) => this.let(`shli::<${8 * i}>(and(${put(x, e.t.b)},ki(255)))`)).reduce((p, q) => this.let(`or(${p},${q})`))]};
  }])),
  unpack4xU8(a) {
    const x = put(this.firm(this.ex(a[0]), 'u').v[0], 'u');
    return {t: vec('u', 4), v: [0, 1, 2, 3].map((i) => this.let(`and(ushri::<${8 * i}>(${x}),ki(255))`))};
  },
  unpack4xI8(a) {
    const x = put(this.firm(this.ex(a[0]), 'u').v[0], 'u');
    return {t: vec('i', 4), v: [0, 1, 2, 3].map((i) => this.let(`shri::<24>(shli::<${24 - 8 * i}>(${x}))`))};
  },
};
const super_ = (op, w, x, y) => w.binary(op, x, y);

/** The functions that something can begin with: [{name, kind}]. */
export const starts = (reader) => reader.functions.flatMap((f) => ['vertex', 'fragment', 'compute'].filter((k) => f.a[k]).map((kind) => ({name: f.name, kind})));
/** A shader (`kind` is vertex, fragment or compute) as Rust, with what it wants and gives. */
export function wgsl(source, kind, start, given) {
  const reader = new Reader(source, given), name = start ?? starts(reader).find((s) => s.kind === kind)?.name;
  return new Shader(reader, kind, name).shader();
}
