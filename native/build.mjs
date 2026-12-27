/** Compiles worker.rs once, with the Rust compiler of this computer, into native/build/. Run directly: node native/build.mjs */
import {spawnSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), SOURCE = path.join(HERE, 'worker.rs'), exe = process.platform === 'win32' ? '.exe' : '';

/** The drawing program; it is built when it is missing or older than its source. */
export function native(say = (t) => console.error(t)) {
  if (process.env.CPU_RENDERER_BINARY) return path.resolve(process.env.CPU_RENDERER_BINARY);
  const file = path.join(HERE, 'build', `worker-${crypto.createHash('sha256').update(fs.readFileSync(SOURCE)).digest('hex').slice(0, 12)}${exe}`);
  if (fs.existsSync(file)) return file;
  say('Building the drawing program (once, about a minute)');
  fs.mkdirSync(path.dirname(file), {recursive: true});
  // x86-64-v3 is AVX2 and FMA: Intel Core since the 4th generation, every AMD Ryzen
  const cpu = process.arch === 'x64' ? ['-C', 'target-cpu=x86-64-v3'] : [], part = `${file}.${process.pid}.part${exe}`;
  const args = ['--edition', '2024', '-C', 'opt-level=3', ...cpu, '-C', 'codegen-units=1', '-C', 'strip=symbols', '-o', part, 'worker.rs'];
  let why = '';
  // Windows: the usual toolchain needs Visual Studio's linker, the GNU one brings its own
  for (const chain of process.platform === 'win32' ? [[], ['+stable-x86_64-pc-windows-gnu']] : [[]]) {
    const r = spawnSync('rustc', [...chain, ...args], {cwd: HERE, encoding: 'utf8', windowsHide: true});
    if (r.error) throw new Error('Rust is needed to build the drawing program once: install it from https://rustup.rs and try again');
    if (!r.status) {
      fs.renameSync(part, file);
      return file;
    }
    why = r.stderr;
  }
  throw new Error(`The drawing program could not be built.${process.platform === 'win32' ? ' Without Visual Studio run this first: rustup toolchain install stable-x86_64-pc-windows-gnu\n' : '\n'}${why.slice(-1500)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(native());
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
