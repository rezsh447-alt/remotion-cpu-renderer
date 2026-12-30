/** The words, flags and settings of Remotion's command line and of remotion.config.ts, as the options of film(), still() and sequence(). */
import crypto from 'node:crypto';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {parseEnv} from 'node:util';
import esbuild from 'esbuild';
import {CACHE, HOME, ROOT} from './bundle.mjs';

/** flag: [option, kind, setting in the config file]. Kinds: n number, s text, b yes or no, l text that may be given several times. */
const FLAGS = {
  props: ['props', 's'], width: ['width', 'n', 'overrideWidth'], height: ['height', 'n', 'overrideHeight'], fps: ['fps', 'n', 'overrideFps'], duration: ['durationInFrames', 'n', 'overrideDuration'],
  codec: ['codec', 's'], 'audio-codec': ['audioCodec', 's', 'setAudioCodec'], crf: ['crf', 'n', 'setCrf'], 'pixel-format': ['pixelFormat', 's', 'setPixelFormat'], 'image-format': ['imageFormat', 's'],
  'video-bitrate': ['videoBitrate', 's', 'setVideoBitrate'], 'audio-bitrate': ['audioBitrate', 's', 'setAudioBitrate'], 'max-rate': ['encodingMaxRate', 's', 'setEncodingMaxRate'], 'buffer-size': ['encodingBufferSize', 's', 'setEncodingBufferSize'],
  'prores-profile': ['proResProfile', 's', 'setProResProfile'], 'prores-bits-per-macroblock': ['proResBitsPerMacroblock', 'n', 'setProResBitsPerMacroblock'], 'x264-preset': ['x264Preset', 's', 'setX264Preset'], gop: ['gopSize', 'n', 'setGopSize'],
  'color-space': ['colorSpace', 's', 'setColorSpace'], 'hardware-acceleration': ['hardwareAcceleration', 's', 'setHardwareAcceleration'], 'number-of-gif-loops': ['numberOfGifLoops', 'n', 'setNumberOfGifLoops'],
  muted: ['muted', 'b', 'setMuted'], 'enforce-audio-track': ['enforceAudioTrack', 'b', 'setEnforceAudioTrack'], 'prefer-lossless': ['preferLossless', 'b', 'setPreferLosslessAudio'], 'sample-rate': ['sampleRate', 'n', 'setSampleRate'], 'separate-audio-to': ['separateAudioTo', 's'],
  metadata: ['metadata', 'l', 'setMetadata'], scale: ['scale', 'n', 'setScale'], frames: ['frames', 's', 'setFrameRange'], frame: ['frame', 'n', 'setStillFrame'], 'every-nth-frame': ['everyNthFrame', 'n', 'setEveryNthFrame'], 'jpeg-quality': ['jpegQuality', 'n', 'setJpegQuality'],
  sequence: ['sequence', 'b', 'setImageSequence'], 'image-sequence-pattern': ['imageSequencePattern', 's', 'setImageSequencePattern'], output: ['output', 's', 'setOutputLocation'], overwrite: ['overwrite', 'b', 'setOverwriteOutput'], 'public-dir': ['publicDir', 's', 'setPublicDir'],
  config: ['config', 's'], 'env-file': ['envFile', 's', 'setDotEnvLocation'], log: ['log', 's', 'setLogLevel'], quiet: ['quiet', 'b'], concurrency: ['concurrency', 's', 'setConcurrency'], entry: ['entry', 's', 'setEntryPoint'], sound: ['sound', 's'], help: ['help', 'b'],
  // these only matter to the browser that Remotion opens
  'browser-executable': ['browserExecutable', 's', 'setBrowserExecutable'], 'chrome-mode': ['chromeMode', 's', 'setChromeMode'], timeout: ['timeoutInMilliseconds', 'n', 'setDelayRenderTimeoutInMilliseconds'], gl: ['gl', 's', 'setChromiumOpenGlRenderer'], 'user-agent': ['userAgent', 's', 'setChromiumUserAgent'],
  'disable-web-security': ['disableWebSecurity', 'b', 'setChromiumDisableWebSecurity'], 'ignore-certificate-errors': ['ignoreCertificateErrors', 'b', 'setChromiumIgnoreCertificateErrors'], 'dark-mode': ['darkMode', 'b', 'setChromiumDarkMode'], 'browser-help': ['browserHelp', 's'],
  // who draws 3D scenes (see card.mjs)
  gpu: ['gpu', 's'],
};
/** What Remotion's command line knows as well and what changes nothing here. */
const IDLE = {b: ['disallow-parallel-encoding', 'disable-shared-memory-capture', 'bundle-cache', 'disable-headless', 'enable-multiprocess-on-linux', 'repro', 'rspack', 'disable-ask-ai', 'disable-keyboard-shortcuts', 'is-production', 'for-seamless-aac-concatenation'],
  s: ['port', 'public-path', 'audio-latency-hint', 'chromium-flags', 'chromium-features', 'chromium-blink-features', 'media-cache-size-in-bytes', 'preferred-effect-backend', 'offthreadvideo-cache-size-in-bytes', 'offthreadvideo-video-threads', 'binaries-directory', 'license-key']};
const kindOf = (name) => FLAGS[name]?.[1] || Object.keys(IDLE).find((k) => IDLE[k].includes(name));

/** {words, given, unknown}: --a=b, --a b, --a, --no-a and -q. */
export function parse(args) {
  const words = [], given = {}, unknown = [];
  for (let i = 0; i < args.length; i++) {
    const [, flag, value] = args[i].match(/^--([\w-]+)(?:=([\s\S]*))?$/) || [];
    if (args[i] === '-q') given.quiet = true;
    else if (!flag) words.push(args[i]);
    else {
      const off = !kindOf(flag) && kindOf(flag.replace(/^no-/, '')) === 'b', name = off ? flag.slice(3) : flag, kind = kindOf(name);
      if (!kind) unknown.push(flag);
      else {
        let v = off ? false : kind === 'b' ? value === undefined || value === 'true' : value ?? args[++i];
        if (v === undefined) throw new Error(`--${flag} needs a value: --${flag}=...`);
        if (kind === 'n' && (v === '' || !Number.isFinite((v = Number(v))))) throw new Error(`--${flag} needs a number, not ${value ?? args[i]}`);
        const key = FLAGS[name]?.[0];
        if (key) given[key] = kind === 'l' ? [...(given[key] || []), v] : v;
      }
    }
  }
  return {words, given, unknown};
}
/** "5": one frame. "0-9", "100-": a range. "0,30,60": single frames. "0-9,30-59,90-": ranges in a row. */
export function framesFrom(text) {
  if (typeof text !== 'string') return text && !Array.isArray(text) && typeof text === 'object' ? {frames: text.frames} : {range: text};
  const parts = text.split(',').map((q) => q.trim().match(/^(\d+)(-(\d*))?$/));
  if (parts.some((m) => !m)) throw new Error(`--frames is a frame (5), a range (0-9 or 100-), single frames (0,30,60) or ranges (0-9,30-59), not ${text}`);
  if (parts.every((m) => m[2] === undefined)) return parts.length > 1 ? {frames: parts.map((m) => Number(m[1]))} : {range: Number(parts[0][1])};
  const all = parts.map(([, a, dash, b]) => [Number(a), dash === undefined ? Number(a) : b ? Number(b) : null]);
  return {range: all.length > 1 ? all : all[0]};
}
/** Reads --props: JSON, or the name of a JSON file. */
export function propsFrom(text) {
  if (text === undefined || text === null) return {};
  const file = path.resolve(text), json = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '') : text;
  try {
    return JSON.parse(json);
  } catch {
    throw new Error(`--props is neither JSON nor the name of a JSON file: ${text}${process.platform === 'win32' ? '\nWindows takes quotation marks away from what is typed: put the JSON into a file and use --props=props.json' : ''}`);
  }
}

/** What remotion.config.ts sets: {setCodec: 'gif', ...}. */
export async function configOf(given) {
  const all = given ? [given] : ['remotion.config.ts', 'remotion.config.js', 'remotion.config.mjs'], file = all.map((f) => path.resolve(HOME, f)).find((f) => fs.existsSync(f));
  if (!file) {
    if (given) throw new Error(`There is no ${given}`);
    return {};
  }
  const dir = path.dirname(file), stand = path.join(ROOT, 'core/compat/config.mjs');
  const out = await esbuild.build({stdin: {contents: `import ${JSON.stringify(file)}; export {settings} from ${JSON.stringify(stand)};`, resolveDir: dir}, bundle: true, write: false, format: 'cjs', platform: 'node', target: 'node22', logLevel: 'silent',
    define: {__dirname: JSON.stringify(dir), __filename: JSON.stringify(file)}, plugins: [{name: 'config', setup: (b) => {
      b.onResolve({filter: /^@remotion\/cli\/config$/}, () => ({path: stand}));
      b.onResolve({filter: /^[^./]/}, (a) => (path.isAbsolute(a.path) ? undefined : {external: true, path: a.path}));
    }}]});
  const text = out.outputFiles[0].text, at = path.join(CACHE, 'programs', `config-${crypto.createHash('sha256').update(text).digest('hex').slice(0, 20)}.cjs`);
  fs.mkdirSync(path.dirname(at), {recursive: true});
  fs.writeFileSync(at, text);
  return createRequire(import.meta.url)(at).settings;
}
/** The variables of the project's .env file and those of the system that start with REMOTION_: what the film's code finds in process.env. */
export function envOf(file) {
  const at = file ? path.resolve(file) : ['.env', '.env.local'].map((f) => path.join(HOME, f)).find((f) => fs.existsSync(f));
  if (file && !fs.existsSync(at)) throw new Error(`There is no ${file}`);
  return {...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('REMOTION_'))), ...(at ? parseEnv(fs.readFileSync(at, 'utf8')) : {})};
}

/** The options of a command: flags first, then the config file. `still`: for one picture. */
export async function options(given, still) {
  const config = await configOf(given.config), o = {...given};
  for (const [name, , set] of Object.values(FLAGS)) if (o[name] === undefined && set && config[set] !== undefined && config[set] !== null) o[name] = config[set];
  o.imageFormat ??= config[still ? 'setStillImageFormat' : 'setVideoImageFormat'] ?? config.setImageFormat;
  o.jpegQuality ??= config.setQuality;
  o.log ??= config.setLevel;
  o.usualCodec = config.setCodec;
  o.ffmpegOverride = config.overrideFfmpegCommand;
  o.webpackOverride = config.overrideWebpackConfig ?? config.overrideBundlerConfig;
  if (Array.isArray(o.metadata)) {
    o.metadata = Object.fromEntries(o.metadata.map((q) => {
      if (!q.includes('=')) throw new Error(`--metadata is key=value, not ${q}`);
      return [q.slice(0, q.indexOf('=')), q.slice(q.indexOf('=') + 1)];
    }));
  }
  if (o.publicDir) o.publicDir = path.resolve(HOME, o.publicDir);
  o.inputProps = propsFrom(o.props);
  delete o.props;
  return o;
}
