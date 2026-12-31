/** Compiles what is written in Rust, with the compiler of this computer: worker.rs, the drawing process; gl.rs, which draws WebGL inside the threads
 *  that evaluate frames; and the shaders of a film. All of it lies in native/build/ and is made once. Run directly: node native/build.mjs */
import {spawnSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), BUILD = path.join(HERE, 'build'), exe = process.platform === 'win32' ? '.exe' : '', lib = {win32: '.dll', darwin: '.dylib'}[process.platform] || '.so';
const hash = (...all) => all.reduce((h, d) => h.update(d), crypto.createHash('sha256')).digest('hex').slice(0, 12), source = (f) => fs.readFileSync(path.join(HERE, f));
// x86-64-v3 is AVX2 and FMA: Intel Core since the 4th generation, every AMD Ryzen
const FAST = ['-C', 'opt-level=3', ...(process.arch === 'x64' ? ['-C', 'target-cpu=x86-64-v3'] : []), '-C', 'codegen-units=1', '-C', 'strip=symbols'];
/** Windows: the usual toolchain needs Visual Studio's linker, the GNU one brings its own. */
const CHAINS = process.platform === 'win32' ? [[], ['+stable-x86_64-pc-windows-gnu']] : [[]];

const rustc = (args) => {
  const r = spawnSync('rustc', args, {cwd: HERE, encoding: 'utf8', windowsHide: true});
  if (r.error) throw new Error('Rust is needed to build the drawing program once: install it from https://rustup.rs and try again');
  return r;
};
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** `make()` is done by one thread or process of this computer; the others wait until `file` is there. */
function once(file, make) {
  const hold = `${file}.lock`;
  fs.mkdirSync(path.dirname(file), {recursive: true});
  for (;;) {
    if (fs.existsSync(file)) return file;
    try {
      fs.mkdirSync(hold);
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      // who began it is gone
      if (Date.now() - (fs.statSync(hold, {throwIfNoEntry: false})?.mtimeMs ?? Date.now()) > 300000) fs.rmSync(hold, {recursive: true, force: true});
      sleep(50);
      continue;
    }
    try {
      if (!fs.existsSync(file)) make(file);
      return file;
    } finally {
      fs.rmSync(hold, {recursive: true, force: true});
    }
  }
}
/** Compiles with the first toolchain that can: `args(chain)`; gives that toolchain. */
function compile(file, args) {
  let why = '';
  for (const chain of CHAINS) {
    const dir = `${file}.part`, part = path.join(dir, path.basename(file));
    fs.rmSync(dir, {recursive: true, force: true});
    fs.mkdirSync(dir, {recursive: true});
    try {
      const r = rustc([...chain, ...args(chain), '-o', part]);
      if (!r.status) {
        fs.renameSync(part, file);
        return chain;
      }
      why = r.stderr;
    } finally {
      fs.rmSync(dir, {recursive: true, force: true});
    }
  }
  throw new Error(`The drawing program could not be built.${process.platform === 'win32' ? ' Without Visual Studio run this first: rustup toolchain install stable-x86_64-pc-windows-gnu\n' : '\n'}${why.slice(-1500)}`);
}

/** The drawing program; it is built when it is missing or older than its source. */
export function native(say = (t) => console.error(t)) {
  if (process.env.CPU_RENDERER_BINARY) return path.resolve(process.env.CPU_RENDERER_BINARY);
  return once(path.join(BUILD, `worker-${hash(source('worker.rs'))}${exe}`), (file) => {
    say('Building the drawing program (once, about a minute)');
    compile(file, () => ['--edition', '2024', ...FAST, 'worker.rs']);
  });
}

const SHADE = hash(source('shade.rs'), FAST.join());
/** What all shaders have in common, made by the compiler `chain` that will read it. */
function common(chain) {
  const version = rustc([...chain, '-V']).stdout;
  return once(path.join(BUILD, `libshade-${SHADE}-${hash(version)}.rlib`), (file) => {
    const part = `${file}.${process.pid}.part`, r = rustc([...chain, '--edition', '2024', ...FAST, '--crate-type', 'rlib', '--crate-name', 'shade', '-o', part, 'shade.rs']);
    if (r.status) throw new Error(`The drawing program could not be built.\n${r.stderr.slice(-1500)}`);
    fs.renameSync(part, file);
  });
}
const glFile = () => path.join(BUILD, `gl-${hash(source('gl.rs'), source('card.rs'), source('worker.rs'), source('blocks.rs'), SHADE)}.node`);
/** The file with the toolchain that could make it. */
const chainFile = (file) => file.replace(/node$/, 'json');
function buildGl(say) {
  return once(glFile(), (file) => {
    say('Building the part that draws 3D scenes and canvases (once, about a minute)');
    let from;
    const chain = compile(file, (c) => ['--edition', '2024', ...FAST, '--crate-type', 'cdylib', '--crate-name', 'gl', '--extern', `shade=${(from = common(c))}`, 'gl.rs']);
    fs.writeFileSync(chainFile(file), JSON.stringify({chain, from}));
  });
}
let loaded = null;
/** The functions of gl.rs, in this process, and `shader(rust, dir)`: the number of a shader, which is compiled in the background if `dir` does
 *  not have it yet. */
export function gl(say = (t) => console.error(t)) {
  if (loaded) return loaded;
  const file = buildGl(say), here = {exports: {}};
  process.dlopen(here, file);
  let rlib = null, chain = null;
  const shader = (rust, dir) => {
    const at = path.join(dir, `${hash(rust, SHADE)}${lib}`);
    if (fs.existsSync(at)) return here.exports.lib(at, [], '');
    ({chain} = JSON.parse(fs.readFileSync(chainFile(file), 'utf8')));
    rlib ??= common(chain);
    fs.mkdirSync(dir, {recursive: true});
    return here.exports.lib(at, ['rustc', ...chain, '--edition', '2021', ...FAST, '--crate-type', 'cdylib', '--crate-name', 's', '--extern', `shade=${rlib}`], rust);
  };
  return (loaded = {...here.exports, shader});
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(native());
    console.log(buildGl(console.error));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
