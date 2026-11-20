// Property tests: invariants that must hold for every player on every tick of a long session.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { World, WORLD } from '../shared/sim.js';

const FULL = new URL('../data/game.json', import.meta.url);
const data = JSON.parse(fs.readFileSync(fs.existsSync(FULL) ? FULL : new URL('./fixtures/game.fixture.json', import.meta.url)));

const newWorld = () => {
  const w = new World(data, { seed: 777 });
  const me = w.addPlayer('me', 'charmander');
  w.addPlayer('foe', 'squirtle');
  w.addBots(6);
  return { w, me };
};

test('a 600-tick session keeps every player inside the documented invariants', () => {
  const { w, me } = newWorld();
  const seen = new Map(); // id -> { sp, lvl, exp }
  const ids = () => [...w.players.values()].map(p => p.id);

  for (let t = 0; t < 600; t++) {
    w.setInput(me, { ix: Math.sin(t / 9), iy: Math.cos(t / 11), aim: t / 7, use: t % 4, dodge: t % 13 === 0, throw: false });
    w.tick(1 / 30);
    w.flush();

    if (t % 10) continue;
    const list = ids();
    assert.equal(new Set(list).size, list.length, `duplicate player id at tick ${t}`);

    for (const p of w.players.values()) {
      const where = `tick ${t}, player ${p.id} (${p.sp})`;
      assert.ok(Number.isFinite(p.hp) && Number.isFinite(p.mh), `hp not finite: ${where}`);
      assert.ok(p.hp <= p.mh + 1e-9, `hp ${p.hp} above max ${p.mh}: ${where}`);
      if (!p.dead) assert.ok(p.hp > 0, `alive with hp ${p.hp}: ${where}`);
      assert.equal(p.dead, p.hp <= 0, `dead flag disagrees with hp ${p.hp}: ${where}`);
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), `position not finite: ${where}`);
      assert.ok(p.x >= 0 && p.x <= WORLD && p.y >= 0 && p.y <= WORLD, `position ${p.x},${p.y} outside the map: ${where}`);
      assert.ok(p.exp >= 0 && Number.isFinite(p.exp), `exp ${p.exp}: ${where}`);

      const prev = seen.get(p.id);
      if (prev) {
        // Experience only ever grows within a level; levelling up moves the baseline up with it.
        if (prev.sp === p.sp && prev.lvl === p.lvl) assert.ok(p.exp >= prev.exp - 1e-9, `exp went down ${prev.exp} → ${p.exp}: ${where}`);
        assert.ok(p.lvl >= prev.lvl || p.sp !== prev.sp, `level went backwards ${prev.lvl} → ${p.lvl}: ${where}`);
      }
      seen.set(p.id, { sp: p.sp, lvl: p.lvl, exp: p.exp });
    }
  }
  assert.ok(seen.size >= 8, `saw ${seen.size} players`);
});

test('a kill, a respawn and an evolution never duplicate an id', () => {
  const { w, me } = newWorld();
  const before = [...w.players.values()].map(p => p.id);

  me.hp = 1;
  w.damage(me, 1e9, [...w.players.values()].find(p => p.id !== me.id).id);
  assert.ok(me.dead, 'the player died');
  me.deadT = 2; // past the respawn delay
  w.respawn(me, 'squirtle');
  w.evolve(me, 'wartortle');

  const ids = [...w.players.values()].map(p => p.id);
  assert.equal(new Set(ids).size, ids.length, 'no duplicate ids after respawn and evolution');
  assert.deepEqual(ids.slice(0, before.length), before, 'existing players keep their ids');
  assert.equal(me.sp, 'wartortle');
});

test('orb added/removed deltas reproduce the orb set exactly', () => {
  const { w, me } = newWorld();
  // Mirror what a client keeps: apply the deltas, then compare with the authoritative set.
  const mirror = new Set(w.orbs.keys());
  let added = 0,
    removed = 0;

  for (let t = 0; t < 600; t++) {
    w.setInput(me, { ix: Math.sin(t / 5), iy: Math.cos(t / 7), aim: 0, use: -1 });
    w.tick(1 / 30);

    for (const o of w.added) {
      mirror.add(o.id);
      added++;
    }
    for (const id of w.removed) {
      mirror.delete(id);
      removed++;
    }
    assert.equal(mirror.size, w.orbs.size, `tick ${t}: mirror ${mirror.size} vs world ${w.orbs.size}`);
    for (const id of w.orbs.keys()) assert.ok(mirror.has(id), `tick ${t}: orb ${id} missing from the mirror`);
    w.flush();
  }
  assert.ok(added > 0 && removed > 0, `saw ${added} adds and ${removed} removals`);
});
