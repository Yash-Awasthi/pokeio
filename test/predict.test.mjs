// Local prediction over a 100 ms each-way link against the real room: the drawn local player never teleports on a
// correction, a real displacement snaps, and between snapshots the prediction runs ahead of the stale snapshot.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { World } from '../shared/sim.js';
import { createRoom } from '../server/room.mjs';
import { Interp } from '../public/js/interp.js';

const FULL = new URL('../data/game.json', import.meta.url);
const data = JSON.parse(fs.readFileSync(fs.existsSync(FULL) ? FULL : new URL('./fixtures/game.fixture.json', import.meta.url)));

const FRAME = 1 / 60; // the render frame the prediction advances on
const DT = 1 / 20; // the server's 50 ms tick
const ONE_WAY = 0.1; // 100 ms each way, so a 200 ms round trip
const LOSS = 0.02; // 2% of inputs and snapshots, in each direction
const TICKS = 260; // 13 s of play
const WARM = 3; // prediction has measured a speed and settled by here
const MEASURE = 11; // measure up to here, then displace the server player
const TELEPORT = 11.5;
const END = TICKS * DT;

// Seeded, so the drop pattern rather than luck decides the run.
function seeded(seed) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

const DIRS = [
  [0, 1],
  [0, -1],
  [1, 0],
  [-1, 0],
  [Math.SQRT1_2, Math.SQRT1_2],
  [-Math.SQRT1_2, Math.SQRT1_2],
  [Math.SQRT1_2, -Math.SQRT1_2],
  [-Math.SQRT1_2, -Math.SQRT1_2],
];

// The room's own `solid` rule, sampled along a compass direction: hold the one with the longest clear run.
function clearRun(world, p, [ux, uy], max = 4000) {
  let len = 0;
  for (let d = 0; d <= max; d += 8) {
    if (world.solid(p, p.x + ux * d, p.y + uy * d)) break;
    len = d;
  }
  return len;
}

test('the local player is predicted, corrections blend without a teleport, and a real displacement snaps', async () => {
  const rand = seeded(1234);
  let clock = 0;
  // net.js is a browser module: it reads performance.now() and WebSocket. Both are the virtual clock here.
  const realPerf = globalThis.performance,
    realWS = globalThis.WebSocket,
    realLocation = globalThis.location;
  Object.defineProperty(globalThis, 'performance', { value: { now: () => clock * 1000 }, configurable: true, writable: true });
  globalThis.location = { protocol: 'http:', host: 'virtual' };

  const world = new World(data, { seed: 9, wilds: 0, quiet: true });
  const room = createRoom({ world, bots: 0, now: () => clock * 1000, log: { log() {}, warn() {} } });

  // One wire: a FIFO that delays every message by ONE_WAY and drops a share of the state stream. Join and init are
  // control messages here and stay reliable, so a dropped hello cannot turn the run into a connect timeout.
  const wire = drop => {
    const q = [];
    return {
      send(raw, at = clock) {
        const m = JSON.parse(raw);
        if (drop(m) && rand() < LOSS) return;
        q.push({ at: at + ONE_WAY, raw });
      },
      take() {
        const out = [];
        while (q.length && q[0].at <= clock) out.push(q.shift());
        return out;
      },
    };
  };
  const up = wire(m => m.t === 'in'),
    down = wire(m => m.t === 's');

  const srv = {
    readyState: 1,
    on(ev, cb) {
      if (ev === 'message') this.cb = cb;
    },
    close() {
      this.readyState = 3;
    },
    send(raw) {
      down.send(raw);
    },
  };
  room.attach(srv);
  let sock = null;
  class FakeSocket {
    constructor() {
      this.readyState = 1;
      sock = this;
      queueMicrotask(() => this.onopen?.());
    }
    send(raw) {
      // The join is created before the first tick, exactly as the lag harness seeds it at -ONE_WAY.
      up.send(raw, JSON.parse(raw).t === 'join' ? clock - ONE_WAY : clock);
    }
    close() {
      this.readyState = 3;
    }
  }
  globalThis.WebSocket = FakeSocket;

  try {
    let net = null,
      loadError = null;
    try {
      ({ Net: net } = await import('../public/js/net.js'));
    } catch (e) {
      loadError = e;
    }
    assert.ok(net, `public/js/net.js loads in a test: ${loadError?.message}`);
    const client = new net(() => {});
    assert.ok(client.predict, 'net.js predicts the local player');
    const interp = new Interp();

    client.connect('Predict', 'charmander', {});
    await null; // the socket opens on a microtask and sends the join

    let dir = null,
      nextTick = 0,
      frames = 0,
      auth = null, // the last authoritative row for the local player
      measureStart = null,
      measureEnd = null,
      prevDrawn = null,
      maxStep = 0,
      maxGap = 0,
      maxCorrection = 0,
      blends = 0,
      snaps = 0,
      teleport = null,
      teleportSnap = null,
      teleportDraw = null;

    for (; clock < END; clock = ++frames * FRAME) {
      for (const m of up.take()) room.handle(srv, m.raw);
      while (nextTick <= clock + 1e-6) {
        room.tick(DT);
        nextTick += DT;
      }
      let snappedNow = false;
      for (const m of down.take()) {
        sock.onmessage({ data: m.raw });
        const msg = JSON.parse(m.raw);
        if (msg.t !== 's') continue;
        auth = msg.c.p.find(p => p.id === client.id) || auth;
        const c = client.lastCorrection;
        if (clock >= WARM && clock < MEASURE) {
          if (c.snapped) snaps++;
          else {
            blends++;
            maxCorrection = Math.max(maxCorrection, Math.hypot(c.dx, c.dy));
          }
        } else if (teleport && !teleportSnap && auth && Math.hypot(auth.x - teleport.x, auth.y - teleport.y) > 200) {
          teleportSnap = { ...c };
          snappedNow = c.snapped;
        }
      }

      // Hold one clear direction: the local player's intent is known from this frame, not from the echo a link later.
      if (!dir && client.id && world.players.get(client.id)) {
        const me = world.players.get(client.id);
        let best = clearRun(world, me, DIRS[0]);
        dir = DIRS[0];
        for (const d of DIRS.slice(1)) {
          const run = clearRun(world, me, d);
          if (run > best) {
            best = run;
            dir = d;
          }
        }
        assert.ok(best > 1500, `a direction is clear for ${best} units`);
      }
      client.input({ ix: dir ? dir[0] : 0, iy: dir ? dir[1] : 0, aim: 0, use: -1, dodge: false, throw: false });

      const f = client.frame(FRAME);
      // The render path: Interp between snapshots, then the local row from the prediction.
      let drawnSnap = interp.frame(f.snap, clock, client.id);
      if (Number.isFinite(f.me?.px)) {
        const i = drawnSnap.p.findIndex(p => p.id === client.id);
        if (i >= 0) drawnSnap = { ...drawnSnap, p: drawnSnap.p.map((p, j) => (j === i ? { ...p, x: f.me.px, y: f.me.py } : p)) };
      }
      const drawn = drawnSnap.p.find(p => p.id === client.id) || null;

      if (drawn && Number.isFinite(drawn.x) && clock >= WARM && clock < MEASURE) {
        if (!measureStart) measureStart = { t: clock, x: auth.x, y: auth.y };
        measureEnd = { t: clock, x: auth.x, y: auth.y };
        maxGap = Math.max(maxGap, Math.hypot(drawn.x - auth.x, drawn.y - auth.y));
        if (prevDrawn && prevDrawn.f === frames - 1) maxStep = Math.max(maxStep, Math.hypot(drawn.x - prevDrawn.x, drawn.y - prevDrawn.y));
        prevDrawn = { f: frames, x: drawn.x, y: drawn.y };
      }
      if (snappedNow && auth && drawn) teleportDraw = Math.hypot(drawn.x - auth.x, drawn.y - auth.y);

      // Move the server player far away once, off the wire, and watch the next snapshot correct it.
      if (clock >= TELEPORT && !teleport) {
        const me = world.players.get(client.id);
        teleport = { x: me.x, y: me.y };
        me.x += 400;
        me.y += 60;
        me.hx = me.x;
        me.hy = me.y;
      }
    }

    assert.ok(client.id, 'the join arrived and the client learned its id');
    assert.ok(dir, 'a direction was held');
    assert.ok(auth, 'the client received its own row in a snapshot');
    assert.ok(blends > 60, `the correction path ran on ${blends} reconciliations`);
    assert.equal(snaps, 0, 'a stable 100 ms link never needs a snap');
    assert.ok(teleport && teleportSnap, 'the client saw a snapshot after the displacement');

    // One server tick of movement at the speed the run actually measured, the natural teleport threshold.
    const speed = Math.hypot(measureEnd.x - measureStart.x, measureEnd.y - measureStart.y) / (measureEnd.t - measureStart.t);
    const step = speed * DT;
    assert.ok(speed > 40, `the held direction really moved: ${speed.toFixed(1)} units/s`);
    assert.ok(maxCorrection <= speed * 0.25 + 6, `the biggest blended correction was ${maxCorrection.toFixed(1)} units, inside the window`);
    assert.ok(maxStep < step, `the drawn local player never jumps more than a tick of movement (max ${maxStep.toFixed(2)} < ${step.toFixed(2)})`);
    assert.ok(maxGap > step / 2, `the prediction runs ahead of the stale snapshot by up to ${maxGap.toFixed(1)} units`);

    // A real displacement is not continuous with the old motion, so it snaps and says so.
    assert.equal(teleportSnap.snapped, true, 'a 400 unit displacement is reported as a snap');
    const far = Math.hypot(teleportSnap.dx, teleportSnap.dy);
    assert.ok(far > 300, `the correction magnitude is the whole displacement: ${far.toFixed(0)} units`);
    assert.ok(teleportDraw < step * 2, `the drawn position lands on the new truth (${teleportDraw.toFixed(1)} units away)`);
  } finally {
    Object.defineProperty(globalThis, 'performance', { value: realPerf, configurable: true, writable: true });
    globalThis.WebSocket = realWS;
    if (realLocation === undefined) delete globalThis.location;
    else globalThis.location = realLocation;
  }
});
