/** @remotion/media-utils: what tells the size and length of a file is here, everything else comes from the project's own package. */
export * from 'media-utils-itself';
import {arrive} from '../remote.mjs';
import {secondsOf, sizeOf} from 'remotion';

export const getVideoMetadata = async (src) => {
  await arrive(src);
  const [width, height] = sizeOf(src);
  return {durationInSeconds: secondsOf(src, true), width, height, aspectRatio: width / height, isRemote: false};
};
export const getAudioDurationInSeconds = async (src) => {
  await arrive(src);
  return secondsOf(src);
};
export const getAudioDuration = getAudioDurationInSeconds;
