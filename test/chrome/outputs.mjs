/** Makes the same film in every kind of file with Remotion and with this renderer and compares what is in the files: streams and tags,
 *  frames, colours, transparency, sound, size:
 *    node test/chrome/outputs.mjs [file name ...]     --part=1/3: every third one, to run three at a time
 *  Remotion's packages and browser are looked for as in check.mjs. Its files are kept for the next time. */
import {spawnSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as browser from '../../core/browser.mjs';
import {CACHE, HOME} from '../../core/bundle.mjs';
import {film, sequence, still} from '../../core/film.mjs';
import {codecOf, ending} from '../../core/output.mjs';
import {Studio} from '../../core/render.mjs';

const publicDir = path.join(HOME, 'test/public'), entry = path.join(HOME, 'test/chrome/outputs.tsx'), dir = path.join(CACHE, 'chrome/outputs'), clear = {id: 'Clear'};
const KINDS = {
  'a.mp4': {}, 'b.mov': {codec: 'h264', audioCodec: 'pcm-16'}, 'c.mkv': {}, 'd.ts': {}, 'e.mp4': {crf: 30, x264Preset: 'veryfast', gopSize: 10}, 'f.mp4': {videoBitrate: '1M', encodingMaxRate: '2M', encodingBufferSize: '2M'}, 'g.mp4': {pixelFormat: 'yuv444p10le'},
  'h.mp4': {colorSpace: 'bt601'}, 'i.mp4': {colorSpace: 'bt2020-ncl', pixelFormat: 'yuv420p10le'}, 'j.mp4': {scale: 0.5, everyNthFrame: 3, audioCodec: 'mp3', audioBitrate: '256k'}, 'k.mp4': {muted: true, frameRange: [10, 29]}, 'l.mp4': {codec: 'h265'}, 'm.hevc': {},
  'n.webm': {codec: 'vp8'}, 'o.webm': {codec: 'vp9'}, 'p.webm': {...clear, codec: 'vp8', pixelFormat: 'yuva420p', imageFormat: 'png'}, 'q.webm': {...clear, codec: 'vp9', pixelFormat: 'yuva420p', imageFormat: 'png'}, 'r.mp4': {codec: 'av1', frameRange: [0, 3]}, 's.webm': {codec: 'av1', audioCodec: 'opus', frameRange: [0, 3]},
  't.mov': {}, 'u.mov': {...clear, proResProfile: '4444', pixelFormat: 'yuva444p10le', imageFormat: 'png'}, 'v.mkv': {codec: 'prores', proResProfile: 'light'}, 'x.gif': {everyNthFrame: 2, numberOfGifLoops: 1}, 'y.gif': {...clear, imageFormat: 'png'},
  'sa.mp3': {}, 'sb.wav': {}, 'sc.aac': {}, 'sd.m4a': {}, 'se.wav': {sampleRate: 44100}, 'sf.mp4': {preferLossless: true, codec: 'h264', _end: 'mkv'}, 'sg.mp4': {separateAudioTo: 'apart.mp3'}, 'ra.mp4': {frameRange: [[0, 9], [30, null]]},
  '1.png': {}, '2.jpeg': {}, '3.webp': {}, '4.png': {...clear, scale: 2}, '5.jpeg': {jpegQuality: 30}, '6.webp': {...clear, jpegQuality: 60},
};
const args = process.argv.slice(2), [part, of] = (args.find((a) => a.startsWith('--part='))?.slice(7) || '1/1').split('/').map(Number), only = args.filter((a) => !a.startsWith('--'));
const run = (cmd, a) => {
  const r = spawnSync(cmd, ['-v', 'error', ...a], {maxBuffer: 2 ** 30});
  if (r.status) throw new Error(`${cmd}: ${String(r.stderr).slice(-400)}`);
  return r.stdout;
};
const tone = path.join(publicDir, 'chrome/outputs.wav');
if (!fs.existsSync(tone)) run('ffmpeg', ['-f', 'lavfi', '-i', "aevalsrc='0.3*sin(2*PI*440*t)+0.5*exp(-60*mod(t,0.25))*sin(2*PI*1800*t)|0.3*sin(2*PI*660*t)*(0.5+0.5*sin(5*t))':s=48000:d=3", '-c:a', 'pcm_s16le', tone]);
const probe = (f) => JSON.parse(run('ffprobe', ['-count_packets', '-show_streams', '-show_format', '-of', 'json', f]));
const decoder = {vp8: 'libvpx', vp9: 'libvpx-vp9'}, isStill = (n) => /\.(png|jpeg|webp)$/.test(n);
/** Pictures as rgba, some of them. */
const look = (f, v, frames) => run('ffmpeg', [...(decoder[v.codec_name] ? ['-c:v', decoder[v.codec_name]] : []), '-i', f, '-vf', `select=${frames.map((n) => `eq(n\\,${n})`).join('+')},scale=flags=accurate_rnd+full_chroma_int+bicubic`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
/** Signal to noise between two pictures over black, and the mean difference of their transparency. */
const compare = (a, b) => {
  let s = 0, t = 0;
  for (let i = 0; i < a.length; i += 4) {
    for (let c = 0; c < 3; c++) s += ((a[i + c] * a[i + 3] - b[i + c] * b[i + 3]) / 255) ** 2;
    t += Math.abs(a[i + 3] - b[i + 3]);
  }
  return {db: s ? 10 * Math.log10((255 ** 2 * 0.75 * a.length) / s) : 99, alpha: (4 * t) / a.length};
};
const listen = (f) => {
  const b = run('ffmpeg', ['-i', f, '-map', '0:a:0', '-ac', '2', '-ar', '48000', '-f', 'f32le', '-']);
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
};
/** What there is to hear, worked out from the file and the volume in outputs.tsx. */
const wanted = (ranges) => {
  const all = listen(tone), out = new Float32Array(3200 * ranges.reduce((n, [a, b]) => n + b + 1 - a, 0));
  let to = 0;
  for (const [a, b] of ranges) for (let i = a * 1600; i < (b + 1) * 1600; i++, to += 2) for (const c of [0, 1]) out[to + c] = all[2 * i + c] * (0.4 + (0.01 * i) / 1600);
  return out;
};
/** How alike two sounds are, how many samples one is late, how loud it is against the other. */
const hear = (a, b) => {
  const all = Math.min(a.length, b.length), short = all < 30000, n = all - (short ? 0 : 4800), at = (d) => {
    let ab = 0, aa = 0, bb = 0;
    for (let i = short ? 1600 : 9600; i < n; i++) {
      const p = a[i], q = b[i + 2 * d];
      ab += p * q;
      aa += p * p;
      bb += q * q;
    }
    return {like: ab / Math.sqrt(aa * bb || 1), loud: Math.sqrt(bb / (aa || 1)), late: d};
  };
  let best = at(0);
  for (let d = 1; d <= 2200 && best.like < 0.999; d++) {
    const q = at(d);
    if (q.like > best.like) best = q;
  }
  return best;
};
const KEYS = ['codec_name', 'profile', 'pix_fmt', 'width', 'height', 'r_frame_rate', 'color_space', 'color_primaries', 'color_transfer', 'color_range', 'has_b_frames', 'codec_tag_string', 'sample_rate', 'channels', 'sample_fmt', 'time_base', 'nb_read_packets'];

const stamp = crypto.createHash('sha256').update(fs.readFileSync(entry)).digest('hex').slice(0, 10), studio = new Studio({workers: 3, say: () => {}});
let bad = 0;
for (const [name, given] of Object.entries(KINDS).filter(([n], i) => (only.length ? only.includes(n) : i % of === part - 1))) {
  const {id = 'Full', _end, ...o} = given, key = crypto.createHash('sha256').update(JSON.stringify(given)).digest('hex').slice(0, 8), file = _end ? name.replace(/\w+$/, _end) : name, theirs = path.join(dir, `${stamp}-${key}-${file}`), ours = path.join(dir, `ours-${file}`), said = [];
  fs.mkdirSync(dir, {recursive: true});
  const base = {entry, publicDir}, apart = o.separateAudioTo && {them: path.join(dir, `${stamp}-${key}-${o.separateAudioTo}`), us: path.join(dir, `ours-${o.separateAudioTo}`)};
  try {
    if (isStill(file)) {
      if (!fs.existsSync(theirs)) fs.writeFileSync(theirs, await browser.still(id, {...base, frame: 20, format: ending(file), scale: 1, ...o}));
      await still(studio, id, ours, {...base, ...o, frame: 20, browserHelp: 'never'});
    } else {
      const codec = codecOf({codec: o.codec, out: file});
      if (!fs.existsSync(theirs)) {
        await browser.media(id, path.join(dir, `part-${process.pid}-${file}`), {...base, concurrency: 2, colorSpace: 'bt709', ...o, codec, ...(apart ? {separateAudioTo: apart.them} : {})});
        fs.renameSync(path.join(dir, `part-${process.pid}-${file}`), theirs);
      }
      const r = await film(studio, id, ours, {...base, ...o, browserHelp: 'never', ...(apart ? {separateAudioTo: apart.us} : {})});
      if (r.warnings.length) said.push(...r.warnings);
    }
    const a = probe(theirs), b = probe(ours), facts = [];
    if (a.streams.length !== b.streams.length) said.push(`${b.streams.length} streams instead of ${a.streams.length}`);
    a.streams.forEach((s, i) => KEYS.forEach((k) => {
      const [p, q] = [s[k], b.streams[i]?.[k]];
      // Remotion rounds the sound up to whole packets, names VP8's colours BT.709, which players that go by the picture's own data do not follow,
      // leaves some tags out, writes H.265 in the way that Apple's players do not open, passes the full range of its JPEG frames on in BT.601,
      // and ends the sound early when frames are left out
      if (p === q || (s.codec_type === 'audio' && k === 'nb_read_packets' && Math.abs(p - q) < 3) || (s.codec_name === 'vp8' && /^color_/.test(k)) || (/^color_/.test(k) && p === undefined) || (q === 'hvc1' && p === 'hev1') || (k === 'time_base' && ending(file) === 'mov')
        || (o.colorSpace === 'bt601' && `${p} ${q}`.match(/^(yuvj420p yuv420p|bt470bg smpte170m|pc tv)$/)) || (o.everyNthFrame && s.codec_type === 'audio' && k === 'nb_read_packets')) return;
      said.push(`${k} ${q} instead of ${p}`);
    }));
    if (Math.abs(a.format.duration - b.format.duration) > (a.streams.some((s) => s.codec_type === 'audio') ? 0.05 : 0.0015)) said.push(`${Number(b.format.duration).toFixed(3)} s instead of ${Number(a.format.duration).toFixed(3)}`);
    const v = [a, b].map((q) => q.streams.find((s) => s.codec_type === 'video'));
    if (v[0] && v[1]) {
      const n = Number(v[0].nb_read_packets), some = isStill(file) ? [0] : [0, Math.floor(n / 3), n - 1], list = o.frameRange ? null : o.everyNthFrame || 1;
      const [p, q] = [look(theirs, v[0], some), look(ours, v[1], some)];
      if (p.length !== q.length) said.push(`${q.length} bytes of pictures instead of ${p.length}`);
      else {
        const {db, alpha} = compare(p, q);
        facts.push(`pictures ${db.toFixed(1)} dB`);
        if (alpha > 0.0001) facts.push(`transparency ${alpha.toFixed(2)}`);
        // which of the two is nearer to the frames themselves
        if (list && !isStill(file)) {
          const truth = [];
          await sequence(studio, id, null, {...base, browserHelp: 'never', imageFormat: 'png', frames: some.map((i) => i * list), scale: o.scale ?? 1, each: (bytes, f) => truth.push([f, spawnSync('ffmpeg', ['-v', 'error', '-i', '-', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], {input: bytes, maxBuffer: 2 ** 28}).stdout])});
          const t = Buffer.concat(truth.sort((x, y) => x[0] - y[0]).map((x) => x[1]));
          if (t.length === p.length) {
            const [x, y] = [compare(t, p), compare(t, q)];
            facts.push(`against the frames: Remotion ${x.db.toFixed(1)}, here ${y.db.toFixed(1)} dB${x.alpha > 0.0001 ? `, transparency ${x.alpha.toFixed(2)} and ${y.alpha.toFixed(2)}` : ''}`);
            if (y.db < x.db - 0.7 || y.alpha > x.alpha + 0.2) said.push('further from the frames than Remotion');
          }
        } else if (db < (isStill(file) ? 34 : 30)) said.push('the pictures differ');
      }
    }
    for (const [x, y] of [[theirs, ours], ...(apart ? [[apart.them, apart.us]] : [])]) {
      if (![x, y].every((f) => probe(f).streams.some((s) => s.codec_type === 'audio'))) continue;
      const all = wanted([o.frameRange ?? [0, 44]].flat(typeof o.frameRange?.[0] === 'number' || !o.frameRange ? 0 : 1).map(([p, q]) => [p, q ?? 44])), [g, h] = [x, y].map((f) => hear(all, listen(f)));
      facts.push(`sound against the right one: Remotion ${g.like.toFixed(4)} x${g.loud.toFixed(3)}${g.late ? ` late by ${g.late}` : ''}, here ${h.like.toFixed(4)} x${h.loud.toFixed(3)}${h.late ? ` late by ${h.late}` : ''}`);
      if (h.like < Math.min(0.998, g.like) || Math.abs(h.loud - 1) > 0.02 || h.late > g.late) said.push('the sound is worse than from Remotion');
    }
    const size = fs.statSync(ours).size / fs.statSync(theirs).size;
    facts.push(`size ${size.toFixed(2)}`);
    console.log(`${said.length ? '-' : '+'} ${name.padEnd(8)} ${facts.join('; ')}${said.map((t) => `\n      ${t}`).join('')}`);
  } catch (e) {
    said.push(e.message);
    console.log(`- ${name.padEnd(8)} FAILED: ${e.message.length > 500 ? `${e.message.slice(0, 80)} ... ${e.message.slice(-420)}` : e.message}`);
  }
  if (said.length) bad++;
}
await studio.close();
console.log(bad ? `${bad} differ` : 'all as Remotion makes them');
process.exit(bad ? 1 : 0);
