/** The part of @remotion/media-utils that tells the size and length of a file, for calculateMetadata(). */
import {secondsOf, sizeOf} from 'remotion';

export const getVideoMetadata = async (src) => {
  const [width, height] = sizeOf(src);
  return {durationInSeconds: secondsOf(src, true), width, height, aspectRatio: width / height, isRemote: false};
};
export const getAudioDurationInSeconds = async (src) => secondsOf(src), getAudioDuration = getAudioDurationInSeconds;
