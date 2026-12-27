/** The kinds of files a film can become, under the names Remotion gives them, and what FFmpeg has to be told for each. */
import {spawnSync} from 'node:child_process';
import path from 'node:path';

const EIGHT = ['yuv420p', 'yuv422p', 'yuv444p'], ALL = [...EIGHT, ...EIGHT.map((p) => `${p}10le`)];
const H264 = {encoder: 'libx264', crf: [18, 1, 51], pix: ALL, even: true, piece: 'mp4'};
/** `crf`: the usual one, the least and the most; `sound`: the usual coding of the sound; `files`: the endings such a file may have, with
 *  the codings of sound that go into each, the usual one first; `piece`: the kind of file its parts are kept in; `lanes`: how many parts
 *  are encoded side by side, for encoders that leave most of the processor idle. */
export const CODECS = {
  h264: {...H264, sound: 'aac', files: {mp4: ['aac', 'mp3'], mkv: ['aac', 'mp3', 'pcm-16'], mov: ['aac', 'mp3', 'pcm-16']}},
  'h264-mkv': {...H264, sound: 'pcm-16', files: {mkv: ['pcm-16', 'mp3']}},
  'h264-ts': {...H264, sound: 'aac', files: {ts: ['aac', 'pcm-16']}},
  h265: {encoder: 'libx265', crf: [23, 0, 51], pix: ALL, even: true, piece: 'mp4', sound: 'aac', files: {mp4: ['aac'], mkv: ['aac', 'pcm-16'], hevc: ['aac']}},
  vp8: {encoder: 'libvpx', crf: [9, 4, 63], pix: ['yuv420p', 'yuva420p'], piece: 'webm', lanes: 4, sound: 'opus', files: {webm: ['opus'], mkv: ['pcm-16']}},
  vp9: {encoder: 'libvpx-vp9', crf: [28, 0, 63], pix: ['yuva420p', ...ALL], piece: 'webm', lanes: 3, sound: 'opus', files: {webm: ['opus'], mkv: ['pcm-16']}},
  av1: {encoder: 'libaom-av1', crf: [30, 0, 63], pix: ALL, even: true, piece: 'mp4', lanes: 4, sound: 'aac', files: {mp4: ['aac'], webm: ['opus'], mkv: ['aac', 'opus', 'pcm-16']}},
  prores: {encoder: 'prores_ks', pix: ['yuv422p10le', 'yuv444p10le', 'yuva444p10le'], piece: 'mov', sound: 'pcm-16', files: {mov: ['pcm-16', 'aac'], mkv: ['pcm-16', 'aac'], mxf: ['pcm-16', 'aac']}},
  gif: {encoder: 'gif', pix: ['bgra'], piece: 'mkv', files: {gif: []}},
  mp3: {sound: 'mp3', files: {mp3: ['mp3'], wav: ['pcm-16']}},
  aac: {sound: 'aac', files: {aac: ['aac'], m4a: ['aac'], m4b: ['aac'], '3gp': ['aac'], mpg: ['aac'], mpeg: ['aac'], wav: ['pcm-16']}},
  wav: {sound: 'pcm-16', files: {wav: ['pcm-16']}},
};
const SOUNDS = {aac: 'aac', mp3: 'libmp3lame', opus: 'libopus', 'pcm-16': 'pcm_s16le'};
/** What an ending stands for when nothing else is said, and what FFmpeg calls such a file. */
const USUAL = {mp4: 'h264', mov: 'prores', mkv: 'h264-mkv', webm: 'vp8', ts: 'h264-ts', hevc: 'h265', mxf: 'prores', gif: 'gif', mp3: 'mp3', wav: 'wav', aac: 'aac', m4a: 'aac', m4b: 'aac', '3gp': 'aac', mpg: 'aac', mpeg: 'aac'};
const MUXER = {mp4: 'mp4', mov: 'mov', mkv: 'matroska', webm: 'webm', ts: 'mpegts', hevc: 'hevc', mxf: 'mxf', gif: 'gif', mp3: 'mp3', wav: 'wav', aac: 'adts', mpg: 'adts', mpeg: 'adts', m4a: 'mp4', m4b: 'mp4', '3gp': 'mp4', opus: 'opus'};
const BRAND = {m4a: 'M4A ', m4b: 'M4B ', '3gp': '3gp4'}, PROFILES = {proxy: 0, light: 1, standard: 2, hq: 3, 4444: 4, '4444-xq': 5};
/** Matrix, primaries and transfer as FFmpeg calls them, and the matrix for the drawing process. Only the matrix differs, as in Remotion: the
 *  colours stay those of a screen (BT.709), so that is what the file says, and a player shows them right. */
const TAGS = {bt709: ['bt709', 'bt709', 'bt709', 'bt709'], bt601: ['smpte170m', 'bt709', 'bt709', 'bt601'], 'bt2020-ncl': ['bt2020nc', 'bt709', 'bt709', 'bt2020']};

/** What a server calls such a file. */
export const TYPES = {mp4: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska', webm: 'video/webm', ts: 'video/mp2t', hevc: 'video/hevc', mxf: 'application/mxf', gif: 'image/gif', mp3: 'audio/mpeg', wav: 'audio/wav', aac: 'audio/aac', m4a: 'audio/mp4', m4b: 'audio/mp4', '3gp': 'audio/3gpp',
  png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp', pdf: 'application/pdf'};
export const ending = (file) => path.extname(String(file || '')).slice(1).toLowerCase() || null;
/** The codec: what was asked for, else what the file's name says, else what the composition or the config file prefers. */
export function codecOf({codec, out, composition, config}) {
  const e = ending(out), fits = (c) => c && (!e || !USUAL[e] || e in CODECS[c].files);
  for (const c of [codec, composition, config]) if (c && !CODECS[c]) throw new Error(`There is no codec "${c}". There are: ${Object.keys(CODECS).join(', ')}`);
  if (codec && !fits(codec)) throw new Error(`A ${codec} film cannot be a .${e} file: its name has to end in ${Object.keys(CODECS[codec].files).map((q) => `.${q}`).join(' or ')}`);
  return codec || [composition, config].find(fits) || USUAL[e] || 'h264';
}
/** Its sound in a file with the ending `end`: 'aac', 'mp3', 'opus', 'pcm-16', or null when it can have none. */
export function soundOf(codec, {audioCodec, separateAudioTo, preferLossless}, end) {
  const {sound, files} = CODECS[codec], all = [...new Set(Object.values(files).flat())];
  if (!sound) return null;
  const e = ending(separateAudioTo), own = {aac: 'aac', m4a: 'aac', m4b: 'aac', '3gp': 'aac', mp3: 'mp3', opus: 'opus', wav: 'pcm-16'}[e], asked = preferLossless ? 'pcm-16' : audioCodec;
  if (separateAudioTo && !own) throw new Error(`The sound cannot be written to a .${e} file`);
  if (own && asked && own !== asked) throw new Error(`${separateAudioTo} cannot hold ${asked}`);
  const pick = asked || own || (files[end] && !files[end].includes(sound) ? files[end][0] : sound);
  if (!all.includes(pick)) throw new Error(`A ${codec} film cannot have ${pick} sound, only ${all.join(' or ')}`);
  return pick;
}
/** The usual ending of a file with this codec and sound. */
export const endingOf = (codec, sound) => Object.entries(CODECS[codec].files).find(([, s]) => !sound || !s.length || s.includes(sound))?.[0];

const bitrate = (v, name) => {
  if (v !== undefined && v !== null && !/^\d+(\.\d+)?[kKmM]?$/.test(String(v))) throw new Error(`"${name}" is a number with K or M, such as 4M, not ${v}`);
  return v;
};
/** The pixel format that is used in place of one that the encoder does not know. */
const nearest = (pix, list) => {
  const plain = pix.replace('yuva', 'yuv'), size = plain.match(/4\d\d/)[0];
  return [pix, plain, plain.replace('10le', ''), `${plain}10le`].find((p) => list.includes(p)) || list.find((p) => p.includes(size) && !p.includes('yuva')) || list.find((p) => !p.includes('yuva'));
};
const able = new Map();
/** Whether an encoder that works on the graphics card is there and does. */
const works = (encoder) => {
  if (!able.has(encoder)) able.set(encoder, !spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=s=320x240:r=30', '-frames:v', '3', '-pix_fmt', 'yuv420p', '-c:v', encoder, '-f', 'null', '-'], {windowsHide: true}).status);
  return able.get(encoder);
};

/** How the pictures of a film are encoded: {pix, matrix, clear, lanes, piece, args(size, fps, file)}. `clear`: the background is left out. */
export function pictures(codec, o) {
  // VP8 knows no other colours than those of BT.601
  const c = CODECS[codec], space = !o.colorSpace || o.colorSpace === 'default' ? (codec === 'vp8' ? 'bt601' : 'bt709') : o.colorSpace, tags = TAGS[space];
  if (!tags) throw new Error(`There is no color space "${space}". There are: ${Object.keys(TAGS).join(', ')}`);
  for (const k of ['videoBitrate', 'encodingMaxRate', 'encodingBufferSize']) bitrate(o[k], k);
  const wish = o.pixelFormat || (/^4444/.test(o.proResProfile || '') ? 'yuv444p10le' : 'yuv420p');
  if (!/^yuva?(420p|422p|444p|420p10le|422p10le|444p10le)$/.test(wish) || (wish.includes('yuva') && !['yuva420p', 'yuva444p10le'].includes(wish))) throw new Error(`There is no pixel format "${wish}"`);
  if (wish === 'yuva420p' && !c.pix.includes(wish)) throw new Error(`Pixel format yuva420p goes with vp8 and vp9, not with ${codec}`);
  const clear = wish.includes('yuva') || (codec === 'gif' && o.imageFormat === 'png'), pix = codec === 'gif' ? 'bgra' : nearest(wish, c.pix);
  if (clear && o.imageFormat === 'jpeg') throw new Error(`Pixel format ${wish} is transparent, and JPEG is not: use --image-format=png`);
  if (o.proResProfile && codec !== 'prores') throw new Error(`A ProRes profile goes with the codec prores, not with ${codec}`);
  if (o.x264Preset && c.encoder !== 'libx264') throw new Error(`"x264Preset" goes with h264, not with ${codec}`);
  let {encoder} = c;
  const hard = o.hardwareAcceleration && o.hardwareAcceleration !== 'disable' && (process.platform === 'darwin' ? {h264: 'h264_videotoolbox', h265: 'hevc_videotoolbox', prores: 'prores_videotoolbox'} : {h264: 'h264_nvenc', h265: 'hevc_nvenc'})[codec];
  if (hard && o.crf === undefined && !o.encodingMaxRate && !o.encodingBufferSize && works(hard)) encoder = hard;
  else if (o.hardwareAcceleration === 'required') throw new Error(`This computer has no hardware encoder for ${codec}, or it cannot follow the quality that was asked for`);
  const set = [];
  if (encoder === c.encoder && c.crf) {
    const [usual, least, most] = c.crf;
    if (o.crf !== undefined && o.crf !== null && o.videoBitrate) throw new Error('Either "crf" or "videoBitrate", not both');
    if (o.crf !== undefined && o.crf !== null && !(o.crf >= least && o.crf <= most)) throw new Error(`The crf of ${codec} goes from ${least} to ${most}, not ${o.crf}`);
    if (!o.videoBitrate) set.push('-crf', String(o.crf ?? usual));
  } else if (o.crf !== undefined && o.crf !== null) throw new Error(`${codec} has no crf`);
  if (o.encodingMaxRate && !o.encodingBufferSize) throw new Error('"encodingMaxRate" needs "encodingBufferSize"');
  if (c.crf && o.videoBitrate) set.push('-b:v', String(o.videoBitrate));
  if (o.encodingMaxRate) set.push('-maxrate', String(o.encodingMaxRate));
  if (o.encodingBufferSize) set.push('-bufsize', String(o.encodingBufferSize));
  if (o.gopSize) set.push('-g', String(o.gopSize));
  if (o.x264Preset) set.push('-preset', o.x264Preset);
  if (codec === 'prores') {
    const profile = PROFILES[o.proResProfile ?? (pix.includes('444') ? '4444' : 'hq')];
    if (profile === undefined) throw new Error(`There is no ProRes profile "${o.proResProfile}". There are: ${Object.keys(PROFILES).join(', ')}`);
    if (o.proResBitsPerMacroblock) set.push('-bits_per_mb', String(o.proResBitsPerMacroblock));
    set.push('-profile:v', String(profile));
  }
  if (codec === 'vp9') set.push('-row-mt', '1');
  if (pix === 'yuva420p') set.push('-auto-alt-ref', '0');
  if (encoder === 'libx265') set.push('-x265-params', 'log-level=error');
  const colours = ['-colorspace', tags[0], '-color_primaries', tags[1], '-color_trc', tags[2], '-color_range', 'tv'];
  return {codec, encoder, pix, matrix: tags[3], clear, lanes: c.lanes || 1, piece: c.piece, args: ({w, h}, fps, file) => ['-nostdin', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', pix, '-s', `${w}x${h}`, '-r', String(fps), ...(codec === 'gif' ? [] : colours), '-i', '-',
    ...(codec === 'gif' ? ['-c:v', 'ffv1', '-level', '3', '-g', '1', '-pix_fmt', pix] : ['-c:v', encoder, ...set, ...colours, '-pix_fmt', pix]),
    ...(/mp4|mov/.test(c.piece) ? ['-video_track_timescale', '90000'] : []), '-f', MUXER[c.piece], file]};
}
/** How the sound is encoded. */
const soundArgs = (sound, o) => ['-c:a', SOUNDS[sound], ...(sound === 'pcm-16' ? [] : ['-b:a', String(bitrate(o.audioBitrate, 'audioBitrate') || '320k')]), ...(sound === 'aac' ? ['-cutoff', '18000'] : []), '-ar', String(sound === 'opus' ? 48000 : o.sampleRate || 48000)];
const notes = (o) => Object.entries(o.metadata || {}).flatMap(([k, v]) => ['-metadata', `${k}=${v}`]);
const container = (e, codec) => [...(BRAND[e] ? ['-brand', BRAND[e]] : []), ...(/^(mp4|mov|m4a|m4b|3gp)$/.test(e) ? ['-movflags', '+faststart'] : []), ...(codec === 'h265' && /mp4|mov/.test(e) ? ['-tag:v', 'hvc1'] : []), '-f', MUXER[e]];

/** The FFmpeg calls that make `file` (whose name ends in `e`) of a list of finished parts and a WAV file; either may be null. */
export function join({codec, sound, list, wav, file, e, o, fps, clear, temp}) {
  const start = ['-nostdin', '-v', 'error', '-y'], parts = list ? ['-f', 'concat', '-safe', '0', '-i', list] : [];
  if (codec === 'gif') {
    const loops = o.numberOfGifLoops === undefined || o.numberOfGifLoops === null ? 0 : o.numberOfGifLoops || -1;
    // the best 255 colours of the whole film first
    return [[...start, ...parts, '-vf', 'palettegen', temp], [...start, ...parts, '-i', temp, '-lavfi', 'paletteuse', '-loop', String(loops), ...notes(o), '-f', 'gif', file]];
  }
  const track = wav && sound && e !== 'hevc';
  return [[...start, ...parts, ...(track ? ['-i', wav] : []), ...(list ? ['-map', '0:v', '-c:v', 'copy'] : []), ...(track ? ['-map', `${list ? 1 : 0}:a`, ...soundArgs(sound, o)] : ['-an']), '-map_metadata', '-1',
    ...(list && clear && /^vp/.test(codec) ? ['-metadata:s:v:0', 'alpha_mode=1'] : []), ...(list && /^(mp4|mov)$/.test(e) ? ['-video_track_timescale', '90000'] : []), ...(list ? ['-r', String(fps)] : []), ...notes(o), ...container(e, codec), file]];
}
