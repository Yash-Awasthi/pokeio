// Documented per-tick budget: bursts and crowded rooms stop at the same hard numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { World, BUDGET } from '../shared/sim.js';

const FULL = new URL('../data/game.json', import.meta.url);
const data = JSON.parse(fs.readFileSync(fs.existsSync(FULL) ? FULL : new URL('./fixtures/game.fixture.json', import.meta.url)));

test('the budget is documented and non-trivial', () => {
  assert.deepEqual(Object.keys(BUDGET).sort(), ['fx', 'proj', 'strike', 'zone']);
  for (const [k, v] of Object.entries(BUDGET)) assert.ok(Number.isInteger(v) && v > 0, `${k} = ${v}`);
  const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.ok(/entity budget/i.test(readme), 'README.md documents the per-tick entity budget');
});

test('shooting and throwing in a tight loop cannot exceed the projectile budget', () => {
  const w = new World(data, { seed: 3 });
  const p = w.addPlayer('me', 'charmander');
  for (let i = 0; i < 5000; i++) w.shoot(p, 'ember', 'fire', i * 0.01, 1, 0.3);
  assert.equal(w.proj.length, BUDGET.proj, `projectiles ${w.proj.length} vs budget ${BUDGET.proj}`);

  for (let i = 0; i < 500; i++) w.throwBall(p);
  assert.equal(w.proj.length, BUDGET.proj, 'throws respect the same budget');
});

test('30 players bursting every tick stay inside the budget', () => {
  const w = new World(data, { seed: 4 });
  const players = [];
  for (let i = 0; i < 30; i++) players.push(w.addPlayer(`p${i}`, i % 2 ? 'squirtle' : 'charmander'));

  for (let t = 0; t < 300; t++) {
    for (const p of players) w.setInput(p, { ix: Math.sin(t + p.id), iy: Math.cos(t + p.id), aim: (t * p.id) / 7, use: t % 4 });
    w.tick(1 / 30);
    assert.ok(w.proj.length <= BUDGET.proj, `tick ${t}: ${w.proj.length} projectiles`);
    assert.ok(w.strikes.length <= BUDGET.strike, `tick ${t}: ${w.strikes.length} strikes`);
    assert.ok(w.zones.length <= BUDGET.zone, `tick ${t}: ${w.zones.length} zones`);
    assert.ok(w.snapshot().fx.length <= BUDGET.fx, `tick ${t}: fx over budget`);
    w.flush();
  }
  console.log(`burst run: ${w.proj.length} proj / ${w.strikes.length} strikes / ${w.zones.length} zones`);
});
