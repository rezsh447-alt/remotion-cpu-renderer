/** Remembers results, and forgets those that were not asked for lately: it keeps two halves and drops the older one when
 *  the newer is full. `limit` is the weight of one half; `weigh(value, key)` defaults to one per entry. */
export class Cache {
  constructor(limit, weigh = () => 1) {
    this.limit = limit;
    this.weigh = weigh;
    this.clear();
  }
  clear() {
    this.now = new Map();
    this.old = new Map();
    this.weight = 0;
  }
  get(key) {
    let v = this.now.get(key);
    if (v === undefined && (v = this.old.get(key)) !== undefined) this.set(key, v);
    return v;
  }
  set(key, value) {
    if (this.weight >= this.limit) this.turn();
    this.now.set(key, value);
    this.weight += this.weigh(value, key);
    return value;
  }
  /** Forgets what was not used since the last turn. */
  turn() {
    this.old = this.now;
    this.now = new Map();
    this.weight = 0;
  }
}
