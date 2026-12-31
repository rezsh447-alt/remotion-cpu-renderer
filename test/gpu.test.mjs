/** WebGPU: shaders in WGSL that draw and count, and the scenes of three's WebGPURenderer. And textures that come packed. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import test, {after} from 'node:test';
import {gl} from '../native/build.mjs';
import {bundle, HOME} from '../core/bundle.mjs';
import {Studio} from '../core/render.mjs';
import {graphics} from '../core/stage.mjs';

process.env.CPU_RENDERER_SOFT_CARD ??= '1';
const studio = new Studio({workers: 2}), card = graphics();
after(() => studio.close());
const close = (a, b, tol = 2) => assert.ok(a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= tol), `${a} is not ${b}`);
const RED = [255, 0, 0], GREEN = [0, 255, 0], BLUE = [0, 0, 255], WHITE = [255, 255, 255];
/** Pixels of a white page of 200 x 100 with one canvas on it. `paint`: the code that has its canvas `c`, the `frame` and, for WebGPU, the device `d` and the context `g`. */
async function draw(paint, {frames = [0], kind = 'webgpu', gpu = 'auto', needs = null} = {}) {
  const p = await bundle(`import React, {useLayoutEffect, useRef} from 'react';
import {useCurrentFrame, delayRender, continueRender, cancelRender, Root, loaded} from 'remotion';
const Sheet = () => {
  const ref = useRef(null), frame = useCurrentFrame();
  useLayoutEffect(() => { const wait = delayRender('paint'), c = ref.current; (async () => {
    const g = c.getContext('${kind}')${kind === 'webgpu' ? ', a = await navigator.gpu.requestAdapter(), d = await a.requestDevice(), format = navigator.gpu.getPreferredCanvasFormat(); g.configure({device: d, format, alphaMode: "premultiplied"})' : ''};
    ${paint}
  })().then(() => continueRender(wait), cancelRender); }, [frame]);
  return <div style={{position: 'absolute', width: 200, height: 100, background: 'white'}}><canvas ref={ref} width={200} height={100} style={{position: 'absolute'}} /></div>;
};
const config = {id: 'x', width: 200, height: 100, fps: 24, durationInFrames: 100, props: {}, defaultProps: {}};
export default {width: 200, height: 100, fps: 24, frames: 100, loaded, draw: (f) => <Root frame={f} config={config}><Sheet /></Root>};`);
  const r = await studio.stills({...p, gpu}, frames, {dither: 0});
  r.forEach((q) => assert.ok(needs ? q.needs.some((n) => needs.test(n)) : !q.needs.length, `needs ${q.needs}`));
  return r.map((q) => (x, y) => [...q.data.subarray((y * q.width + x) * 3, (y * q.width + x) * 3 + 3)]);
}

test('triangles, uniforms and depth', async () => {
  const [a, b] = await draw(`const m = d.createShaderModule({code: \`
      struct Out { @builtin(position) at: vec4f, @location(0) @interpolate(flat) tint: vec3f }
      @group(0) @binding(0) var<uniform> shift: vec4f;
      @vertex fn v(@location(0) at: vec3f, @location(1) tint: vec3f) -> Out { return Out(vec4f(at.x + shift.x, at.yz, 1), tint); }
      @fragment fn f(i: Out) -> @location(0) vec4f { return vec4f(i.tint, 1); }\`});
    const U = GPUBufferUsage, put = (data, usage) => { const b = d.createBuffer({size: data.byteLength, usage: usage | U.COPY_DST}); d.queue.writeBuffer(b, 0, data); return b; };
    // a near red one on the left half, then a far blue one over the lower right
    const at = put(new Float32Array([-1,-1,.2,1,0,0, 0,-1,.2,1,0,0, -1,1,.2,1,0,0, 0,-1,.2,1,0,0, 0,1,.2,1,0,0, -1,1,.2,1,0,0, -1,-1,.8,0,0,1, 1,-1,.8,0,0,1, 1,1,.8,0,0,1]), U.VERTEX);
    const p = d.createRenderPipeline({layout: 'auto', vertex: {module: m, buffers: [{arrayStride: 24, attributes: [{shaderLocation: 0, offset: 0, format: 'float32x3'}, {shaderLocation: 1, offset: 12, format: 'float32x3'}]}]}, fragment: {module: m, targets: [{format}]}, depthStencil: {format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less'}});
    const e = d.createCommandEncoder(), depth = d.createTexture({size: [200, 100], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT});
    const r = e.beginRenderPass({colorAttachments: [{view: g.getCurrentTexture().createView(), loadOp: 'clear', clearValue: [0, 0, 0, 0], storeOp: 'store'}], depthStencilAttachment: {view: depth.createView(), depthLoadOp: 'clear', depthClearValue: 1, depthStoreOp: 'discard'}});
    r.setPipeline(p); r.setBindGroup(0, d.createBindGroup({layout: p.getBindGroupLayout(0), entries: [{binding: 0, resource: {buffer: put(new Float32Array([frame * .5, 0, 0, 0]), U.UNIFORM)}}]})); r.setVertexBuffer(0, at); r.draw(9); r.end(); d.queue.submit([e.finish()]);`, {frames: [0, 1]});
  close(a(50, 50), RED), close(a(150, 80), BLUE), close(a(110, 5), WHITE), close(a(5, 5), RED);
  close(b(20, 50), WHITE), close(b(100, 50), RED), close(b(190, 80), BLUE);
});
test('a compute shader counts, together and one after the other, and its numbers come back', async () => {
  const [at] = await draw(`const m = d.createShaderModule({code: \`
      override more: u32 = 1;
      struct All { sum: atomic<u32>, most: atomic<u32>, each: array<u32> }
      @group(0) @binding(0) var<storage, read_write> all: All;
      var<workgroup> pile: array<u32, 8>;
      @compute @workgroup_size(8) fn main(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) i: u32) {
        pile[i] = id.x * more; workgroupBarrier();
        // what the neighbour has written
        all.each[id.x] = pile[(i + 1) % 8]; atomicAdd(&all.sum, id.x); atomicMax(&all.most, id.x);
      }\`}), U = GPUBufferUsage, size = 4 * 34, b = d.createBuffer({size, usage: U.STORAGE | U.COPY_SRC}), back = d.createBuffer({size, usage: U.MAP_READ | U.COPY_DST});
    const p = await d.createComputePipelineAsync({layout: 'auto', compute: {module: m, constants: {more: 3}}}), e = d.createCommandEncoder(), r = e.beginComputePass();
    r.setPipeline(p); r.setBindGroup(0, d.createBindGroup({layout: p.getBindGroupLayout(0), entries: [{binding: 0, resource: {buffer: b}}]})); r.dispatchWorkgroups(4); r.end(); e.copyBufferToBuffer(b, 0, back, 0, size); d.queue.submit([e.finish()]);
    await back.mapAsync(GPUMapMode.READ); const n = [...new Uint32Array(back.getMappedRange())], ok = n[0] === 496 && n[1] === 31 && n.slice(2).every((v, i) => v === 3 * (i % 8 === 7 ? i - 7 : i + 1));
    const q = d.createCommandEncoder(); q.beginRenderPass({colorAttachments: [{view: g.getCurrentTexture().createView(), loadOp: 'clear', clearValue: ok ? [0, 1, 0, 1] : [1, 0, 0, 1], storeOp: 'store'}]}).end(); d.queue.submit([q.finish()]);`);
  close(at(100, 50), GREEN);
});
test('a picture that a compute shader paints is looked at by the next', async () => {
  const [at] = await draw(`const T = GPUTextureUsage, x = d.createTexture({size: [4, 2], format: 'rgba8unorm', usage: T.STORAGE_BINDING | T.TEXTURE_BINDING}), m = d.createShaderModule({code: \`
      @group(0) @binding(0) var to: texture_storage_2d<rgba8unorm, write>;
      @compute @workgroup_size(4, 2) fn paint(@builtin(global_invocation_id) id: vec3u) { textureStore(to, id.xy, vec4f(f32(id.x < 2), 0, f32(id.x >= 2), f32(id.y))); }
      @group(0) @binding(0) var from: texture_2d<f32>; @group(0) @binding(1) var s: sampler;
      @vertex fn v(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i & 1) * 4 - 1, f32(i >> 1) * 4 - 1, 0, 1); }
      @fragment fn f(@builtin(position) p: vec4f) -> @location(0) vec4f { let c = textureSample(from, s, p.xy / vec2f(200, 100)); return vec4f(c.rgb * c.a, c.a); }\`});
    const one = d.createComputePipeline({layout: 'auto', compute: {module: m, entryPoint: 'paint'}}), two = d.createRenderPipeline({layout: 'auto', vertex: {module: m}, fragment: {module: m, targets: [{format}]}}), e = d.createCommandEncoder(), group = (p, ...all) => d.createBindGroup({layout: p.getBindGroupLayout(0), entries: all.map((resource, binding) => ({binding, resource}))});
    const c1 = e.beginComputePass(); c1.setPipeline(one); c1.setBindGroup(0, group(one, x.createView())); c1.dispatchWorkgroups(1); c1.end();
    const r = e.beginRenderPass({colorAttachments: [{view: g.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store'}]}); r.setPipeline(two); r.setBindGroup(0, group(two, x.createView(), d.createSampler())); r.draw(3); r.end(); d.queue.submit([e.finish()]);`);
  // the upper row is clear: the page shows through
  close(at(50, 20), WHITE), close(at(50, 80), RED), close(at(150, 80), BLUE);
});
test('what WebGPU has and this has not is left to Remotion, and named', async () => {
  await draw(`d.createComputePipeline({layout: 'auto', compute: {module: d.createShaderModule({code: 'enable f16; @compute @workgroup_size(1) fn main() { var a: f16 = 1h; }'})}});`, {needs: /^WebGPU: .*16 bits/});
});

/** What the first texels of a block become. */
const unpack = (kind, block, w = 4, h = 4) => {
  const out = new Uint8Array(4 * w * h);
  gl().blocks(kind, w, h, 1, Uint8Array.from(block), out);
  return [...out.subarray(0, 4)];
};
test('packed textures: one block of each family', () => {
  // red and blue are the two colours of the block, every texel takes the first one, the second one or a third between them
  const s3 = (i) => [0, 0xf8, 0x1f, 0, ...Array(4).fill(i * 0x55)];
  close(unpack(0x83f1, s3(0)), [...RED, 255], 0), close(unpack(0x83f1, s3(1)), [...BLUE, 255], 0), close(unpack(0x83f1, s3(2)), [170, 0, 85, 255], 1);
  // the same with its own transparency
  close(unpack(0x83f3, [128, 0, 0, 0, 0, 0, 0, 0, ...s3(0)]), [...RED, 128], 0);
  // ASTC: a block of one colour, in sixteen bits each
  close(unpack(0x93b0, [0xfc, 0xfd, 255, 255, 255, 255, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255]), [...GREEN, 255], 0);
  // ETC1: two halves of 4 + 4 bits for each colour, and what is added to them
  close(unpack(0x8d64, [0xff, 0, 0, 0, 0, 0, 0, 0]), [255, 2, 2, 255], 0);
});
test('a packed texture on a WebGL canvas', async () => {
  const [at] = await draw(`g.getExtension('WEBGL_compressed_texture_s3tc'); const make = (t, s) => { const q = g.createShader(t); g.shaderSource(q, s); g.compileShader(q); return q; }, p = g.createProgram();
    g.attachShader(p, make(g.VERTEX_SHADER, 'attribute vec2 a; varying vec2 u; void main() { u = a * .5 + .5; gl_Position = vec4(a, 0., 1.); }')); g.attachShader(p, make(g.FRAGMENT_SHADER, 'precision mediump float; varying vec2 u; uniform sampler2D t; void main() { gl_FragColor = texture2D(t, u); }')); g.linkProgram(p); g.useProgram(p);
    g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
    g.bindTexture(g.TEXTURE_2D, g.createTexture()); for (const k of [g.TEXTURE_MIN_FILTER, g.TEXTURE_MAG_FILTER]) g.texParameteri(g.TEXTURE_2D, k, g.NEAREST);
    g.compressedTexImage2D(g.TEXTURE_2D, 0, 0x83f0, 8, 4, 0, new Uint8Array([0, 248, 31, 0, 0, 0, 0, 0, 0, 248, 31, 0, 85, 85, 85, 85])); if (g.getError()) throw new Error('refused'); g.drawArrays(g.TRIANGLES, 0, 3);`, {kind: 'webgl'});
  close(at(50, 50), RED), close(at(150, 50), BLUE);
});

const home = process.env.REMOTION_IN || HOME, has = (n) => {
  try {
    return createRequire(path.join(home, 'package.json')).resolve(n);
  } catch {
    return null;
  }
};
for (const gpu of ['off', 'auto']) test(`three's WebGPURenderer with a compute shader${gpu === 'auto' ? ', where a graphics card can only do less' : ''}`, {skip: !(has('three/webgpu') && has('@remotion/three')) ? 'needs three: REMOTION_IN=<a project that has it>' : gpu === 'auto' && !card.name && (card.why || 'no graphics card')}, async () => {
  const {film} = await import('../core/film.mjs'), {spawnSync} = await import('node:child_process'), dir = path.join(home, 'node_modules', '.cache', `gpu-test-${gpu}`);
  fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(path.join(dir, 'index.tsx'), `import React from 'react'; import {Composition, registerRoot, useCurrentFrame, useDelayRender} from 'remotion'; import * as THREE from 'three/webgpu'; import {Fn, float, instanceIndex, texture, textureStore, uniform, uvec2, vec4} from 'three/tsl';
const Sheet = () => {
  const f = useCurrentFrame(), {delayRender, continueRender, cancelRender} = useDelayRender(), ref = React.useRef(null), draw = React.useRef(null);
  React.useLayoutEffect(() => { const h = delayRender('draw'); draw.current ??= (async () => {
    const r = new THREE.WebGPURenderer({canvas: ref.current, alpha: true}); r.setSize(200, 100, false); await r.init();
    const s = new THREE.Scene(), c = new THREE.OrthographicCamera(-2, 2, 1, -1, 0, 10), t = uniform(0), pic = new THREE.StorageTexture(16, 16), m = new THREE.MeshBasicNodeMaterial(); c.position.z = 5;
    const paint = Fn(() => { const x = instanceIndex.mod(16), y = instanceIndex.div(16); textureStore(pic, uvec2(x, y), vec4(1, t, 0, 1)).toWriteOnly(); })().compute(256);
    m.colorNode = texture(pic); s.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m));
    return async (f) => { t.value = f / 10; await r.computeAsync(paint); r.render(s, c); };
  })(); draw.current.then((d) => d(f)).then(() => continueRender(h), cancelRender); }, [f]);
  return <canvas ref={ref} width={200} height={100} style={{background: 'white'}} />;
};
registerRoot(() => <Composition id="Sheet" component={Sheet} width={200} height={100} fps={30} durationInFrames={11} />);`);
  try {
    const r = await film(studio, 'Sheet', path.join(dir, 'a.mp4'), {entry: path.join(dir, 'index.tsx'), publicDir: dir, browserHelp: 'never', gpu, overwrite: true});
    assert.deepEqual([r.warnings, r.frames, r.by], [[], 11, ['the processor']]);
    const px = (n, x) => [...spawnSync('ffmpeg', ['-v', 'error', '-i', r.file, '-vf', `select=eq(n\\,${n})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']).stdout.subarray((50 * 200 + x) * 3, (50 * 200 + x) * 3 + 3)];
    close(px(0, 100), RED, 12), close(px(10, 100), [255, 255, 0], 12), close(px(5, 30), WHITE, 6);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});
