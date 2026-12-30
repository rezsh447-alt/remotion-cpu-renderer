/** Draws the same 3D scene with the processor and with the graphics card of this computer, and tells which of them to use. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fetchLibrary, judge, wanting} from './card.mjs';
import {Context} from './gl.mjs';
import {encode} from './image.mjs';
import {graphics, processor} from './stage.mjs';

const W = 1280, H = 720, COUNT = 150;
const VERTEX = `#version 300 es
layout(location=0) in vec3 at; layout(location=1) in vec3 out_; layout(location=2) in vec4 place; layout(location=3) in vec3 tint;
uniform mat4 view; uniform float turn;
out vec3 where_; out vec3 up; out vec2 on; out vec3 color;
void main() { float c = cos(turn + place.w), s = sin(turn + place.w); mat3 r = mat3(c, 0., -s, 0., 1., 0., s, 0., c);
  where_ = r * at * 0.42 + place.xyz; up = r * out_; on = vec2(atan(at.z, at.x) / 6.2831853 * 8., at.y * 4.); color = tint; gl_Position = view * vec4(where_, 1.); }`;
const FRAGMENT = `#version 300 es
precision highp float;
in vec3 where_; in vec3 up; in vec2 on; in vec3 color; uniform vec3 eye; uniform sampler2D grain; uniform Lamps { vec4 at[4]; vec4 light[4]; };
layout(location=0) out vec4 o;
void main() { vec3 n = normalize(up), v = normalize(eye - where_); vec4 g = texture(grain, on); float rough = 0.2 + 0.5 * g.r, a = rough * rough * rough * rough; vec3 base = color * (0.5 + 0.5 * g.g), sum = base * 0.06;
  for (int i = 0; i < 4; i++) { vec3 l = at[i].xyz - where_; float far = dot(l, l); l = normalize(l); vec3 h = normalize(l + v); float nl = max(dot(n, l), 0.), nh = max(dot(n, h), 0.), nv = max(dot(n, v), 0.001), k = rough * 0.5, d = nh * nh * (a - 1.) + 1.;
    vec3 f = 0.04 + 0.96 * pow(1. - max(dot(h, v), 0.), 5.) * vec3(1.); sum += (base / 3.14159 + f * a / (3.14159 * d * d) / (4. * (nv * (1. - k) + k) * (nl * (1. - k) + k) + 0.001)) * nl * light[i].rgb / far; }
  o = vec4(sum, 1.); }`;
const WHOLE = `#version 300 es
out vec2 on; void main() { vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.); on = p * 0.5 + 0.5; gl_Position = vec4(p, 0., 1.); }`;
const LAST = `#version 300 es
precision highp float; in vec2 on; uniform sampler2D seen; out vec4 o;
void main() { vec3 c = texture(seen, on).rgb, more = vec3(0.); for (int i = 0; i < 12; i++) { float a = float(i) * 0.5236; more += max(textureLod(seen, on + vec2(cos(a), sin(a) * 1.78) * 0.012, 2.).rgb - 0.8, 0.); }
  c += more / 12.; c = c * (2.51 * c + 0.03) / (c * (2.43 * c + 0.59) + 0.14); o = vec4(pow(clamp(c, 0., 1.), vec3(1. / 2.2)), 1.); }`;

/** One scene with what most scenes use: many triangles, copies of one body, pictures with levels, lamps, bright light, smooth edges. */
function scene(native) {
  const lacks = [], g = new Context({width: W, height: H}, {alpha: false, antialias: true}, {native, pixels: () => null, lack: (t) => lacks.push(t)});
  const program = (v, f) => {
    const p = g.createProgram();
    for (const [kind, text] of [[g.VERTEX_SHADER, v], [g.FRAGMENT_SHADER, f]]) {
      const s = g.createShader(kind);
      g.shaderSource(s, text);
      g.compileShader(s);
      g.attachShader(p, s);
    }
    g.linkProgram(p);
    return p;
  };
  const body = program(VERTEX, FRAGMENT), last = program(WHOLE, LAST), name = (p, n) => g.getUniformLocation(p, n);
  // a knot
  const points = [], list = [], A = 160, B = 20, knot = (t) => [Math.cos(2 * t) * (1 + 0.45 * Math.cos(3 * t)), 0.7 * Math.sin(3 * t), Math.sin(2 * t) * (1 + 0.45 * Math.cos(3 * t))], unit = (v) => v.map((q) => q / Math.hypot(...v)), cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  for (let i = 0; i <= A; i++) {
    const t = (i / A) * 2 * Math.PI, p = knot(t), q = knot(t + 0.01), along = unit(q.map((v, k) => v - p[k])), side = unit(cross(along, [0, 1, 0.3])), up = cross(side, along);
    for (let j = 0; j <= B; j++) {
      const c = Math.cos((j / B) * 2 * Math.PI), s = Math.sin((j / B) * 2 * Math.PI), n = side.map((v, k) => v * c + up[k] * s);
      points.push(...p.map((v, k) => v + 0.28 * n[k]), ...n);
      if (i < A && j < B) list.push(i * (B + 1) + j, (i + 1) * (B + 1) + j, i * (B + 1) + j + 1, i * (B + 1) + j + 1, (i + 1) * (B + 1) + j, (i + 1) * (B + 1) + j + 1);
    }
  }
  const copies = Array.from({length: COUNT}, (_, i) => [((i * 7) % 15) - 7, ((i * 11) % 9) - 4, -(i % 10) * 1.4, i, 0.5 + 0.5 * Math.sin(i), 0.5 + 0.5 * Math.sin(i * 1.7 + 2), 0.5 + 0.5 * Math.sin(i * 2.3 + 4)]).flat();
  const buffer = (where, data) => {
    const b = g.createBuffer();
    g.bindBuffer(where, b);
    g.bufferData(where, data, g.STATIC_DRAW);
    return b;
  }, vao = g.createVertexArray();
  g.bindVertexArray(vao);
  buffer(g.ARRAY_BUFFER, new Float32Array(points));
  for (const [i, off] of [[0, 0], [1, 12]]) g.enableVertexAttribArray(i), g.vertexAttribPointer(i, 3, g.FLOAT, false, 24, off);
  buffer(g.ARRAY_BUFFER, new Float32Array(copies));
  for (const [i, n, off] of [[2, 4, 0], [3, 3, 16]]) g.enableVertexAttribArray(i), g.vertexAttribPointer(i, n, g.FLOAT, false, 28, off), g.vertexAttribDivisor(i, 1);
  buffer(g.ELEMENT_ARRAY_BUFFER, new Uint16Array(list));
  g.bindVertexArray(null);
  const lamps = buffer(g.UNIFORM_BUFFER, new Float32Array([6, 5, 6, 0, -6, 3, 5, 0, 0, -5, 4, 0, 2, 6, -8, 0, 90, 80, 70, 0, 40, 60, 100, 0, 70, 30, 40, 0, 60, 90, 60, 0]));
  g.uniformBlockBinding(body, g.getUniformBlockIndex(body, 'Lamps'), 0);
  const picture = () => {
    const t = g.createTexture();
    g.bindTexture(g.TEXTURE_2D, t);
    for (const k of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T]) g.texParameteri(g.TEXTURE_2D, k, g.REPEAT);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR);
    return t;
  }, grain = picture(), own = new Uint8Array(256 * 256 * 4);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) own.set([((x >> 5) + (y >> 5)) % 2 ? 210 : 40, 128 + 100 * Math.sin(x / 9) * Math.cos(y / 13), 128, 255], 4 * (y * 256 + x));
  g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, 256, 256, 0, g.RGBA, g.UNSIGNED_BYTE, own);
  g.generateMipmap(g.TEXTURE_2D);
  // bright light in half numbers, with four samples for each pixel
  const seen = picture(), whole = g.createFramebuffer(), many = g.createFramebuffer();
  g.texStorage2D(g.TEXTURE_2D, 5, g.RGBA16F, W, H);
  for (const k of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T]) g.texParameteri(g.TEXTURE_2D, k, g.CLAMP_TO_EDGE);
  g.bindFramebuffer(g.FRAMEBUFFER, whole);
  g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, seen, 0);
  g.bindFramebuffer(g.FRAMEBUFFER, many);
  for (const [inner, place] of [[g.RGBA16F, g.COLOR_ATTACHMENT0], [g.DEPTH_COMPONENT24, g.DEPTH_ATTACHMENT]]) {
    const r = g.createRenderbuffer();
    g.bindRenderbuffer(g.RENDERBUFFER, r);
    g.renderbufferStorageMultisample(g.RENDERBUFFER, 4, inner, W, H);
    g.framebufferRenderbuffer(g.FRAMEBUFFER, place, g.RENDERBUFFER, r);
  }
  const f = 1 / Math.tan(0.4), near = 0.1, far = 100;
  return {lacks, end: () => g.close(), draw: (t) => {
    g.bindFramebuffer(g.FRAMEBUFFER, many);
    g.viewport(0, 0, W, H);
    g.enable(g.DEPTH_TEST);
    g.enable(g.CULL_FACE);
    g.clearColor(0.01, 0.015, 0.03, 1);
    g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
    g.useProgram(body);
    g.uniformMatrix4fv(name(body, 'view'), false, [(f * H) / W, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far) + 9 * ((far + near) / (far - near)), 9]);
    g.uniform3f(name(body, 'eye'), 0, 0, 9);
    g.uniform1f(name(body, 'turn'), t * 0.07);
    g.uniform1i(name(body, 'grain'), 0);
    g.bindBufferBase(g.UNIFORM_BUFFER, 0, lamps);
    g.activeTexture(g.TEXTURE0);
    g.bindTexture(g.TEXTURE_2D, grain);
    g.bindVertexArray(vao);
    g.drawElementsInstanced(g.TRIANGLES, list.length, g.UNSIGNED_SHORT, 0, COUNT);
    g.bindVertexArray(null);
    g.bindFramebuffer(g.READ_FRAMEBUFFER, many);
    g.bindFramebuffer(g.DRAW_FRAMEBUFFER, whole);
    g.blitFramebuffer(0, 0, W, H, 0, 0, W, H, g.COLOR_BUFFER_BIT, g.NEAREST);
    g.bindTexture(g.TEXTURE_2D, seen);
    g.generateMipmap(g.TEXTURE_2D);
    g.bindFramebuffer(g.FRAMEBUFFER, null);
    g.disable(g.DEPTH_TEST);
    g.useProgram(last);
    g.uniform1i(name(last, 'seen'), 0);
    g.drawArrays(g.TRIANGLES, 0, 3);
    return g.show().data;
  }};
}
/** {first, each, data}: milliseconds for the first picture and for each later one, and the last picture. */
export function measure(native, count = 24) {
  const t = performance.now(), s = scene(native), times = [];
  try {
    let data = s.draw(0);
    const first = performance.now() - t;
    // every one of them draws the same pictures, for about four seconds at most
    for (let i = 1; i <= count && !s.lacks.length; i++) {
      const u = performance.now();
      data = s.draw(i);
      times.push(performance.now() - u);
      if (performance.now() - t - first > 4000 && i < count - 1) i = count - 1;
    }
    if (s.lacks.length) return {why: s.lacks[0]};
    return {first, each: times.sort((a, b) => a - b)[times.length >> 1], data};
  } finally {
    s.end();
  }
}
/** Mean difference (0 to 255) and how many pixels in a hundred differ clearly. */
export function differ(a, b) {
  let sum = 0, far = 0;
  for (let i = 0; i < a.length; i += 4) {
    const d = [0, 1, 2].map((k) => Math.abs(a[i + k] - b[i + k]));
    sum += d[0] + d[1] + d[2];
    if (Math.max(...d) > 16) far++;
  }
  return {mean: sum / (a.length * 0.75), far: (400 * far) / a.length};
}
const told = (e) => [e.message, e.cause?.message].filter(Boolean).join(': ');
async function save(file, data) {
  const rows = Buffer.alloc(H * (W * 3 + 1));
  for (let y = 0, o = 0; y < H; y++) for (let x = 0, i = y * W * 4; ++o && x < W; x++, i += 4, o += 2) [rows[o], rows[o + 1], rows[o + 2]] = [data[i], data[i + 1], data[i + 2]];
  fs.writeFileSync(file, await encode('png', {width: W, height: H, depth: 3, data: rows}));
}
/** `film(gpu)`: draws a part of the film that is meant and gives {fps, picture}. Resolves to {use, why}. */
export async function selftest(say, {dir, film} = {}) {
  const round = (v) => (v < 10 ? v.toFixed(1) : String(Math.round(v)));
  say(`Processor:      ${os.cpus()[0]?.model.trim() ?? 'unknown'}, ${os.availableParallelism()} threads, ${Math.round(os.totalmem() / 2 ** 30)} GB of memory`);
  if (wanting() && process.platform !== 'linux') {
    say("Fetching Google's graphics library, about 3 MB, this one time ...");
    await fetchLibrary().catch((e) => say(`! It did not come: ${told(e)}`));
  }
  let card = graphics();
  // where the system has no way of its own
  if (!card.name && process.platform === 'linux' && wanting() && fs.existsSync('/dev/dri')) await fetchLibrary().catch((e) => say(`! Google's graphics library did not come: ${told(e)}`));
  say(`Graphics card:  ${card.name ?? 'none that can be used'}`);
  if (!card.name) say(`                (${card.why})`);
  say(`\nA scene of ${COUNT} bodies with ${((COUNT * 160 * 20 * 2) / 1e6).toFixed(1)} million triangles, ${W}x${H}:`);
  const soft = measure(processor());
  if (soft.why) throw new Error(`The processor cannot draw the scene: ${soft.why}`);
  say(`  processor     ${round(soft.each)} ms for a picture (the first one ${round(soft.first)} ms)`);
  fs.mkdirSync(dir, {recursive: true});
  await save(path.join(dir, 'processor.png'), soft.data);
  const end = (use, why) => {
    judge({card: card.name ?? null, use, why});
    say(`\nResult: ${use === 'on' ? 'the graphics card' : 'the processor'} is used from now on: ${why}`);
    return {use, why, soft, hard, card: card.name ?? null};
  };
  let hard = null;
  if (!card.name) return end('off', 'there is no graphics card that can be used');
  hard = measure(card);
  if (hard.why) {
    say(`  graphics card failed: ${hard.why}`);
    return end('off', 'the graphics card has failed');
  }
  say(`  graphics card ${round(hard.each)} ms for a picture (the first one ${round(hard.first)} ms)`);
  await save(path.join(dir, 'graphics-card.png'), hard.data);
  const d = differ(soft.data, hard.data);
  say(`  difference    ${d.mean.toFixed(2)} of 255 on average, ${d.far.toFixed(2)}% of the pixels clearly (pictures: ${dir})`);
  if (d.mean > 3 || d.far > 5) return end('off', 'the pictures of the graphics card are not the same');
  let [slow, fast] = [soft.each, hard.each], what = 'in this scene';
  if (film) {
    const a = await film('off'), b = await film('on');
    say(`\nYour film:\n  processor     ${a.fps.toFixed(1)} frames a second\n  graphics card ${b.fps.toFixed(1)} frames a second`);
    [slow, fast, what] = [1 / a.fps, 1 / b.fps, 'in your film'];
  }
  const times = slow / fast;
  return times >= 1 ? end('on', `it is ${times.toFixed(1)} times as fast ${what}`) : end('off', `it is ${(1 / times).toFixed(1)} times as fast as the graphics card ${what}`);
}
