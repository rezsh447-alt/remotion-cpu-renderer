/** WebGPU without a graphics card or a browser. What a film asks for goes into the same list as WebGL's drawing (see gl.mjs), and the processor goes
 *  through it: native/gl.rs, with the shaders of wgsl.mjs. */
import {OPS, packed, Tape} from './gl.mjs';
import {Reader, starts, wgsl} from './wgsl.mjs';

const {IMAGE, UPLOAD, BUFFER, SUB, FREE, DROP, PROGRAM, TARGET, CLEAR, WIPE, BLIT, FORGET, DRAW, MOVE, EXTRA, DISPATCH, SAVE, SWAP, LOAD, ALIAS} = OPS;
const flags = (names) => Object.freeze(Object.fromEntries(names.split(' ').map((n, i) => [n, 1 << i])));
export const GPUBufferUsage = flags('MAP_READ MAP_WRITE COPY_SRC COPY_DST INDEX VERTEX UNIFORM STORAGE INDIRECT QUERY_RESOLVE'), GPUTextureUsage = flags('COPY_SRC COPY_DST TEXTURE_BINDING STORAGE_BINDING RENDER_ATTACHMENT TRANSIENT_ATTACHMENT'), GPUShaderStage = flags('VERTEX FRAGMENT COMPUTE'), GPUMapMode = flags('READ WRITE'), GPUColorWrite = {...flags('RED GREEN BLUE ALPHA'), ALL: 15};

/* formats: how they are kept, how their pixels lie in memory (format, kind, bytes), and whether they are whole numbers (1: signed, 2: not) */
const FORMATS = new Map(), [R, RG, RGB, RGBA, BGRA, RI, RGI, RGBAI, DEPTH] = [0x1903, 0x8227, 0x1907, 0x1908, 0x80e1, 0x8d94, 0x8228, 0x8d99, 0x1902], [I8, U8, I16, U16, I32, U32, F32, F16] = [0x1400, 0x1401, 0x1402, 0x1403, 0x1404, 0x1405, 0x1406, 0x140b];
for (const [names, f, fi, n] of [['r', R, RI, 1], ['rg', RG, RGI, 2], ['rgba', RGBA, RGBAI, 4]]) for (const [k, kind, size, whole, ...inner] of [['8unorm', U8, 1, 0, 0x8229, 0x822b, 0x8058], ['8snorm', I8, 1, 0, 0x8f94, 0x8f95, 0x8f97], ['8uint', U8, 1, 2, 0x8232, 0x8238, 0x8d7c], ['8sint', I8, 1, 1, 0x8231, 0x8237, 0x8d8e], ['16uint', U16, 2, 2, 0x8234, 0x823a, 0x8d76], ['16sint', I16, 2, 1, 0x8233, 0x8239, 0x8d88], ['16float', F16, 2, 0, 0x822d, 0x822f, 0x881a], ['32uint', U32, 4, 2, 0x8236, 0x823c, 0x8d70], ['32sint', I32, 4, 1, 0x8235, 0x823b, 0x8d82], ['32float', F32, 4, 0, 0x822e, 0x8230, 0x8814]]) FORMATS.set(names + k, {inner: inner[n >> 1], format: whole ? fi : f, kind, bytes: n * size, whole});
for (const [name, inner, format, kind, bytes, whole = 0] of [['rgba8unorm-srgb', 0x8c43, RGBA, U8, 4], ['bgra8unorm', 0x8058, BGRA, U8, 4], ['bgra8unorm-srgb', 0x8c43, BGRA, U8, 4], ['rgb9e5ufloat', 0x8c3d, RGB, 0x8c3e, 4], ['rgb10a2unorm', 0x8059, RGBA, 0x8368, 4], ['rgb10a2uint', 0x906f, RGBAI, 0x8368, 4, 2], ['rg11b10ufloat', 0x8c3a, RGB, 0x8c3b, 4],
  ['stencil8', 0x88f0, 0, 0, 1], ['depth16unorm', 0x81a5, DEPTH, U16, 2], ['depth24plus', 0x81a6, DEPTH, F32, 4], ['depth24plus-stencil8', 0x88f0, DEPTH, F32, 4], ['depth32float', 0x8cac, DEPTH, F32, 4], ['depth32float-stencil8', 0x8cad, DEPTH, F32, 4]]) FORMATS.set(name, {inner, format, kind, bytes, whole});
const pressed = (name, number) => {
  const q = packed.get(number);
  FORMATS.set(name, {...q, bytes: q.each, block: q.bytes, kind: q.type, whole: 0, number, size: [q.w, q.h]});
};
for (const [name, number] of [['bc1-rgba-unorm', 0x83f1], ['bc1-rgba-unorm-srgb', 0x8c4d], ['bc2-rgba-unorm', 0x83f2], ['bc2-rgba-unorm-srgb', 0x8c4e], ['bc3-rgba-unorm', 0x83f3], ['bc3-rgba-unorm-srgb', 0x8c4f], ['bc4-r-unorm', 0x8dbb], ['bc4-r-snorm', 0x8dbc], ['bc5-rg-unorm', 0x8dbd], ['bc5-rg-snorm', 0x8dbe], ['bc6h-rgb-float', 0x8e8e], ['bc6h-rgb-ufloat', 0x8e8f], ['bc7-rgba-unorm', 0x8e8c], ['bc7-rgba-unorm-srgb', 0x8e8d], ['eac-r11unorm', 0x9270], ['eac-r11snorm', 0x9271], ['eac-rg11unorm', 0x9272], ['eac-rg11snorm', 0x9273], ['etc2-rgb8unorm', 0x9274], ['etc2-rgb8unorm-srgb', 0x9275], ['etc2-rgb8a1unorm', 0x9276], ['etc2-rgb8a1unorm-srgb', 0x9277], ['etc2-rgba8unorm', 0x9278], ['etc2-rgba8unorm-srgb', 0x9279]]) pressed(name, number);
for (const [f, q] of packed) if (q.ext === 'WEBGL_compressed_texture_astc') pressed(`astc-${q.w}x${q.h}-unorm${f >= 0x93d0 ? '-srgb' : ''}`, f);
const list = (o) => new Map(Object.entries(o)), pick = (map, name, what) => map.get(name) ?? wrong(`${what} '${name}'`);
const COMPARE = list({never: 0x200, less: 0x201, equal: 0x202, 'less-equal': 0x203, greater: 0x204, 'not-equal': 0x205, 'greater-equal': 0x206, always: 0x207}), WRAP = list({repeat: 0x2901, 'mirror-repeat': 0x8370, 'clamp-to-edge': 0x812f});
const FACTOR = list({zero: 0, one: 1, src: 0x300, 'one-minus-src': 0x301, 'src-alpha': 0x302, 'one-minus-src-alpha': 0x303, 'dst-alpha': 0x304, 'one-minus-dst-alpha': 0x305, dst: 0x306, 'one-minus-dst': 0x307, 'src-alpha-saturated': 0x308, constant: 0x8001, 'one-minus-constant': 0x8002}), BLEND = list({add: 0x8006, min: 0x8007, max: 0x8008, subtract: 0x800a, 'reverse-subtract': 0x800b});
const KEEP = list({keep: 0x1e00, zero: 0, replace: 0x1e01, invert: 0x150a, 'increment-clamp': 0x1e02, 'decrement-clamp': 0x1e03, 'increment-wrap': 0x8507, 'decrement-wrap': 0x8508}), MODE = list({'point-list': 0, 'line-list': 1, 'line-strip': 3, 'triangle-list': 4, 'triangle-strip': 5}), DIM = {'1d': 0, '2d': 0, cube: 1, '3d': 2, '2d-array': 3};
/** The kinds of numbers for vertices: [kind, how many, spread from 0 or -1 to 1, whole, bytes]. */
const PINS = new Map([['unorm10-10-10-2', [0x8368, 4, 1, 0]]]);
for (const [k, kind, norm, whole] of [['uint8', U8, 0, 1], ['sint8', I8, 0, 1], ['unorm8', U8, 1, 0], ['snorm8', I8, 1, 0], ['uint16', U16, 0, 1], ['sint16', I16, 0, 1], ['unorm16', U16, 1, 0], ['snorm16', I16, 1, 0], ['float16', F16, 0, 0], ['float32', F32, 0, 0], ['uint32', U32, 0, 1], ['sint32', I32, 0, 1]]) for (const n of [1, 2, 3, 4]) PINS.set(n > 1 ? `${k}x${n}` : k, [kind, n, norm, whole]);
/** Something that is not drawn here: a browser has to. */
class Lack extends Error {}
const wrong = (what) => { throw new Lack(what); };
const size3 = (s) => (typeof s === 'number' ? [s, 1, 1] : Array.isArray(s) || ArrayBuffer.isView(s) || s?.[Symbol.iterator] ? [...s, 1, 1].slice(0, 3) : [s.width, s.height ?? 1, s.depthOrArrayLayers ?? 1]);
const place3 = (s) => (!s ? [0, 0, 0] : s[Symbol.iterator] ? [...s, 0, 0, 0].slice(0, 3) : [s.x ?? 0, s.y ?? 0, s.z ?? 0]), color = (c) => (!c ? [0, 0, 0, 0] : c[Symbol.iterator] ? [...c] : [c.r, c.g, c.b, c.a]);
const bytesOf = (d) => (ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new Uint8Array(d)), F = new Float32Array(1), I = new Int32Array(F.buffer), bits = (v) => ((F[0] = v), I[0]);

/* --------------------------------------------------------------------------------------------------------- what a device hands out */

class Thing {
  constructor(device, d = {}) {
    Object.defineProperty(this, 'device_', {value: device});
    this.label = d?.label ?? '';
  }
  /** Notes that a browser has to draw this film. */
  miss(what) { this.device_.tape.lack(`WebGPU: ${what}`); }
}
class GPUBuffer extends Thing {
  constructor(device, d) {
    super(device, d);
    Object.assign(this, {id: ++device.tape.ids, size: Number(d.size), usage: d.usage, mapState: 'unmapped', maps: []});
    device.tape.emit(BUFFER, this.id, this.size, 0, -1, 0);
    if (d.mappedAtCreation) Object.assign(this, {mapState: 'mapped', fresh: true, write: true});
  }
  async mapAsync(mode, at = 0, size = this.size - at) {
    this.mapState = 'pending';
    await null;
    Object.assign(this, {mapState: 'mapped', fresh: false, write: mode === GPUMapMode.WRITE});
  }
  getMappedRange(at = 0, size = this.size - at) {
    if (this.mapState !== 'mapped') throw new DOMException('The buffer is not mapped.', 'OperationError');
    const data = new ArrayBuffer(size);
    if (!this.fresh) this.device_.tape.peek(this.id, at, new Uint8Array(data));
    this.maps.push([at, data]);
    return data;
  }
  unmap() {
    const {tape} = this.device_;
    if (this.write) for (const [at, data] of this.maps) tape.emit(SUB, this.id, at, tape.blob(data));
    Object.assign(this, {mapState: 'unmapped', maps: []});
  }
  destroy() {
    if (!this.gone) this.device_.tape.emit(DROP, this.id);
    this.gone = true;
  }
}
class GPUTexture extends Thing {
  constructor(device, d) {
    super(device, d);
    const [width, height, depthOrArrayLayers] = size3(d.size);
    Object.assign(this, {id: ++device.tape.ids, width, height, depthOrArrayLayers, mipLevelCount: d.mipLevelCount ?? 1, sampleCount: d.sampleCount ?? 1, dimension: d.dimension ?? '2d', format: d.format, usage: d.usage, f: pick(FORMATS, d.format, 'a texture of the format'), alias: new Map()});
    this.make();
  }
  make() { this.device_.tape.emit(IMAGE, this.id, this.dimension === '3d' ? 2 : this.depthOrArrayLayers > 1 ? 3 : 0, this.f.inner, this.width, this.height, this.depthOrArrayLayers, this.mipLevelCount, this.sampleCount > 1 ? this.sampleCount : 0, 0); }
  createView(d) { return this.device_.made(GPUTextureView, {...d, texture: this}); }
  /** Its number when it is seen as another format. */
  as(format) {
    const inner = pick(FORMATS, format, 'a view of the format').inner;
    if (inner === this.f.inner) return this.id;
    if (!this.alias.has(inner)) {
      this.alias.set(inner, ++this.device_.tape.ids);
      this.device_.tape.emit(ALIAS, this.alias.get(inner), this.id, inner);
    }
    return this.alias.get(inner);
  }
  destroy() {
    if (!this.gone) for (const id of [this.id, ...this.alias.values()]) this.device_.tape.emit(FREE, id);
    this.gone = true;
  }
}
class GPUTextureView extends Thing {
  constructor(device, d) {
    super(device, d);
    const {texture: t} = d, first = d.baseMipLevel ?? 0, layer = d.baseArrayLayer ?? 0, dim = d.dimension ?? (t.dimension === '2d' && t.depthOrArrayLayers > 1 ? '2d-array' : t.dimension), stacked = t.dimension === '3d' ? 1 : t.depthOrArrayLayers;
    Object.assign(this, {t, dim, first, layer, format: d.format && FORMATS.get(d.format)?.format !== DEPTH ? d.format : t.format, last: Math.min(t.mipLevelCount, first + (d.mipLevelCount ?? t.mipLevelCount)) - 1, layers: d.arrayLayerCount ?? (dim === 'cube' ? 6 : dim === '2d' ? 1 : stacked - layer)});
    if (!(dim in DIM)) wrong(`a texture view '${dim}'`);
    if (d.aspect === 'stencil-only') wrong('the stencil as a texture');
  }
  get size() { return [Math.max(1, this.t.width >> this.first), Math.max(1, this.t.height >> this.first)]; }
}
class GPUSampler extends Thing {
  constructor(device, d = {}) {
    super(device, d);
    const [min, mip] = [d.minFilter === 'linear', d.mipmapFilter === 'linear'];
    this.set = [WRAP.get(d.addressModeU ?? 'clamp-to-edge'), WRAP.get(d.addressModeV ?? 'clamp-to-edge'), WRAP.get(d.addressModeW ?? 'clamp-to-edge'), 0x2700 + min + 2 * mip, d.magFilter === 'linear' ? 0x2601 : 0x2600, d.compare ? 0x884e : 0, d.compare ? pick(COMPARE, d.compare, 'the comparison') : 0, bits(d.lodMinClamp ?? 0), bits(d.lodMaxClamp ?? 32)];
    this.aniso = bits(d.maxAnisotropy ?? 1);
  }
}
const PLAIN = [0x812f, 0x812f, 0x812f, 0x2700, 0x2600, 0, 0, bits(-1000), bits(1000)], ONE = bits(1);
class GPUBindGroupLayout extends Thing {
  constructor(device, d) {
    super(device, d);
    /** The buffers whose place is told only when they are used, in the order of their numbers. */
    this.moved = d ? [...d.entries].filter((e) => e.buffer?.hasDynamicOffset).map((e) => e.binding).sort((a, b) => a - b) : [];
  }
}
class GPUBindGroup extends Thing {
  constructor(device, d) {
    super(device, d);
    this.moved = d.layout.moved;
    this.at = new Map([...d.entries].map(({binding, resource: r}) => [binding, r instanceof GPUBuffer ? {buffer: r, offset: 0, size: r.size} : r?.buffer ? {buffer: r.buffer, offset: r.offset ?? 0, size: r.size ?? r.buffer.size - (r.offset ?? 0)} : r instanceof GPUTexture ? r.createView() : r]));
  }
}
class GPUPipelineLayout extends Thing {}
class GPUExternalTexture extends Thing {}
class GPUQuerySet extends Thing {
  constructor(device, d) {
    super(device, d);
    Object.assign(this, {type: d.type, count: d.count});
  }
  destroy() {}
}
/** Shaders that were read before, by their text. */
const read = new Map();
class GPUShaderModule extends Thing {
  constructor(device, d) {
    super(device, d);
    this.code = String(d.code);
  }
  /** One of its functions as Rust. */
  made(kind, name, given = {}) {
    const key = JSON.stringify([kind, name, given, this.code]);
    let r = read.get(key);
    if (!r) {
      try {
        r = wgsl(this.code, kind, name, given);
      } catch (e) {
        if (!e.glsl) throw e;
        r = {error: e.message};
      }
      read.set(key, r);
    }
    if (r.error) wrong(`a shader (${r.error})`);
    return r;
  }
  async getCompilationInfo() {
    try {
      starts(new Reader(this.code));
      return {messages: []};
    } catch (e) {
      if (!e.glsl) throw e;
      return {messages: []};
    }
  }
}
class Pipeline extends Thing {
  constructor(device, d) {
    super(device, d);
    this.layouts = d.layout === 'auto' || !d.layout ? [] : d.layout.list;
  }
  getBindGroupLayout(i) { return (this.layouts[i] ??= new GPUBindGroupLayout(this.device_)); }
}
class GPUComputePipeline extends Pipeline {
  constructor(device, d) {
    super(device, d);
    const {module, entryPoint, constants} = d.compute;
    this.made = module.made('compute', entryPoint, constants);
    this.lib = device.tape.native.lib(this.made.rust);
  }
}
class GPURenderPipeline extends Pipeline {
  constructor(device, d) {
    super(device, d);
    const {tape} = device, {vertex, fragment, primitive = {}, depthStencil: ds, multisample = {}} = d, v = vertex.module.made('vertex', vertex.entryPoint, vertex.constants), f = fragment ? fragment.module.made('fragment', fragment.entryPoint, fragment.constants) : null;
    if (primitive.unclippedDepth) wrong('depth that is not cut off');
    // where the second shader finds what the first one gives
    const map = [];
    for (const i of f?.ins ?? []) {
      const o = v.outs.find((q) => q.name === i.name);
      for (let k = 0; k < i.n; k++) map.push(o && k < o.n ? o.at + k : -1, +i.flat);
    }
    this.id = ++tape.ids;
    tape.emit(PROGRAM, this.id, tape.native.lib(v.rust), f ? tape.native.lib(f.rust) : 0, -1, 0, 0, v.samplers.length, f?.samplers.length ?? 0, +!!f?.kills, +!!f?.depth, 0, 0, f?.colors.length ?? 0, ...(f?.colors ?? []).flatMap((c) => [c.location, +(c.b !== 'f')]), map.length / 2, ...map);
    Object.assign(this, {v, f, mode: pick(MODE, primitive.topology ?? 'triangle-list', 'the topology'), shaders: f ? [v, f] : [v], pins: []});
    [...(vertex.buffers ?? [])].forEach((b, slot) => {
      for (const a of b?.attributes ?? []) for (const i of v.ins) if (i.location === a.shaderLocation) {
        const [kind, n, norm, whole] = PINS.get(a.format) ?? wrong(`vertices of the format '${a.format}'`), each = b.stepMode === 'instance';
        this.pins.push({slot, offset: a.offset, head: [i.location, i.at, i.n], how: [kind, n, norm, b.arrayStride || 1 << 30], tail: [each ? 1 : 0, whole], still: !b.arrayStride});
      }
    });
    const targets = [...(fragment?.targets ?? [])], masks = targets.map((t) => (t ? t.writeMask ?? 15 : 0)), side = (s = {}) => ({func: pick(COMPARE, s.compare ?? 'always', 'the comparison'), ops: [s.failOp, s.depthFailOp, s.passOp].map((o) => KEEP.get(o ?? 'keep'))}), [front, back] = [side(ds?.stencilFront), side(ds?.stencilBack)];
    this.mix = targets.map((t, i) => {
      const {color: c, alpha: a} = t?.blend ?? {}, of = (q) => (q.operation === 'min' || q.operation === 'max' ? [1, 1] : [pick(FACTOR, q.srcFactor ?? 'one', 'the blending'), pick(FACTOR, q.dstFactor ?? 'zero', 'the blending')]);
      return t?.blend ? {on: 1, eq: [BLEND.get(c.operation ?? 'add'), BLEND.get(a.operation ?? 'add')], how: [...of(c), ...of(a)], mask: masks[i]} : {on: 0, eq: [0x8006, 0x8006], how: [1, 0, 1, 0], mask: masks[i]};
    });
    const marks = [front, back].some((s) => s.func !== 0x207 || s.ops.some((o) => o !== 0x1e00));
    this.bits = (+(primitive.cullMode === 'front' || primitive.cullMode === 'back') << 1) | (+!!ds?.format && 4) | (+!!ds?.depthWriteEnabled << 3) | (+!!(ds?.depthBias || ds?.depthBiasSlopeScale) << 4) | (+!!multisample.alphaToCoverageEnabled << 5) | (+marks << 6) | (masks.reduce((a, b) => a | b, 0) << 8) | (+(primitive.frontFace !== 'cw') << 12) | ((primitive.cullMode === 'front' ? 1 : 2) << 13) | (3 << 16);
    if (this.mix.length === 1 && this.mix[0].on) this.bits |= 1;
    this.depth = pick(COMPARE, ds?.depthCompare ?? 'always', 'the comparison');
    this.offset = [ds?.depthBiasSlopeScale ?? 0, ds?.depthBias ?? 0];
    this.sides = [front, back].map((s) => [s.func, 0, ds?.stencilReadMask ?? -1, ds?.stencilWriteMask ?? -1, ...s.ops]);
  }
}

/* ---------------------------------------------------------------------------------------------------------------------- commands */

/** What shaders are given: the memory and the pictures that a pipeline's groups hold. */
class Uses {
  constructor(state, shaders) {
    this.bufs = [];
    this.views = [];
    this.pics = [];
    const get = ({name, group, binding}) => {
      const g = state.groups[group], r = g?.g.at.get(binding);
      if (!r) wrong(`nothing is bound for '${name}'`);
      return [r, g];
    };
    for (const m of shaders) {
      for (const b of m.bufs) {
        const [r, g] = get(b), i = g.g.moved.indexOf(b.binding);
        this.bufs.push(r.buffer.id, r.offset + (i < 0 ? 0 : g.offsets[i] ?? 0), r.size, +b.write);
      }
      for (const {tex, samp} of m.samplers) {
        const [q] = get(tex), v = q instanceof GPUExternalTexture ? q.view : q, s = samp ? get(samp)[0] : null, srgb = +(FORMATS.get(v.format).inner === 0x8c43);
        this.views.push(DIM[v.dim], v.layer, v.layers, srgb);
        this.pics.push(v.t.id, ...(s?.set ?? PLAIN), v.first, v.last, s?.aniso ?? ONE);
      }
    }
  }
}
const start = () => ({pipeline: null, groups: [], slots: [], index: null, tint: [0, 0, 0, 0], ref: 0});
/** The commands that passes and bundles have alike. They are kept as functions, for the time when they are handed in. */
class Commands extends Thing {
  constructor(device, d, to) {
    super(device, d);
    Object.defineProperty(this, 'to', {value: to});
  }
  setPipeline(p) { this.to.push((s) => (s.pipeline = p)); }
  setBindGroup(i, g, offsets = [], from, n) {
    const all = from === undefined ? [...offsets] : [...offsets.slice(from, from + n)];
    this.to.push((s) => (s.groups[i] = g && {g, offsets: all}));
  }
  setImmediates() { this.miss('immediate data'); }
  pushDebugGroup() {}
  popDebugGroup() {}
  insertDebugMarker() {}
}
class Drawing extends Commands {
  setVertexBuffer(i, b, at = 0, size) { this.to.push((s) => (s.slots[i] = b && {b, at, size})); }
  setIndexBuffer(b, format, at = 0, size) { this.to.push((s) => (s.index = {b, kind: format === 'uint16' ? U16 : U32, at, size})); }
  draw(count, times = 1, first = 0, copy = 0) { this.to.push((s) => this.device_.tape.draw(s, first, count, 0, times, copy, false)); }
  drawIndexed(count, times = 1, first = 0, base = 0, copy = 0) { this.to.push((s) => this.device_.tape.draw(s, first, count, base, times, copy, true)); }
  drawIndirect(b, at = 0) {
    this.to.push((s) => {
      const [count, times, first, copy] = this.device_.tape.peek(b.id, at, new Uint32Array(4));
      this.device_.tape.draw(s, first, count, 0, times, copy, false);
    });
  }
  drawIndexedIndirect(b, at = 0) {
    this.to.push((s) => {
      const [count, times, first, base, copy] = this.device_.tape.peek(b.id, at, new Uint32Array(5));
      this.device_.tape.draw(s, first, count, base | 0, times, copy, true);
    });
  }
}
class GPURenderPassEncoder extends Drawing {
  setViewport(x, y, w, h, near, far) { this.to.push((s) => Object.assign(s, {view: [x, y, w, h].map(Math.round), near, far})); }
  setScissorRect(...box) { this.to.push((s) => (s.scissor = box)); }
  setBlendConstant(c) {
    const tint = color(c);
    this.to.push((s) => (s.tint = tint));
  }
  setStencilReference(n) { this.to.push((s) => (s.ref = n)); }
  executeBundles(all) {
    const list = [...all];
    this.to.push((s) => {
      for (const b of list) {
        const own = {...s, ...start(), tint: s.tint, ref: s.ref};
        for (const f of b.list) f(own);
      }
      Object.assign(s, {pipeline: null, groups: [], slots: [], index: null});
    });
  }
  beginOcclusionQuery() { this.miss('questions about what is hidden'); }
  endOcclusionQuery() {}
  end() { this.stop?.(); }
}
class GPUComputePassEncoder extends Commands {
  dispatchWorkgroups(x, y = 1, z = 1) { this.to.push((s) => this.device_.tape.compute(s, x, y, z)); }
  dispatchWorkgroupsIndirect(b, at = 0) { this.to.push((s) => this.device_.tape.compute(s, ...this.device_.tape.peek(b.id, at, new Uint32Array(3)))); }
  end() {}
}
class GPURenderBundle extends Thing {}
class GPURenderBundleEncoder extends Drawing {
  constructor(device, d) { super(device, d, []); }
  finish(d) { return Object.assign(new GPURenderBundle(this.device_, d), {list: this.to}); }
}
class GPUCommandBuffer extends Thing {}
class GPUCommandEncoder extends Thing {
  constructor(device, d) {
    super(device, d);
    this.list = [];
  }
  finish(d) { return Object.assign(new GPUCommandBuffer(this.device_, d), {list: this.list}); }
  beginRenderPass(d) {
    const {tape} = this.device_, {list} = this, colors = [...d.colorAttachments].map((c) => c && {...c, view: seen(c.view), into: c.resolveTarget && seen(c.resolveTarget), value: color(c.clearValue)}), ds = d.depthStencilAttachment && {...d.depthStencilAttachment, view: seen(d.depthStencilAttachment.view)}, pass = new GPURenderPassEncoder(this.device_, d, []), {to} = pass;
    list.push(() => {
      const s = start();
      tape.begin(s, colors, ds);
      for (const f of to) f(s);
      tape.finish(colors, ds);
    });
    return pass;
  }
  beginComputePass(d) {
    const pass = new GPUComputePassEncoder(this.device_, d, []), {to} = pass;
    this.list.push(() => {
      const s = start();
      for (const f of to) f(s);
    });
    return pass;
  }
  copyBufferToBuffer(a, ...more) {
    const [from, b, to, size] = typeof more[0] === 'number' ? more : [0, more[0], 0, more[1]], n = size ?? Math.min(a.size - from, b.size - to);
    if (n) this.list.push(() => this.device_.tape.emit(MOVE, a.id, b.id, from, to, n));
  }
  clearBuffer(b, at = 0, size = b.size - at) { this.list.push(() => this.device_.tape.emit(SUB, b.id, at, this.device_.tape.blob(new Uint8Array(size)))); }
  // whoever asks may use the objects for something else before the commands are handed in
  copyBufferToTexture(from_, to_, size) {
    const from = {...from_}, to = {...to_};
    const [w, h, d] = size3(size), [x, y, z] = place3(to.origin), {tape} = this.device_, {f, id} = to.texture, {offset = 0, buffer} = from;
    this.list.push(() => {
      if (f.number) return tape.unpack(to, [x, y, z], [w, h, d], tape.peek(buffer.id, offset, new Uint8Array(buffer.size - offset)), from);
      if (!f.format || to.aspect === 'stencil-only') wrong('a stencil that is written to');
      const row = from.bytesPerRow ?? w * f.bytes;
      return w && h && d && tape.emit(LOAD, id, to.mipLevel ?? 0, x, y, z, w, h, d, f.format, f.kind, buffer.id, offset, row, from.rowsPerImage ?? h);
    });
  }
  copyTextureToBuffer(from_, to_, size) {
    const from = {...from_}, to = {...to_};
    const [w, h, d] = size3(size), [x, y, z] = place3(from.origin), {tape} = this.device_, {f, id} = from.texture;
    if (!f.format || f.number || from.aspect === 'stencil-only') this.miss(`a texture of the format '${from.texture.format}' that is read`);
    else this.list.push(() => tape.emit(SAVE, id, from.mipLevel ?? 0, x, y, z, w, h, d, f.format, f.kind, to.buffer.id, to.offset ?? 0, to.bytesPerRow ?? w * f.bytes, to.rowsPerImage ?? h));
  }
  copyTextureToTexture(from_, to_, size) {
    const from = {...from_}, to = {...to_};
    const [w, h, d] = size3(size), a = place3(from.origin), b = place3(to.origin), [m, n] = [from.mipLevel ?? 0, to.mipLevel ?? 0], room = (t, l, o) => [Math.max(1, t.width >> l) - o[0], Math.max(1, t.height >> l) - o[1]], [p, q] = [room(from.texture, m, a), room(to.texture, n, b)];
    this.list.push(() => this.device_.tape.emit(SWAP, from.texture.id, m, ...a, to.texture.id, n, ...b, Math.min(w, p[0], q[0]), Math.min(h, p[1], q[1]), d));
  }
  resolveQuerySet(q, from, n, b, at) { this.clearBuffer(b, at, 8 * n); }
  writeTimestamp() {}
  pushDebugGroup() {}
  popDebugGroup() {}
  insertDebugMarker() {}
}
const seen = (v) => (v instanceof GPUTexture ? v.createView() : v);
class GPUQueue extends Thing {
  /** Does something now, in the list of its device. */
  now(work) {
    try {
      work(this.device_.tape);
    } catch (e) {
      if (!(e instanceof Lack)) throw e;
      this.device_.tape.lack(`WebGPU: ${e.message}`);
    }
  }
  submit(all) {
    this.now((tape) => {
      for (const c of all) for (const f of c.list) f();
      if (tape.heavy > 2 ** 28) tape.run();
    });
  }
  async onSubmittedWorkDone() {}
  writeBuffer(b, at, data, from = 0, size) {
    const step = data.BYTES_PER_ELEMENT ?? 1, d = bytesOf(data), {tape} = this.device_, part = d.subarray(from * step, size === undefined ? undefined : (from + size) * step);
    if (part.length) tape.emit(SUB, b.id, at, tape.blob(part));
  }
  writeTexture(to, data, how, size) {
    const [w, h, d] = size3(size), at = place3(to.origin), {f, id} = to.texture;
    if (!w || !h || !d) return;
    this.now((tape) => {
      let bytes = bytesOf(data).subarray(how.offset ?? 0), row = how.bytesPerRow ?? w * f.bytes;
      if (f.number) return tape.unpack(to, at, [w, h, d], bytes, how);
      if (!f.format || to.aspect === 'stencil-only') wrong('a stencil that is written to');
      if (row % f.bytes) {
        // rows that do not end with a pixel are put together
        const high = how.rowsPerImage ?? h, out = new Uint8Array(w * h * d * f.bytes);
        for (let i = 0; i < h * d; i++) out.set(bytes.subarray((Math.floor(i / h) * high + (i % h)) * row, (Math.floor(i / h) * high + (i % h)) * row + w * f.bytes), i * w * f.bytes);
        return tape.put(id, to.mipLevel ?? 0, at, [w, h, d], f, w, h, out);
      }
      return tape.put(id, to.mipLevel ?? 0, at, [w, h, d], f, row / f.bytes, how.rowsPerImage ?? h, bytes);
    });
  }
  copyExternalImageToTexture(from, to, size) {
    const [w, h] = size3(size), [x, y, z] = place3(to.origin), {tape} = this.device_, p = tape.pixels(from.source), [u, v] = place3(from.origin), {f, id} = to.texture;
    if (!p || !w || !h) return;
    // the pixels of an ImageBitmap are multiplied by their transparency already, as a rule
    const flip = +!!from.flipY, times = +(!!to.premultipliedAlpha && !p.flat);
    tape.emit(UPLOAD, id, to.mipLevel ?? 0, x, y, z, w, h, 1, f.format, f.kind, p.w, 0, u, v, 0, 1, flip, times, 1, tape.blob(p.data));
  }
}

/** The list of a device, with what all its commands need. */
class Work extends Tape {
  constructor(tools) {
    super('WebGPU', tools);
    this.pixels = tools.pixels;
  }
  /** What lies in a buffer after everything that was asked for. */
  peek(id, at, to) {
    this.run();
    if (!this.closed) this.safely(() => this.native.peek(this.me, id, at, new Uint8Array(to.buffer, to.byteOffset, to.byteLength)));
    return to;
  }
  put(id, level, at, size, f, row, high, data) { this.emit(UPLOAD, id, level, ...at, ...size, f.format, f.kind, row, high, 0, 0, 0, 1, 0, 0, 0, this.blob(data)); }
  /** Blocks of a compressed texture. */
  unpack(to, at, [w, h, d], bytes, how) {
    const {f, id} = to.texture, [bw, bh] = f.size, [nx, ny] = [Math.ceil(w / bw), Math.ceil(h / bh)], row = how.bytesPerRow ?? nx * f.block, high = how.rowsPerImage ?? ny, level = to.mipLevel ?? 0;
    // the last blocks reach over the edge of small levels
    const [lw, lh] = [Math.min(w, Math.max(1, to.texture.width >> level) - at[0]), Math.min(h, Math.max(1, to.texture.height >> level) - at[1])];
    let blocks = bytes;
    if (row !== nx * f.block || high !== ny) {
      blocks = new Uint8Array(nx * ny * d * f.block);
      for (let i = 0; i < ny * d; i++) {
        const from = (Math.floor(i / ny) * high + (i % ny)) * row;
        blocks.set(bytes.subarray(from, from + nx * f.block), i * nx * f.block);
      }
    }
    const out = new Uint8Array(lw * lh * d * f.each);
    this.native.blocks(f.number, lw, lh, d, blocks, out);
    this.put(id, level, at, [lw, lh, d], f, 0, 0, out);
  }
  begin(s, colors, ds) {
    const at = (v) => (v ? [v.t.as(v.format), v.first, v.layer] : [-1, 0, 0]), depth = ds && at(ds.view), spot = (c) => (c ? [at(c.view)[0], c.view.first, c.depthSlice ?? c.view.layer] : [-1, 0, 0]), marks = ds && /stencil/.test(ds.view.t.format), any = (colors.find(Boolean) ?? ds).view;
    this.emit(TARGET, 0, colors.length, ...colors.flatMap(spot), ...(depth ?? [-1, 0, 0]), ...(marks ? depth : [-1, 0, 0]));
    const wash = (c) => c && (c.loadOp === 'clear' || c.view.t.blank), all = colors.filter(Boolean), value = (c) => (c.loadOp === 'clear' ? c.value : [0, 0, 0, 0]), whole = (c) => FORMATS.get(c.view.format).whole;
    const same = all.length && all.every((c) => wash(c) && !whole(c) && value(c).every((v, i) => v === value(all[0])[i])), deep = ds?.depthLoadOp === 'clear', mark = marks && ds.stencilLoadOp === 'clear';
    if (same || deep || mark) {
      this.emit(CLEAR, (same ? 0x4000 : 0) | (deep ? 0x100 : 0) | (mark ? 0x400 : 0), 0, 0, 0, 0, 0, 15, 0, 0, 0, 0, 1, 0, -1, ds?.stencilClearValue ?? 0);
      if (same) this.real.set(value(all[0]), this.n - 8);
      this.real[this.n - 3] = ds?.depthClearValue ?? 1;
    }
    if (!same) colors.forEach((c, i) => {
      if (!wash(c)) return;
      const v = value(c);
      this.emit(WIPE, +!!whole(c), i, ...v.map((q) => (whole(c) ? q | 0 : bits(q))), 0, 0, 0, 0, 0, 15, 1, 0);
    });
    for (const c of all) for (const v of [c.view, c.into]) if (v) v.t.blank = false;
    const [w, h] = any.size;
    Object.assign(s, {view: [0, 0, w, h], near: 0, far: 1, scissor: [0, 0, w, h], colors: colors.length});
  }
  /** The end of a pass: samples are mixed, what nobody wants is forgotten. */
  finish(colors, ds) {
    let drop = 0;
    colors.forEach((c, i) => {
      if (c && c.storeOp === 'discard' && !c.into) drop |= 1 << i;
    });
    if (ds?.depthStoreOp === 'discard') drop |= 0x100;
    if (ds?.stencilStoreOp === 'discard') drop |= 0x200;
    if (drop) this.emit(FORGET, 0, drop);
    for (const c of colors) if (c?.into) {
      const v = c.into, [w, h] = v.size, box = [0, 0, w, h], none = [-1, 0, 0, -1, 0, 0];
      this.emit(TARGET, 1, 1, c.view.t.as(c.view.format), c.view.first, c.view.layer, ...none);
      this.emit(TARGET, 0, 1, v.t.as(v.format), v.first, v.layer, ...none);
      this.emit(BLIT, ...box, ...box, 0x4000, 0x2600, 0, ...box);
    }
  }
  draw(s, first, count, base, times, copy, indexed) {
    const {pipeline: p} = s;
    if (!p?.shaders || count <= 0 || times <= 0) return;
    const u = new Uses(s, p.shaders), own = p.v.bufs.length, many = p.mix.length > 1 ? p.mix : [];
    if (base || copy || u.bufs.length || u.views.length || many.length) {
      this.emit(EXTRA, base, copy, own, +p.shaders.some((m) => m.stores), u.bufs.length / 4, ...u.bufs, u.views.length / 4, ...u.views, many.length, ...many.flatMap((m) => [m.on, ...m.eq, ...m.how, ...s.tint.map(bits), m.mask]));
    }
    const {index} = s, step = index?.kind === U16 ? 2 : 4, one = p.mix.length === 1 ? p.mix[0] : null, pins = p.pins.filter((q) => s.slots[q.slot]);
    this.emit(DRAW, p.mode, indexed ? index.at + first * step : first, count, indexed ? index.kind : 0, indexed ? index.b.id : -1, times, p.id, ...s.view, bits(s.near), bits(s.far), 1, ...s.scissor, p.bits, p.depth, ...(one?.eq ?? [0x8006, 0x8006]), ...(one?.how ?? [1, 0, 1, 0]), ...s.tint.map(bits), ...p.offset.map(bits),
      ...p.sides.flatMap(([f, , ...more]) => [f, s.ref, ...more]), pins.length, u.pics.length / 13, 0, ...pins.flatMap((q) => [...q.head, s.slots[q.slot].b.id, ...q.how, s.slots[q.slot].at + q.offset, ...(q.still ? [1 << 30, q.tail[1]] : q.tail), 0, 0, 0, 0]), ...u.pics);
  }
  compute(s, x, y, z) {
    const {pipeline: p} = s;
    if (!p?.made || !(x * y * z)) return;
    const u = new Uses(s, [p.made]), {size, apart, room} = p.made;
    this.emit(DISPATCH, p.lib, x, y, z, ...size, +apart, room, u.bufs.length / 4, ...u.bufs, u.views.length / 4, ...u.views, ...u.pics);
  }
}

/* ------------------------------------------------------------------------------------------------------- the way to a device */

const FEATURES = ['core-features-and-limits', 'texture-compression-bc', 'texture-compression-etc2', 'texture-compression-astc', 'depth32float-stencil8', 'indirect-first-instance', 'rg11b10ufloat-renderable', 'bgra8unorm-storage', 'float32-filterable', 'float32-blendable'];
class GPUSupportedLimits {}
Object.assign(GPUSupportedLimits.prototype, {maxTextureDimension1D: 16384, maxTextureDimension2D: 16384, maxTextureDimension3D: 2048, maxTextureArrayLayers: 2048, maxBindGroups: 4, maxBindGroupsPlusVertexBuffers: 24, maxBindingsPerBindGroup: 1000, maxDynamicUniformBuffersPerPipelineLayout: 10, maxDynamicStorageBuffersPerPipelineLayout: 8, maxSampledTexturesPerShaderStage: 48, maxSamplersPerShaderStage: 16, maxStorageBuffersPerShaderStage: 16, maxStorageTexturesPerShaderStage: 8, maxUniformBuffersPerShaderStage: 12, maxUniformBufferBindingSize: 65536, maxStorageBufferBindingSize: 2 ** 31 - 4,
  minUniformBufferOffsetAlignment: 256, minStorageBufferOffsetAlignment: 256, maxVertexBuffers: 8, maxBufferSize: 2 ** 31 - 4, maxVertexAttributes: 30, maxVertexBufferArrayStride: 2048, maxInterStageShaderVariables: 28, maxColorAttachments: 8, maxColorAttachmentBytesPerSample: 128, maxComputeWorkgroupStorageSize: 32768, maxComputeInvocationsPerWorkgroup: 1024, maxComputeWorkgroupSizeX: 1024, maxComputeWorkgroupSizeY: 1024, maxComputeWorkgroupSizeZ: 1024, maxComputeWorkgroupsPerDimension: 65535});
class GPUAdapterInfo {}
Object.assign(GPUAdapterInfo.prototype, {vendor: 'remotion-cpu-renderer', architecture: '', device: '', description: 'the processor', subgroupMinSize: 4, subgroupMaxSize: 128, isFallbackAdapter: true});
class GPUDevice extends EventTarget {
  constructor(tools, d = {}) {
    super();
    Object.defineProperty(this, 'tape', {value: new Work(tools)});
    Object.assign(this, {label: d?.label ?? '', features: new Set(FEATURES), limits: new GPUSupportedLimits(), adapterInfo: new GPUAdapterInfo(), onuncapturederror: null, queue: new GPUQueue(this, d?.defaultQueue)});
    this.lost = new Promise((yes) => Object.defineProperty(this, 'lose', {value: yes}));
  }
  /** Makes something. What cannot be drawn here is noted, and the film goes on with something in its place. */
  made(Kind, d) {
    try {
      return new Kind(this, d);
    } catch (e) {
      if (!(e instanceof Lack)) throw e;
      this.tape.lack(`WebGPU: ${e.message}`);
      return Object.assign(Object.create(Kind.prototype, {device_: {value: this}}), {layouts: []});
    }
  }
  createBuffer(d) { return this.made(GPUBuffer, d); }
  createTexture(d) { return this.made(GPUTexture, d); }
  createSampler(d) { return this.made(GPUSampler, d); }
  createBindGroupLayout(d) { return this.made(GPUBindGroupLayout, d); }
  createPipelineLayout(d) { return Object.assign(this.made(GPUPipelineLayout, d), {list: [...d.bindGroupLayouts]}); }
  createBindGroup(d) { return this.made(GPUBindGroup, d); }
  createShaderModule(d) { return this.made(GPUShaderModule, d); }
  createRenderPipeline(d) { return this.made(GPURenderPipeline, d); }
  createComputePipeline(d) { return this.made(GPUComputePipeline, d); }
  async createRenderPipelineAsync(d) { return this.createRenderPipeline(d); }
  async createComputePipelineAsync(d) { return this.createComputePipeline(d); }
  createCommandEncoder(d) { return this.made(GPUCommandEncoder, d); }
  createRenderBundleEncoder(d) { return this.made(GPURenderBundleEncoder, d); }
  createQuerySet(d) { return this.made(GPUQuerySet, d); }
  importExternalTexture(d) {
    const p = this.tape.pixels(d.source), t = this.createTexture({size: [p.w, p.h], format: 'rgba8unorm', usage: 0});
    this.queue.writeTexture({texture: t}, p.data, {bytesPerRow: 4 * p.w}, [p.w, p.h]);
    return Object.assign(new GPUExternalTexture(this, d), {view: t.createView()});
  }
  pushErrorScope() {}
  async popErrorScope() { return null; }
  destroy() {
    this.tape.close();
    this.lose({reason: 'destroyed', message: 'The device was destroyed.'});
  }
}
class GPUAdapter {
  constructor(open) {
    Object.assign(this, {features: new Set(FEATURES), limits: new GPUSupportedLimits(), info: new GPUAdapterInfo(), isFallbackAdapter: true});
    Object.defineProperty(this, 'open', {value: open});
  }
  async requestDevice(d) { return this.open(d); }
  async requestAdapterInfo() { return this.info; }
}
/** navigator.gpu. `open(make)`: a device with its place among the contexts of the film, `card()`: whether WebGL is drawn by a graphics card. */
export class GPU {
  constructor(open, card) {
    this.wgslLanguageFeatures = new Set(['readonly_and_readwrite_storage_textures', 'unrestricted_pointer_parameters', 'pointer_composite_access']);
    Object.defineProperties(this, {open: {value: open}, card: {value: card}});
  }
  getPreferredCanvasFormat() { return 'bgra8unorm'; }
  async requestAdapter(d) {
    // whoever is content with less can do with WebGL as well, and that is faster on a graphics card
    if (d?.featureLevel === 'compatibility' && this.card()) return null;
    return new GPUAdapter((q) => this.open((tools) => new GPUDevice(tools, q)));
  }
}
/** The context of a canvas. */
export class GPUCanvasContext {
  constructor(canvas) {
    Object.defineProperty(this, 'canvas', {value: canvas, enumerable: true});
    this.at = {alpha: true, premultipliedAlpha: true};
  }
  configure(d) {
    this.unconfigure();
    this.set = {usage: GPUTextureUsage.RENDER_ATTACHMENT, viewFormats: [], colorSpace: 'srgb', toneMapping: {mode: 'standard'}, alphaMode: 'opaque', ...d};
    this.at.alpha = this.set.alphaMode !== 'opaque';
  }
  getConfiguration() { return this.set ? {...this.set} : null; }
  unconfigure() {
    this.now?.destroy();
    this.set = this.now = this.shown = null;
    this.dirty = false;
  }
  getCurrentTexture() {
    if (!this.set) throw new DOMException('The context is not configured.', 'InvalidStateError');
    const w = Math.max(1, this.canvas.width | 0), h = Math.max(1, this.canvas.height | 0);
    if (this.now && (this.now.width !== w || this.now.height !== h)) this.now.destroy(), (this.now = null);
    if (!this.now) this.now = this.set.device.createTexture({size: [w, h], format: this.set.format, usage: this.set.usage});
    // what was shown is gone
    else if (this.fresh) this.now.blank = true;
    this.fresh = false;
    this.dirty = true;
    return this.now;
  }
  /** As the one of WebGL has it. */
  show(idle) {
    if (!this.now) return null;
    if (this.dirty || !this.shown) {
      const {tape} = this.set.device, {width: w, height: h} = this.now;
      tape.run();
      if (idle) return null;
      const data = new Uint8Array(4 * w * h);
      if (!tape.closed) tape.safely(() => tape.native.show(tape.me, this.now.id, data, this.at.alpha ? 1 : 2));
      this.shown = {data, w, h};
      this.dirty = false;
      this.fresh = true;
    }
    return this.shown;
  }
  close() { this.unconfigure(); }
}
class GPUError extends Error {}
class GPUValidationError extends GPUError {}
class GPUOutOfMemoryError extends GPUError {}
class GPUInternalError extends GPUError {}
class GPUPipelineError extends DOMException {}
class GPUUncapturedErrorEvent extends Event {}
class GPUCompilationInfo {}
class GPUCompilationMessage {}
class GPUDeviceLostInfo {}
class GPUSupportedFeatures {}
/** The names that a window has for all of this. */
export const names = {GPU, GPUAdapter, GPUAdapterInfo, GPUBindGroup, GPUBindGroupLayout, GPUBuffer, GPUBufferUsage, GPUCanvasContext, GPUColorWrite, GPUCommandBuffer, GPUCommandEncoder, GPUCompilationInfo, GPUCompilationMessage, GPUComputePassEncoder, GPUComputePipeline, GPUDevice, GPUDeviceLostInfo, GPUError, GPUExternalTexture, GPUInternalError, GPUMapMode, GPUOutOfMemoryError, GPUPipelineError, GPUPipelineLayout, GPUQuerySet, GPUQueue, GPURenderBundle, GPURenderBundleEncoder, GPURenderPassEncoder, GPURenderPipeline, GPUSampler, GPUShaderModule, GPUShaderStage, GPUSupportedFeatures, GPUSupportedLimits, GPUTexture, GPUTextureUsage, GPUTextureView, GPUUncapturedErrorEvent, GPUValidationError};
