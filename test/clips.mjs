/** Makes the small videos and sounds that test/chrome/video.tsx shows, once, with FFmpeg: node test/clips.mjs */
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public/chrome'), test = (size, rate, long, more = '') => ['-f', 'lavfi', '-i', `testsrc2=s=${size}:r=${rate}:d=${long}${more}`];
const x264 = ['-c:v', 'libx264', '-crf', '14', '-pix_fmt', 'yuv420p'], tagged = (c, t, m) => ['-color_primaries', c, '-color_trc', t, '-colorspace', m, '-color_range', 'tv'];
const wide = (t) => [...test('640x360', 25, 1, ',scale=out_color_matrix=bt2020:out_range=tv,format=yuv420p10le'), '-vf', `setparams=color_primaries=bt2020:color_trc=${t}:colorspace=bt2020nc:range=tv`, '-c:v', 'libx265', '-x265-params', `log-level=error:colorprim=bt2020:transfer=${t}:colormatrix=bt2020nc`, '-crf', '18', '-tag:v', 'hvc1'];
const CLIPS = {
  'plain30.mp4': [...test('640x360', 30, 4), '-f', 'lavfi', '-i', 'sine=f=440:d=4:r=48000', ...x264, '-g', '30', '-bf', '2', '-c:a', 'aac', '-shortest'],
  'hd25.mp4': [...test('1280x720', 25, 4), '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', ...tagged('bt709', 'bt709', 'bt709'), ...x264, '-g', '50'],
  'loose.mp4': [...test('1280x720', 25, 1), ...x264],
  'clear.webm': [...test('320x180', 24, 2, ",format=yuva420p,geq=lum='p(X,Y)':cb='p(X,Y)':cr='p(X,Y)':a='255*X/W'"), '-c:v', 'libvpx-vp9', '-b:v', '1M', '-pix_fmt', 'yuva420p'],
  'hlg.mp4': wide('arib-std-b67'),
  'pq.mp4': wide('smpte2084'),
  'turned.mp4': ['-display_rotation', '90', '-i', path.join(dir, 'plain30.mp4'), '-c', 'copy', '-t', '2'],
};
export function clips() {
  for (const [name, args] of Object.entries(CLIPS)) {
    if (fs.existsSync(path.join(dir, name))) continue;
    const r = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args, path.join(dir, name)], {encoding: 'utf8', windowsHide: true});
    if (r.status) throw new Error(`${name}: ${r.stderr}`);
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) clips();
