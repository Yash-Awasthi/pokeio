// Remote entities are drawn between 20 Hz snapshots. The renderer keeps the last two snapshots and
// interpolates positions inside them, so a 60 fps frame moves in thirds instead of holding then jumping.

export const DELAY = 0.05; // one server tick (server.mjs `TICK = 50`)

const LISTS = ['p', 'pr', 'z'];
const lerp = (a, b, k) => a + (b - a) * k;

// A shallow copy of every entity, with x/y moved `k` of the way from prev to next.
function blend(prev, next, k) {
  const out = {};
  for (const key of LISTS) {
    if (!Array.isArray(next[key])) continue;
    const old = new Map((prev[key] || []).map(e => [e.id, e]));
    out[key] = next[key].map(e => {
      const a = old.get(e.id);
      if (!a || !Number.isFinite(a.x) || !Number.isFinite(e.x) || !Number.isFinite(a.y) || !Number.isFinite(e.y)) return e;
      return { ...e, x: lerp(a.x, e.x, k), y: lerp(a.y, e.y, k) };
    });
  }
  return { ...next, ...out };
}

export class Interp {
  constructor({ delay = DELAY } = {}) {
    this.delay = delay;
    this.prev = null;
    this.next = null;
    this.prevAt = 0;
    this.nextAt = 0;
  }

  // Records a fresh snapshot. Frames between snapshots pass the same object, so the tick stamp is the key.
  push(snap, now) {
    if (this.next === snap || (snap.t !== undefined && this.next?.t === snap.t)) return false;
    this.prev = this.next;
    this.prevAt = this.nextAt;
    this.next = snap;
    this.nextAt = now;
    return true;
  }

  sample(now, keep) {
    if (!this.next) return null;
    if (!this.prev) return this.next;
    const span = this.nextAt - this.prevAt;
    const k = span > 0 ? Math.max(0, Math.min(1, (now - this.delay - this.prevAt) / span)) : 1;
    const snap = blend(this.prev, this.next, k);
    if (keep !== undefined && Array.isArray(snap.p)) {
      // The local player is never delayed: input already predicted it and a correction must show at once.
      const live = this.next.p.find(e => e.id === keep);
      if (live) snap.p = snap.p.map(e => (e.id === keep ? live : e));
    }
    return snap;
  }

  // One call per rendered frame: take the latest snapshot in, get the frame to draw out.
  frame(snap, now, keep) {
    this.push(snap, now);
    return this.sample(now, keep) || snap;
  }
}
