/** The types of Remotion's own functions; they need @remotion/bundler and @remotion/renderer in the project, and are `any` without them. */
import type * as Bundler from '@remotion/bundler';
import type * as Renderer from '@remotion/renderer';

export declare const bundle: typeof Bundler.bundle;
export declare const getCompositions: typeof Renderer.getCompositions;
export declare const selectComposition: typeof Renderer.selectComposition;
export declare const renderMedia: typeof Renderer.renderMedia;
export declare const renderStill: typeof Renderer.renderStill;
/** Gives {frameCount} only, without `assetsInfo`. */
export declare const renderFrames: (options: Parameters<typeof Renderer.renderFrames>[0]) => Promise<{frameCount: number}>;
export declare const makeCancelSignal: typeof Renderer.makeCancelSignal;
export declare const isUserCancelledRender: (error: unknown) => boolean;
/** There is no browser to download: these do nothing. */
export declare const ensureBrowser: (options?: unknown) => Promise<{type: 'no-browser'}>;
export declare const openBrowser: (...options: unknown[]) => Promise<{close: (options?: unknown) => Promise<void>}>;

/** The threads and the drawing process, for many jobs one after the other. */
export declare class Studio {
  constructor(options?: {workers?: number; say?: (text: string) => void});
  stop(why?: string): void;
  close(): Promise<void>;
}
type Options = {entry?: string; publicDir?: string; inputProps?: Record<string, unknown>; envVariables?: Record<string, string>; scale?: number; width?: number; height?: number; fps?: number; durationInFrames?: number;
  /** What cannot be drawn here: auto = by the project's own Remotion when it has a browser, never = left out and reported, always = Remotion draws everything. */
  browserHelp?: 'auto' | 'never' | 'always';
  /** Who draws 3D scenes (WebGL): the graphics card when there is one that does it well, only it, or the processor. */
  gpu?: 'auto' | 'on' | 'off'; overwrite?: boolean; [option: string]: unknown};
type Composition = {id: string; width: number; height: number; fps: number; durationInFrames: number; props: Record<string, unknown>; defaultProps: Record<string, unknown>};
type Made = {width: number; height: number; warnings: string[]; helped: null | {frames: number; why: string[]}; /** Who has drawn 3D scenes: the name of a graphics card, "the processor". */ by?: string[]};
export declare function compositions(options?: Options): Promise<Composition[]>;
export declare function composition(id: string, options?: Options): Promise<Composition>;
export declare function film(studio: Studio, id: string, out?: string | null, options?: Options & {sound?: string; piece?: number; progress?: (done: number, all: number) => void}): Promise<{file: string; codec: string; frames: number; length: number; warnings: string[]; helped: null | {frames: number; why: string[]}; [more: string]: unknown}>;
export declare function still(studio: Studio, id: string, out: string | null, options?: Options & {frame?: number; imageFormat?: 'png' | 'jpeg' | 'webp' | 'pdf'; jpegQuality?: number}): Promise<Made & {file: string | null; buffer: Buffer; format: string; frame: number}>;
export declare function sequence(studio: Studio, id: string, out: string | null, options?: Options & {frames?: number[]; imageFormat?: 'png' | 'jpeg' | 'webp' | 'pdf'; jpegQuality?: number; imageSequencePattern?: string; each?: (picture: Buffer, frame: number) => void | Promise<void>; progress?: (done: number, all: number) => void}): Promise<Made & {dir: string | null; names: string[]; format: string; frames: number[]}>;
