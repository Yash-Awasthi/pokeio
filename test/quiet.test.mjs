// Quiet (explore) mode: a trainer cannot be knocked out, and wilds only fight back. Off by default.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { World } from '../shared/sim.js';

const FULL = new URL('../data/game.json', import.meta.url);
const data = JSON.parse(fs.readFileSync(fs.existsSync(FULL) ? FULL : new URL('./fixtures/game.fixture.json', import.meta.url)));

function world(quiet) {
  const w = new World(data, { seed: 4242, quiet });
  const me = w.addPlayer('Quiet', 'charmander');
  return { w, me };
}

// Walk the player into a crowd of wilds for a while: the same seed and inputs for both worlds.
function brawl(quiet, ticks = 600) {
  const { w, me } = world(quiet);
  w.addBots(0);
  for (let i = 0; i < ticks; i++) {
    w.setInput(me, { ix: Math.cos(i / 40), iy: Math.sin(i / 40), aim: i / 30, use: i % 3, dodge: false, throw: false });
    w.tick(1 / 30);
    w.flush();
  }
  const mon = me.party[0] ?? me; // the active party member, or the entity itself when the party moved on
  return { w, me, hp: mon.hp, mh: mon.mh, dead: me.dead };
}

test('a trainer cannot be knocked out in quiet mode', () => {
  const quiet = brawl(true);
  assert.ok(quiet.hp > 0, `quiet mode keeps HP (got ${quiet.hp})`);
  assert.equal(quiet.dead, false);
  assert.equal(quiet.w.quiet, true);
});

// The brawl above only proves no ambient wild reached the walker, and that depends on the loaded
// data, so the damage half is one direct blow: it must land loud and be refused quiet.
test('a blow hurts a normal trainer and is refused in a quiet world', () => {
  const blow = quiet => {
    const { w, me } = world(quiet);
    const before = me.hp;
    w.damage(me, 12, null);
    return before - me.hp;
  };
  assert.equal(blow(false), 12, 'a normal world loses HP to the same blow');
  assert.equal(blow(true), 0, 'a quiet world refuses it');
});

test('wilds ignore a quiet trainer until it strikes first', () => {
  const { w, me } = world(true);
  for (let i = 0; i < 300; i++) {
    w.tick(1 / 30);
    w.flush();
  }
  const wilds = [...w.players.values()].filter(p => p.wild && !p.dead);
  const aggroed = wilds.filter(p => p.aggro && !w.players.get(p.aggro)?.wild);
  assert.equal(aggroed.length, 0, `no wild picked a trainer out of ${wilds.length} wilds`);

  // Hit one: it is allowed to fight back, which is what makes quiet mode playable and not just invulnerable.
  const target = wilds[0];
  assert.ok(target, 'there are wilds to test with');
  w.hit(me, target, w.d.moves[me.moves[0]]);
  assert.equal(target.aggro, me.id, 'a struck wild turns on the player');
});

test('quiet mode is off unless asked for, so the simulation is unchanged by default', () => {
  assert.equal(new World(data, { seed: 1 }).quiet, false);
  assert.equal(new World(data, { seed: 1, quiet: true }).quiet, true);
});
