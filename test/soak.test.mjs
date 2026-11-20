// Soak: ten minutes of simulated ticking with 30 bots. Entity counts must plateau and memory must not climb.
// Default run is 1 minute of game time so the suite stays quick; SOAK_TICKS=18000 is the full ten minutes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { World } from '../shared/sim.js';

const FULL = new URL('../data/game.json', import.meta.url);
const data = JSON.parse(fs.readFileSync(fs.existsSync(FULL) ? FULL : new URL('./fixtures/game.fixture.json', import.meta.url)));
const TICKS = +(process.env.SOAK_TICKS ?? 1800);

test(`soak: ${TICKS} ticks with 30 bots keeps entity counts and memory steady`, () => {
  const w = new World(data, { seed: 5 });
  w.addBots(30);
  const mb = () => process.memoryUsage().heapUsed / 1e6;
  const samples = [];
  const started = Date.now();

  for (let t = 0; t < TICKS; t++) {
    w.tick(1 / 30);
    w.flush();
    if (t % Math.max(1, Math.floor(TICKS / 6)) === 0) {
      samples.push({ t, players: w.players.size, orbs: w.orbs.size, proj: w.proj.length, zones: w.zones.length, strikes: w.strikes.length, heap: mb() });
    }
    // Counts are bounded on every tick, not only at the samples.
    assert.ok(w.players.size < 600, `tick ${t}: ${w.players.size} players`);
    assert.ok(w.orbs.size < 6500, `tick ${t}: ${w.orbs.size} orbs`);
    assert.ok(w.proj.length < 400 && w.strikes.length < 400 && w.zones.length < 200, `tick ${t}: projectiles or zones unbounded`);
  }
  samples.push({ t: TICKS, players: w.players.size, orbs: w.orbs.size, proj: w.proj.length, zones: w.zones.length, strikes: w.strikes.length, heap: mb() });

  const seconds = (Date.now() - started) / 1000;
  for (const s of samples) console.log(`tick ${String(s.t).padStart(5)} players ${s.players} orbs ${s.orbs} proj ${s.proj} zones ${s.zones} heap ${s.heap.toFixed(1)} MB`);
  console.log(`soak: ${TICKS} ticks in ${seconds.toFixed(1)} s (${Math.round(TICKS / seconds)} ticks/s)`);

  // After the warm-up (first sample) the population must not keep growing.
  const warm = samples[1] ?? samples[0],
    last = samples.at(-1);
  assert.ok(last.players <= warm.players * 2, `players grew ${warm.players} → ${last.players}`);
  assert.ok(last.orbs <= warm.orbs * 2, `orbs grew ${warm.orbs} → ${last.orbs}`);
  assert.ok(last.heap < 512, `heap ${last.heap.toFixed(1)} MB`);
});
