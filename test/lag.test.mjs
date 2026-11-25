// A 200 ms round trip with 2% loss against the real room: the game stays playable and never desyncs for good.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { World } from '../shared/sim.js';
import { createRoom } from '../server/room.mjs';

const FULL = new URL('../data/game.json', import.meta.url);
const data = JSON.parse(fs.readFileSync(fs.existsSync(FULL) ? FULL : new URL('./fixtures/game.fixture.json', import.meta.url)));

const DT = 1 / 20; // the server's 50 ms tick
const ONE_WAY = 0.1; // 100 ms each way, so a 200 ms round trip
const LOSS = 0.02; // 2% of messages, in each direction
const TICKS = 400; // 20 s of play

// Seeded, so the drop pattern rather than luck decides the run.
function seeded(seed) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

test('a 200 ms link with 2% loss stays playable and converges, never desyncing permanently', () => {
  const rand = seeded(77);
  let clock = 0;
  const world = new World(data, { seed: 9 });
  const room = createRoom({ world, bots: 0, now: () => clock, log: { log() {}, warn() {} } });

  // One wire: a FIFO queue that delays every message by ONE_WAY and drops a share of them.
  const wire = loss => {
    const q = [];
    const st = { loss, sent: 0, dropped: 0 };
    st.send = (msg, at = clock) => {
      st.sent++;
      if (rand() < st.loss) return st.dropped++;
      q.push({ at: at + ONE_WAY, msg });
    };
    st.take = () => {
      const out = [];
      while (q.length && q[0].at <= clock) out.push(q.shift().msg);
      return out;
    };
    return st;
  };
  const up = wire(0),
    down = wire(LOSS);

  const ws = { readyState: 1, on() {}, close() {}, send: s => down.send(JSON.parse(s)) };
  room.attach(ws);
  up.send({ t: 'join', name: 'Lag', sp: 'charmander' }, -ONE_WAY); // arrives at tick 0
  up.loss = LOSS;

  // The same orb bookkeeping public/js/net.js does: a gap in the tick numbers asks the room for the range missed.
  const client = { orbs: new Map(), snap: null, me: 0, got: 0, tick: undefined, seen: 0, asked: 0, synced: 0 };
  const apply = m => {
    if (m.t === 'init') {
      client.me = m.id;
      for (const o of m.orbs) client.orbs.set(o.id, o);
    } else if (m.t === 's') {
      if (client.tick !== undefined && m.c.n > client.tick + 1) {
        client.asked++;
        up.send({ t: 'orbs', from: client.tick + 1 });
      }
      if (client.tick === undefined || m.c.n === client.tick + 1) client.tick = m.c.n;
      client.seen = m.c.n;
      for (const o of m.oa) client.orbs.set(o.id, o);
      for (const id of m.or) client.orbs.delete(id);
      client.snap = m.c;
      client.got++;
    } else if (m.t === 'orbs') {
      if (m.all) {
        client.orbs.clear();
        for (const o of m.all) client.orbs.set(o.id, o);
      }
      for (const o of m.a || []) client.orbs.set(o.id, o);
      for (const id of m.r || []) client.orbs.delete(id);
      client.tick = client.seen;
      client.synced++;
    }
  };

  for (let i = 0; i < TICKS; i++) {
    clock = i * DT;
    for (const m of up.take()) room.handle(ws, JSON.stringify(m));
    if (i % 2 === 0) up.send({ t: 'in', ix: Math.sin(i / 9), iy: Math.cos(i / 11), aim: i / 20, use: i % 10 === 0 ? 0 : -1, dodge: false, throw: false });
    room.tick(DT);
    for (const m of down.take()) apply(m);
  }
  clock += ONE_WAY * 3; // let the last round trip land
  for (const m of down.take()) apply(m);

  assert.equal(client.me > 0, true, 'the join arrived and the client learned its id');
  assert.ok(client.got > TICKS * 0.85, `the client saw ${client.got} of ${TICKS} snapshots`);
  assert.ok(up.dropped + down.dropped > 4, `loss really happened: ${up.dropped} up, ${down.dropped} down`);

  // Orbs: the mirror built from init plus the deltas must equal the authoritative set, so no lost snapshot can
  // leave a ghost orb or a hole behind.
  const ids = s => [...s].sort((a, b) => a - b).join(',');
  assert.ok(client.asked > 0, `the client asked for the range it missed ${client.asked} times`);
  assert.ok(client.synced > 0, 'and the room answered at least once');
  assert.equal(ids(client.orbs.keys()), ids(world.orbs.keys()), 'the orb mirror matches the world');

  // The player: the last snapshot the client received is at most one round trip behind the server.
  const me = [...room.clients.values()][0];
  const seen = client.snap.p.find(p => p.id === client.me);
  assert.ok(seen, 'the client can see itself');
  const behind = Math.hypot(seen.x - me.x, seen.y - me.y);
  assert.ok(behind < 80, `the client is ${behind.toFixed(1)} units behind, inside the 80 unit bound`);
});
