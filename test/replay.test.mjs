// Replay files: decode rejects what the viewer cannot play, a recorded session replays to the same hash,
// and the publish helper prints exactly the link the viewer expects.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { World } from '../shared/sim.js';
import { makeReplay, encodeReplay, decodeReplay, playReplay } from '../shared/replay-player.js';
import { hashWorld } from '../shared/replay.js';
import { slug, link } from '../tools/publish-replay.mjs';

const FULL = new URL('../data/game.json', import.meta.url);
const data = JSON.parse(fs.readFileSync(fs.existsSync(FULL) ? FULL : new URL('./fixtures/game.fixture.json', import.meta.url)));
const CLI = fileURLToPath(new URL('../tools/publish-replay.mjs', import.meta.url));

const SAMPLE = makeReplay({ seed: 7, players: [{ name: 'me', sp: 'charmander' }], log: [] });

test('decodeReplay rejects a bad version or a seed that is not an integer', () => {
  assert.throws(() => decodeReplay(JSON.stringify({ ...SAMPLE, v: 99 })), /unsupported replay version 99/);
  assert.throws(() => decodeReplay(JSON.stringify({ ...SAMPLE, seed: 1.5 })), /no integer seed/);
  assert.throws(() => decodeReplay(JSON.stringify({ ...SAMPLE, seed: 'x' })), /no integer seed/);
});

test('streaming a replay through the player matches the recorded snapshot hash', () => {
  // Two players sharing one input stream is the smallest interesting log: every frame names who acted.
  const frames = Array.from({ length: 120 }, (_, t) => ({ ix: Math.sin(t / 9), iy: Math.cos(t / 11), aim: t / 15, use: t % 4, dodge: t % 9 === 0, throw: t % 13 === 0 }));
  const log = frames.map((f, t) => ({ t, n: t % 3 === 2 ? 'foe' : 'me', ...f }));

  const live = new World(data, { seed: 9091 });
  const me = live.addPlayer('me', 'charmander');
  const foe = live.addPlayer('foe', 'squirtle');
  live.addBots(2);
  for (const f of log) {
    live.setInput(f.n === 'me' ? me : foe, f);
    live.tick(1 / 30);
    live.flush();
  }
  const recorded = makeReplay({
    seed: 9091,
    players: [
      { name: 'me', sp: 'charmander' },
      { name: 'foe', sp: 'squirtle' },
    ],
    bots: 2,
    log,
  });
  const liveHash = hashWorld(live, ['me', 'foe']);

  const replayed = playReplay(data, decodeReplay(encodeReplay(recorded)));
  assert.equal(hashWorld(replayed, ['me', 'foe']), liveHash);
});

test('publish names the file, prints the exact link, and writes into the outDir it is given', () => {
  assert.equal(slug('Morning Run!.json'), 'morning-run');
  const expected = 'http://localhost:3000/replay.html?r=/replays/morning-run.json';
  assert.equal(link('http://localhost:3000', 'morning-run'), expected);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pokeio-replay-'));
  try {
    const src = path.join(dir, 'Morning Run!.json');
    fs.writeFileSync(src, encodeReplay(SAMPLE));
    const out = path.join(dir, 'out');
    const res = spawnSync(process.execPath, [CLI, src, 'http://localhost:3000', out], { encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout.trim(), expected);
    assert.equal(decodeReplay(fs.readFileSync(path.join(out, 'morning-run.json'), 'utf8')).seed, SAMPLE.seed);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
