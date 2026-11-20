// Determinism: the same seed and the same input log must produce the same world, every time.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { World } from '../shared/sim.js';

const FULL = new URL('../data/game.json', import.meta.url);
const data = JSON.parse(fs.readFileSync(fs.existsSync(FULL) ? FULL : new URL('./fixtures/game.fixture.json', import.meta.url)));

test('shared/sim.js holds no unseeded randomness', () => {
  const sim = fs.readFileSync(new URL('../shared/sim.js', import.meta.url), 'utf8');
  assert.equal((sim.match(/Math\.random/g) ?? []).length, 0, 'sim.js must draw only from its seeded stream');
  const rngSrc = fs.readFileSync(new URL('../shared/rng.js', import.meta.url), 'utf8');
  assert.equal((rngSrc.match(/Math\.random/g) ?? []).length, 1, 'only randomSeed() may read host randomness');
});

// A 200-tick input log, built once and replayed: this is the shape a replay file stores.
const LOG = Array.from({ length: 200 }, (_, t) => ({
  ix: Math.sin(t / 10),
  iy: Math.cos(t / 13),
  aim: t / 20,
  use: t % 4,
  dodge: t % 7 === 0,
  throw: t % 11 === 0,
}));

const play = seed => {
  const w = new World(data, { seed });
  const me = w.addPlayer('me', 'charmander'),
    foe = w.addPlayer('foe', 'squirtle');
  w.addBots(3);
  foe.x = me.x + 120;
  for (let t = 0; t < LOG.length; t++) {
    w.setInput(me, LOG[t]);
    w.tick(1 / 30);
    w.flush();
  }
  const body = JSON.stringify([w.snapshot(), w.mine(me), w.mine(foe)]);
  return { hash: crypto.createHash('sha256').update(body).digest('hex'), body };
};

test('same seed and same input log produce an identical snapshot hash', () => {
  const a = play(20261124),
    b = play(20261124);
  assert.equal(a.hash, b.hash, `hashes differ: ${a.hash} vs ${b.hash}`);
  assert.ok(a.body.length > 1000, 'the snapshot is not empty');
});

test('a different seed gives a different hash', () => {
  assert.notEqual(play(20261124).hash, play(20261125).hash);
});

test('a recorded replay replays to the same hash, over JSON', async () => {
  const { makeReplay, encodeReplay, decodeReplay, playReplay, hashWorld } = await import('../shared/replay.js');
  // Record a live session.
  const live = new World(data, { seed: 4242 });
  const me = live.addPlayer('me', 'charmander'),
    foe = live.addPlayer('foe', 'squirtle');
  live.addBots(2);
  const log = LOG.map((input, t) => ({ t, n: 'me', ...input }));
  for (const frame of log) {
    live.setInput(me, frame);
    live.tick(1 / 30);
    live.flush();
  }
  const recorded = makeReplay({
    seed: 4242,
    players: [
      { name: 'me', sp: 'charmander' },
      { name: 'foe', sp: 'squirtle' },
    ],
    bots: 2,
    log,
  });
  const liveHash = hashWorld(live, ['me', 'foe']);

  // Replay it after a round trip through the wire format.
  const fromFile = decodeReplay(encodeReplay(recorded));
  assert.equal(hashWorld(playReplay(data, fromFile), ['me', 'foe']), liveHash);

  // A replay the format does not understand is a clear error, not a wrong game.
  assert.throws(() => decodeReplay('{"v":99}'), /unsupported replay version 99/);
  assert.throws(() => decodeReplay('not json'), /not valid JSON/);
});

test('tick(dt) advances by the dt it is given, never by wall-clock time', () => {
  const w = new World(data, { seed: 11 });
  w.addPlayer('me', 'charmander');
  let expected = 0;
  for (const dt of [0.05, 1 / 30, 0.016, 0.2]) {
    w.tick(dt);
    expected += dt;
    assert.ok(Math.abs(w.time - expected) < 1e-12, `time ${w.time} vs ${expected} after tick(${dt})`);
  }

  // The simulation must not read a clock at all: no Date.now, no performance.now, no new Date.
  const sim = fs.readFileSync(new URL('../shared/sim.js', import.meta.url), 'utf8');
  for (const clock of ['Date.now', 'performance.now', 'new Date']) {
    assert.equal(sim.includes(clock), false, `sim.js must not read ${clock}`);
  }
});
