'use strict';

class PreviewCache extends Map {
  #bytes = 0;
  constructor(maximumBytes, maximumCount) {
    super();
    this.maximumBytes = maximumBytes;
    this.maximumCount = maximumCount;
  }
  get byteLength() { return this.#bytes; }
  clear() { super.clear(); this.#bytes = 0; }
  delete(key) {
    const bytes = super.get(key);
    if (!super.delete(key)) return false;
    this.#bytes -= bytes.byteLength;
    return true;
  }
  get(key) {
    const bytes = super.get(key);
    if (bytes) {
      super.delete(key);
      super.set(key, bytes);
    }
    return bytes;
  }
  set(key, bytes) {
    this.delete(key);
    if (bytes.byteLength > this.maximumBytes) return this;
    while (this.size && (this.size >= this.maximumCount || this.#bytes + bytes.byteLength > this.maximumBytes)) {
      this.delete(this.keys().next().value);
    }
    this.#bytes += bytes.byteLength;
    return super.set(key, bytes);
  }
}

// One costly still/audio decode at a time. Leave capacity for visible items.
// Promote an existing request instead of decoding twice. Serve an older job
// after a burst of foreground requests so that offline backfill can progress.
class DecodeQueue {
  #waiting = [];
  #active = false;
  #burst = 0;
  promote(key, priority) {
    const item = this.#waiting.find(entry => entry.key === key);
    if (item) item.priority = Math.max(priority, item.priority);
  }
  submit(key, priority, work) {
    const count = Number(this.#active) + this.#waiting.length;
    if (count >= (priority === 0 ? 24 : 32)) return Promise.resolve(null);
    const {promise,resolve} = Promise.withResolvers();
    this.#waiting.push({key,priority,work,resolve});
    this.#next();
    return promise;
  }
  #next() {
    if (this.#active || !this.#waiting.length) return;
    let at = 0;
    if (this.#burst < 6) {
      for (let i = 1; i < this.#waiting.length; i++) {
        if (this.#waiting[i].priority > this.#waiting[at].priority) at = i;
      }
    }
    this.#burst = at === 0 ? 0 : this.#burst + 1;
    this.#active = true;
    const [item] = this.#waiting.splice(at, 1);
    Promise.resolve().then(item.work).then(item.resolve, () => item.resolve(null)).finally(() => {
      this.#active = false;
      this.#next();
    });
  }
}
module.exports = { PreviewCache, DecodeQueue };
