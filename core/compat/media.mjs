/** @remotion/media: the same as Remotion's own <Video> and <Audio>, but a changed speed changes the pitch as well. */
import {player, whole} from 'remotion';

// `objectFit` is a property of its own here, and one in `style` counts for nothing
export const Video = player(true, false, ({style: {objectFit, ...style} = {}, ...p}) => whole({...p, style, 'data-clear': 2})), Audio = player(false, false);
export const experimental_Video = Video, experimental_Audio = Audio;
