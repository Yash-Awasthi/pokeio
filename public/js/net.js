import { genMap } from '../../shared/sim.js';

const DELAY = 100;
const lerp = (a, b, k) => a + (b - a) * k;
// A walk speed above this is not a walk: a snapshot that reports one is a teleport, not motion.
const SPEED_MAX = 900;
const CORR_FLOOR = 6; // world units: below this a correction is smaller than the snapshot's integer rounding
const CORR_BLEND = 12; // per-second rate a blended correction is eased out at
const EXTRAP_MAX = 0.25; // seconds: how far a stale snapshot is extrapolated before it counts as lost

// The local player is drawn where the client predicts it, not where the last snapshot (one link behind) put it.
// Speed comes from the snapshots themselves: the projection of the authoritative motion on the held input direction.
// A correction no larger than the extrapolation window is kept as an offset and eased out over the next frames; a
// bigger one (respawn, fly, death) snaps, because there is nothing continuous to blend with.
export class Predict {
  constructor() {
    this.base = null; // last authoritative {x,y}
    this.baseAt = 0; // client time (ms) that position was applied at
    this.hist = []; // recent authoritative samples {x,y,t}
    this.dir = { x: 0, y: 0 }; // the held input direction
    this.speed = null; // measured walk speed, world units per second
    this.off = { x: 0, y: 0 }; // a correction still being eased out
    this.tick = 0.05; // the server tick, measured from snapshot times
    this.tol = CORR_FLOOR; // corrections at or below this blend instead of snapping
    this.pos = null;
    this.last = 0;
    this.lastCorrection = { dx: 0, dy: 0, snapped: false };
  }

  input(i) {
    this.dir.x = Number.isFinite(i?.ix) ? i.ix : 0;
    this.dir.y = Number.isFinite(i?.iy) ? i.iy : 0;
  }

  // Where the prediction is at client time `now`, before any offset is decayed.
  at(now) {
    if (!this.base) return null;
    const el = Math.max(0, Math.min(EXTRAP_MAX, (now - this.baseAt) / 1000));
    const speed = this.speed || 0;
    return {
      x: this.base.x + this.dir.x * speed * el + this.off.x,
      y: this.base.y + this.dir.y * speed * el + this.off.y,
    };
  }

  // One authoritative snapshot row for the local player, with `t` its server time and `now` the client time.
  snapshot(p, t, now) {
    if (!p || p.d) {
      this.base = null;
      this.pos = null;
      this.off.x = this.off.y = 0;
      this.speed = null;
      this.hist = [];
      this.lastCorrection = { dx: 0, dy: 0, snapped: false };
      return;
    }
    const dt = t - (this.hist.length ? this.hist[this.hist.length - 1].t : t);
    if (dt > 0.01 && dt < 0.5) this.tick = dt;
    this.hist.push({ x: p.x, y: p.y, t });
    if (this.hist.length > 12) this.hist.shift();
    const prev = this.hist[this.hist.length - 2];
    const u = Math.hypot(this.dir.x, this.dir.y);
    if (prev && u > 0.1 && dt > 0.01) {
      const v = ((p.x - prev.x) * this.dir.x + (p.y - prev.y) * this.dir.y) / u / dt;
      if (v >= 0 && v <= SPEED_MAX) this.speed = this.speed == null ? v : this.speed + (v - this.speed) * 0.35;
    }
    this.tol = Math.max(CORR_FLOOR, (this.speed || 0) * EXTRAP_MAX);
    const drawn = this.at(now),
      dx = drawn ? p.x - drawn.x : 0,
      dy = drawn ? p.y - drawn.y : 0,
      snapped = !drawn || Math.hypot(dx, dy) > this.tol;
    this.lastCorrection = { dx, dy, snapped };
    if (snapped) {
      // A jump means the old motion says nothing about the new place: restart the measurement from here.
      this.off.x = this.off.y = 0;
      this.hist = [{ x: p.x, y: p.y, t }];
      this.speed = null;
    } else {
      // Keep drawing where the last frame left off, then ease the residual away over the next frames.
      this.off.x = -dx;
      this.off.y = -dy;
    }
    this.base = { x: p.x, y: p.y };
    this.baseAt = now;
    this.pos = { x: p.x + this.off.x, y: p.y + this.off.y };
  }

  // One call per rendered frame: advance the prediction and ease out whatever correction is left.
  advance(now) {
    if (!this.base) {
      this.pos = null;
      return null;
    }
    const dt = this.last ? Math.max(0, Math.min(EXTRAP_MAX, (now - this.last) / 1000)) : 0;
    this.last = now;
    const k = Math.exp(-dt * CORR_BLEND);
    this.off.x *= k;
    this.off.y *= k;
    this.pos = this.at(now);
    return this.pos;
  }
}

export class Net {
  constructor(onChat) {
    this.onChat = onChat;
    this.orbs = new Map();
    this.buf = [];
    this.fx = [];
    this.lan = true;
    this.meState = null;
    this.predict = new Predict();
    this.lastCorrection = this.predict.lastCorrection;
    this.tick = undefined; // the last tick the orb mirror is complete to
    this.seen = 0; // the newest tick a snapshot has named
  }

  connect(name, sp, opts) {
    return new Promise((resolve, reject) => {
      const ws = (this.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`));
      ws.onopen = () => ws.send(JSON.stringify({ t: 'join', name, sp, opts, spectate: !!opts?.spectate }));
      ws.onerror = () => reject(new Error('Could not reach the LAN server.'));
      ws.onclose = e => {
        if (!this.map) reject(new Error(e.reason || 'Server closed the connection.'));
        else this.onChat({ s: 'Disconnected from server.' });
      };
      ws.onmessage = ev => {
        const m = JSON.parse(ev.data);
        if (m.t === 'init') {
          this.id = m.id;
          this.map = genMap(m.seed);
          this.towns = this.map.towns;
          this.mode = m.mode;
          for (const o of m.orbs) this.orbs.set(o.id, o);
          resolve();
        } else if (m.t === 's') {
          // A jump in the tick numbers means a snapshot never arrived, so its orb deltas would be lost for good.
          // this.tick only moves when the run is unbroken, so a lost answer is asked for again on the next one.
          if (this.tick !== undefined && m.c.n > this.tick + 1) this.send({ t: 'orbs', from: this.tick + 1 });
          if (this.tick === undefined || m.c.n === this.tick + 1) this.tick = m.c.n;
          this.seen = m.c.n;
          for (const o of m.oa) this.orbs.set(o.id, o);
          for (const id of m.or) this.orbs.delete(id);
          this.fx.push(...m.c.fx);
          this.meState = m.me;
          const me = m.c.p.find(q => q.id === this.id);
          this.predict.snapshot(me, m.c.t, performance.now());
          this.lastCorrection = this.predict.lastCorrection;
          this.buf.push({ at: performance.now(), s: m.c });
          if (this.buf.length > 10) this.buf.shift();
        } else if (m.t === 'orbs') {
          // The room's answer to a catch-up request: a delta range, or the whole set when the gap was too old.
          if (m.all) {
            this.orbs.clear();
            for (const o of m.all) this.orbs.set(o.id, o);
          }
          for (const o of m.a || []) this.orbs.set(o.id, o);
          for (const id of m.r || []) this.orbs.delete(id);
          this.tick = this.seen;
        } else if (m.t === 'chat') this.onChat(m);
      };
    });
  }

  send(o) {
    if (this.ws.readyState === 1) this.ws.send(JSON.stringify(o));
  }

  input(i) {
    // The client already knows the direction, so prediction starts on this frame, not on the echo.
    this.predict.input(i);
    const now = performance.now(),
      key = `${i.ix.toFixed(2)},${i.iy.toFixed(2)},${i.aim.toFixed(2)},${i.use},${i.dodge},${i.throw}`;
    if (key === this.lastKey && now - this.lastSent < 250) return;
    if (now - (this.lastSent || 0) < 33) return;
    this.lastKey = key;
    this.lastSent = now;
    this.send({ t: 'in', ...i });
  }
  learn(slot) {
    this.send({ t: 'learn', slot });
  }
  respawn(sp, opts) {
    this.send({ t: 'respawn', sp, opts });
  }
  swap(i) {
    this.send({ t: 'swap', i });
  }
  fly(town) {
    this.send({ t: 'fly', town });
  }
  reward(kind) {
    this.send({ t: 'reward', kind });
  }
  challenge(id, badges) {
    this.send({ t: 'challenge', id, badges });
  }
  upgrade(i) {
    this.send({ t: 'up', i });
  }
  chat(s) {
    this.send({ t: 'chat', s });
  }

  frame() {
    const fx = this.fx;
    this.fx = [];
    const now = performance.now(),
      t = now - DELAY,
      b = this.buf;
    // The predicted position rides on the private state the renderer keeps, so the local sprite can be drawn at
    // `now` while every other entity stays on the delayed snapshot timeline.
    const at = this.predict.advance(now);
    if (this.meState) {
      if (at) {
        this.meState.px = at.x;
        this.meState.py = at.y;
      } else {
        delete this.meState.px;
        delete this.meState.py;
      }
    }
    if (!b.length) return { snap: { p: [], pr: [], fx: [] }, me: this.meState, fx };
    let i = b.length - 1;
    while (i > 0 && b[i - 1].at > t) i--;
    const s1 = b[i],
      s0 = b[i - 1];
    if (!s0 || t >= s1.at) return { snap: s1.s, me: this.meState, fx };
    // Interpolate between the two snapshots around the render time.
    const k = Math.max(0, Math.min(1, (t - s0.at) / (s1.at - s0.at)));
    const prevP = new Map(s0.s.p.map(p => [p.id, p])),
      prevB = new Map(s0.s.pr.map(p => [p.id, p]));
    const mix = (list, prev) =>
      list.map(o => {
        const a = prev.get(o.id);
        return a ? { ...o, x: lerp(a.x, o.x, k), y: lerp(a.y, o.y, k) } : o;
      });
    return { snap: { ...s1.s, p: mix(s1.s.p, prevP), pr: mix(s1.s.pr, prevB) }, me: this.meState, fx };
  }
}
