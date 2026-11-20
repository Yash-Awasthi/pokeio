// Team mode: two sides, friendly fire off, the score shared. The rules live in shared/rules.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { World } from '../shared/sim.js';
import { TEAMS, pickTeam, teamScores, sameTeam, onTeam } from '../shared/rules.js';

const FULL = new URL('../data/game.json', import.meta.url);
const data = JSON.parse(fs.readFileSync(fs.existsSync(FULL) ? FULL : new URL('./fixtures/game.fixture.json', import.meta.url)));

const world = teams => new World(data, { seed: 9001, teams });

test('a joining trainer takes the side with fewer members, ties to Red', () => {
  const players = [];
  for (let i = 0; i < 6; i++) {
    const team = pickTeam(players);
    players.push({ team });
  }
  assert.deepEqual(
    players.map(p => p.team),
    ['red', 'blue', 'red', 'blue', 'red', 'blue'],
  );
  assert.deepEqual(TEAMS, ['red', 'blue']);

  const w = world(true);
  const a = w.addPlayer('A', 'charmander'),
    b = w.addPlayer('B', 'squirtle'),
    c = w.addPlayer('C', 'bulbasaur');
  assert.equal(a.team, 'red');
  assert.equal(b.team, 'blue');
  assert.equal(c.team, 'red', 'the third join goes back to the smaller side');
  assert.equal(onTeam(a, 'red'), true);
  assert.equal(sameTeam(a, c), true);
  assert.equal(sameTeam(a, b), false);
});

test('friendly fire is off, enemy fire is not', () => {
  const w = world(true);
  const a = w.addPlayer('A', 'charmander'),
    b = w.addPlayer('B', 'squirtle');
  assert.equal(a.team !== b.team, true, 'A and B are on opposite sides');
  a.x = b.x = 0;
  a.y = b.y = 0;
  a.prot = b.prot = 0; // spawn protection is a different rule and would swallow the first hit
  const move = w.d.moves[a.moves[0]];
  const hp = b.hp;
  w.hit(a, b, move);
  assert.ok(b.hp < hp, 'an enemy hit lands');

  // Put them on the same side and hit again: nothing happens at all.
  b.team = a.team;
  const same = b.hp;
  const before = w.fx.length;
  w.hit(a, b, move);
  assert.equal(b.hp, same, 'a teammate takes no damage');
  assert.equal(w.fx.length, before + 1, 'the client still sees why nothing happened');
  assert.equal(w.fx.at(-1).s, 'Team!');

  // The direct damage path is covered too, so a zone or a burn cannot slip through.
  w.damage(b, 40, a.id);
  assert.equal(b.hp, same, 'damage() from a teammate is ignored');
});

test('the score is shared: a side totals its members level, knockouts and survivors', () => {
  const w = world(true);
  const a = w.addPlayer('A', 'charmander'),
    b = w.addPlayer('B', 'squirtle'),
    c = w.addPlayer('C', 'bulbasaur');
  a.l = 10;
  b.l = 7;
  c.l = 12;
  a.kills = 3;
  b.kills = 5;
  c.kills = 1;
  b.dead = true;
  const s = teamScores(w.players.values());
  assert.deepEqual(s.red, { l: 22, kos: 4, alive: 2, members: 2 });
  assert.deepEqual(s.blue, { l: 7, kos: 5, alive: 0, members: 1 });

  // The snapshot carries the side and the table, so a client needs no second message.
  const mine = w.mine(a);
  assert.equal(mine.team, a.team);
  assert.deepEqual(mine.th, s);
});

test('a normal world has no sides, so nothing changes by default', () => {
  const w = world(false);
  const a = w.addPlayer('A', 'charmander');
  assert.equal(a.team, undefined);
  assert.equal(w.mine(a).team, null);
  assert.equal(w.mine(a).th, null);
  assert.deepEqual(teamScores([{ l: 5, kills: 1 }]), { red: { l: 0, kos: 0, alive: 0, members: 0 }, blue: { l: 0, kos: 0, alive: 0, members: 0 } });
});
