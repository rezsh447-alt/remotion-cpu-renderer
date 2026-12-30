/** Brings the tree of one frame to rest: evaluates it, lets its effects run, waits for what it loads, and starts again for as long as
 *  something changes. */
import {finished, setTree} from './dom.mjs';
import {changed, commit, evaluate, stale} from './react.mjs';
import {clock} from './remote.mjs';

/** Rejects when `work` takes longer than until `end`. */
const within = async (work, end, what) => {
  let timer;
  try {
    return await Promise.race([work, new Promise((_, no) => {
      const look = () => (end.at > clock() ? (timer = setTimeout(look, end.at - clock())) : no(new Error(`${what()} has not come within ${Math.round((end.ms || 30000) / 1000)} seconds`)));
      timer = setTimeout(look, Math.max(1, end.at - clock()));
    })]);
  } finally {
    clearTimeout(timer);
  }
};
/** `make`: gives the element; `again`: called before every evaluation; `loaded(ms, changed)`: waits for delayRender(), true when there was
 *  something to wait for. */
export async function settle(make, {again = () => {}, loaded, ms = 30000} = {}) {
  const end = {ms, at: clock() + ms};
  for (let turn = 0; ; ) {
    again();
    const tree = evaluate(make());
    setTree(tree);
    const more = await within(commit(), end, () => 'something that the film loads');
    // like a page that never comes to rest: it is taken as it is
    if (more && turn++ < 50) continue;
    if (loaded && (await loaded(ms, changed))) continue;
    if (stale() && turn++ < 50) continue;
    return finished(tree);
  }
}
