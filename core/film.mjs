/** A whole film: in pieces, so that a stop costs only the piece it interrupts, then joined with its
 *  sound and checked. */
import {spawnSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {CACHE, composition, HOME, ROOT} from './bundle.mjs';
import {discard} from './render.mjs';

const run = (cmd, args) => {
  const r = spawnSync(cmd, args, {encoding: 'utf8', windowsHide: true, maxBuffer: 2 ** 28});
  if (r.status) throw new Error(`${cmd}: ${String(r.stderr || r.error).slice(-600)}`);
  return r.stdout;
};
const files = (dir, ok) => fs.readdirSync(dir, {withFileTypes: true, recursive: true}).filter((e) => e.isFile() && ok.test(e.name)).map((e) => path.join(e.parentPath, e.name)).sort();
/** Changes with everything a finished piece depends on: the film's code, this renderer, and the pictures it may load. */
function fingerprint(program, choices, publicDir) {
  const h = crypto.createHash('sha256').update(program.hash).update(JSON.stringify(choices));
  for (const f of [...files(path.join(ROOT, 'core'), /\.mjs$/), ...files(path.join(ROOT, 'native'), /\.rs$/)]) h.update(fs.readFileSync(f));
  if (fs.existsSync(publicDir)) for (const f of files(publicDir, /\.(png|jpe?g)$/i)) h.update(`${f}${fs.statSync(f).size}${fs.statSync(f).mtimeMs}`);
  return h.digest('hex').slice(0, 12);
}
/** True when process `id` runs, and did so at `time`: Windows gives the number of an ended process to the next one. */
function runs(id, time) {
  try {
    if (!(id > 0) || id === process.pid || !process.kill(id, 0)) return false;
  } catch {
    return false;
  }
  if (process.platform !== 'win32') return true;
  const r = spawnSync('powershell', ['-NoProfile', '-Command', `([DateTimeOffset](Get-Process -Id ${id}).StartTime).ToUnixTimeMilliseconds()`], {encoding: 'utf8', windowsHide: true});
  return !(Number(r.stdout) > time + 2000);
}
/** Only one film at a time: two would fight over memory. */
function lock() {
  const file = path.join(CACHE, 'film.lock');
  fs.mkdirSync(CACHE, {recursive: true});
  for (let i = 0; ; i++) {
    try {
      fs.writeFileSync(file, String(process.pid), {flag: 'wx'});
      return () => fs.rmSync(file, {force: true});
    } catch (e) {
      if (e.code !== 'EEXIST' || i > 2) throw e;
    }
    const other = Number(fs.readFileSync(file, 'utf8'));
    if (runs(other, fs.statSync(file).mtimeMs)) throw new Error(`Another film of this project is being rendered (process ${other})`);
    fs.rmSync(file, {force: true});
  }
}
/** Old programs, and pieces of renders that nobody took up again for three days, only take room on the disk. */
function tidy(days = 3) {
  for (const d of ['programs', 'pieces'].map((n) => path.join(CACHE, n)).filter((d) => fs.existsSync(d))) {
    for (const f of fs.readdirSync(d).map((n) => path.join(d, n))) if (Date.now() - fs.statSync(f).mtimeMs > days * 864e5) fs.rmSync(f, {recursive: true, force: true});
  }
}
/** Every frame there, evenly spaced, the joints of the pieces included. */
function check(file, frames, fps) {
  const at = run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file]).split(/\r?\n/).filter(Boolean).map(parseFloat).sort((a, b) => a - b);
  if (at.length !== frames) throw new Error(`${file} has ${at.length} frames instead of ${frames}`);
  const wrong = at.findIndex((t, i) => Math.abs(t - at[0] - i / fps) > 0.002);
  if (wrong >= 0) throw new Error(`${file}: frame ${wrong} is shown at ${at[wrong]} s instead of ${(at[0] + wrong / fps).toFixed(3)} s`);
}

/** Renders composition `id` to `out`. `sound`: a file, false for none, or undefined for the one the film plays itself.
 *  Finished pieces of an interrupted render are used again. */
export async function film(studio, id, out, {from = 0, to, scale = 1, quality = 17, sound, piece = 480, props = {}, entry, publicDir = path.join(HOME, 'public'), progress} = {}) {
  const start = performance.now(), program = await composition(id, {props, publicDir, entry}), {fps} = program;
  to = Math.min(to ?? program.frames, program.frames);
  if (!(from >= 0 && from < to)) throw new Error(`${id} has the frames 0 to ${program.frames - 1}`);
  out = path.resolve(out);
  const open = lock();
  try {
    tidy();
    let track = null, note = '';
    if (sound) track = {file: path.resolve(sound), at: from};
    else if (sound === undefined) {
      const heard = await studio.sounds(program, from);
      if (heard.length > 1 || heard.some((s) => !s.plain)) throw new Error(`${id} plays ${heard.map((s) => s.src.replace('public:', '')).join(' and ')} in its own way: mix that first and give the mix, or ask for a silent film`);
      if (heard.length) track = {file: path.resolve(publicDir, heard[0].src.replace(/^public:/, '')), at: heard[0].at};
    }
    if (track && !fs.existsSync(track.file)) throw new Error(`There is no sound at ${track.file}`);
    const choices = {from, to, scale, quality, piece}, dir = path.join(CACHE, 'pieces', `${id}-${fingerprint(program, choices, publicDir)}`);
    fs.mkdirSync(dir, {recursive: true});
    for (const f of fs.readdirSync(dir)) if (/\.(part|log)$/.test(f)) await discard(path.join(dir, f.replace(/\.\w+$/, '')));
    const r = await studio.video(program, (a, b) => path.join(dir, `${String(a).padStart(6, '0')}-${String(b).padStart(6, '0')}.mp4`), {from, to, scale, quality, cut: piece, progress});
    const more = r.sounds.filter((s) => !track || path.resolve(publicDir, s.src.replace(/^public:/, '')) !== track.file);
    if (more.length && sound === undefined) note = `The film also plays ${more.map((s) => `${s.src.replace('public:', '')} (from frame ${s.frame})`).join(', ')}: that is not in the file`;
    const list = path.join(dir, 'list.txt'), part = `${out}.part`, dur = (to - from) / fps;
    fs.mkdirSync(path.dirname(out), {recursive: true});
    fs.writeFileSync(list, r.files.map((f) => `file '${path.basename(f)}'\n`).join(''));
    run('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, ...(track ? ['-ss', (track.at / fps).toFixed(6), '-i', track.file, '-map', '0:v', '-map', '1:a', '-af', `apad,atrim=end=${dur.toFixed(6)}`, '-c:a', 'aac', '-b:a', '320k'] : ['-an']),
      '-c:v', 'copy', '-movflags', '+faststart', '-f', 'mp4', part]);
    check(part, to - from, fps);
    fs.renameSync(part, out);
    fs.rmSync(dir, {recursive: true, force: true, maxRetries: 10, retryDelay: 200});
    return {...r, file: out, seconds: +((performance.now() - start) / 1000).toFixed(1), length: dur, mb: +(fs.statSync(out).size / 2 ** 20).toFixed(1), sound: track && track.file, note};
  } finally {
    open();
  }
}
