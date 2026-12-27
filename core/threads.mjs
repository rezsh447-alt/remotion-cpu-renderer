/** Threads that evaluate frames. One that dies is replaced and its frames are done again, so that a film does not stop. */
import {Worker} from 'node:worker_threads';

const CODE = new URL('./frame-worker.mjs', import.meta.url), LIMITS = {maxOldGenerationSizeMb: 768, maxYoungGenerationSizeMb: 48};

export class Threads {
  constructor(count) {
    this.count = count;
    this.all = new Set();
    this.waiting = [];
    this.rooms = [];
    this.id = 0;
  }
  /** Resolves to {head, blob, warnings, sounds, ms}. Give `blob` back with `done(blob)` when it was sent. */
  frame(message) {
    return new Promise((resolve, reject) => {
      this.waiting.push({id: this.id++, message, resolve, reject, tries: 0});
      this.feed();
    });
  }
  done(blob) {
    if (this.rooms.length < 16) this.rooms.push(blob.buffer);
  }
  /** More or fewer threads; one that is too many leaves after its last frame. */
  resize(count) {
    this.count = count;
    this.feed();
  }
  /** Forgets the frames nobody waits for any more. */
  drop() {
    this.waiting.length = 0;
    this.rooms.length = 0;
  }

  feed() {
    const here = [...this.all].filter((w) => !w.leaving);
    while (here.length > this.count) {
      const w = here.reduce((a, b) => (b.jobs.size < a.jobs.size ? b : a));
      here.splice(here.indexOf(w), 1);
      w.leaving = true;
      if (!w.jobs.size) this.end(w);
    }
    while (this.waiting.length) {
      let w = here.reduce((a, b) => (a && a.jobs.size <= b.jobs.size ? a : b), null);
      if ((!w || w.jobs.size) && here.length < this.count) here.push((w = this.start()));
      // one frame in work and one at hand
      if (!w || w.jobs.size > 1) return;
      const job = this.waiting.shift(), room = this.rooms.pop();
      w.jobs.set(job.id, job);
      w.postMessage({id: job.id, room, ...job.message}, room ? [room] : []);
    }
  }
  start() {
    const w = new Worker(CODE, {resourceLimits: LIMITS});
    w.jobs = new Map();
    this.all.add(w);
    w.on('message', (m) => {
      const job = w.jobs.get(m.id);
      w.jobs.delete(m.id);
      if (m.error) job.reject(new Error(`Frame ${JSON.stringify(job.message.frame)}: ${m.error}`));
      else job.resolve(m);
      if (w.leaving && !w.jobs.size) this.end(w);
      this.feed();
    });
    const lost = (e) => {
      if (!this.all.delete(w)) return;
      for (const job of [...w.jobs.values()].reverse()) {
        if (job.tries++ < 1) this.waiting.unshift(job);
        else job.reject(new Error(`Frame ${JSON.stringify(job.message.frame)}: its thread stopped twice (${e.message})`));
      }
      this.feed();
    };
    w.on('error', lost);
    w.on('exit', (code) => lost(new Error(`exit ${code}`)));
    return w;
  }
  end(w) {
    this.all.delete(w);
    return w.terminate();
  }
  async close() {
    this.count = 0;
    this.drop();
    await Promise.all([...this.all].map((w) => this.end(w)));
  }
}
