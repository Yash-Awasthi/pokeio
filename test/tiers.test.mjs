// Bot difficulty tiers: reaction time and aim error only, never a stat change.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { World } from '../shared/sim.js';
import { BOT_TIERS, BOT_TIER_NAMES } from '../shared/rules.js';
import { angDiff } from '../shared/world/util.js';

const FULL = new URL('../data/game.json', import.meta.url);
const data = JSON.parse(fs.readFileSync(fs.existsSync(FULL) ? FULL : new URL('./fixtures/game.fixture.json', import.meta.url)));
const TIERS = ['easy', 'normal', 'hard'];
const SPECIES = 'charmander';
const LEVEL = 20;
const DT = 1 / 100;

function bot(tier, seed = 99) {
  const w = new World(data, { seed, wilds: 0 });
  w.players.clear();
  const p = w.addPlayer('bot', SPECIES, { bot: true, tier, lvl: LEVEL });
  w.place(p, SPECIES, SPECIES, LEVEL, 1000, 1000);
  return { w, p };
}

// Decision cadence: count the ticks where think() set a fresh interval, then average the gap.
function reaction(tier, steps = 6000) {
  const { w, p } = bot(tier);
  let fires = 0;
  let prev = p.think;
  for (let i = 0; i < steps; i++) {
    w.think(p, DT);
    if (p.think > prev) fires++;
    prev = p.think;
  }
  return (steps * DT) / fires;
}

// Aim error: bearing to a foe straight east (angle 0), sampled from fight() decisions.
function aimError(tier, samples = 500) {
  const { w, p } = bot(tier);
  const q = w.addPlayer('foe', SPECIES, { bot: true, tier: 'normal', lvl: LEVEL });
  w.place(q, SPECIES, SPECIES, LEVEL, 1300, 1000);
  let sum = 0;
  for (let i = 0; i < samples; i++) {
    w.fight(p, q, 300);
    sum += Math.abs(angDiff(p.aim, 0));
  }
  return sum / samples;
}

// One duel with the tier on a chosen side; the same species and level on both sides.
function duel(seed, left, right) {
  const w = new World(data, { seed, wilds: 0 });
  w.players.clear();
  const a = w.addPlayer('a', SPECIES, { bot: true, tier: left, lvl: LEVEL });
  const b = w.addPlayer('b', SPECIES, { bot: true, tier: right, lvl: LEVEL });
  w.place(a, SPECIES, SPECIES, LEVEL, 1000, 1000);
  w.place(b, SPECIES, SPECIES, LEVEL, 1300, 1000);
  for (let t = 0; t < 3600 && !a.dead && !b.dead; t++) w.tick(1 / 30);
  return a.dead && b.dead ? 'draw' : a.dead ? 'right' : b.dead ? 'left' : 'draw';
}

test('three tiers expose only reaction and aim knobs', () => {
  assert.deepEqual(BOT_TIER_NAMES, TIERS);
  for (const tier of TIERS) {
    assert.deepEqual(Object.keys(BOT_TIERS[tier]).sort(), ['aim', 'react']);
    const [lo, span] = BOT_TIERS[tier].react;
    assert.ok(lo > 0 && span >= 0, `${tier} react ${BOT_TIERS[tier].react}`);
    assert.ok(BOT_TIERS[tier].aim >= 0, `${tier} aim ${BOT_TIERS[tier].aim}`);
  }
  const mean = tier => BOT_TIERS[tier].react[0] + BOT_TIERS[tier].react[1] / 2;
  assert.ok(mean('easy') > mean('normal') && mean('normal') > mean('hard'));
  assert.ok(BOT_TIERS.easy.aim > BOT_TIERS.hard.aim && BOT_TIERS.hard.aim > BOT_TIERS.normal.aim);
});

test('measured reaction time matches each tier and orders easy > normal > hard', () => {
  const seen = {};
  for (const tier of TIERS) {
    const [lo, span] = BOT_TIERS[tier].react;
    const expected = lo + span / 2 + DT;
    const got = (seen[tier] = reaction(tier));
    assert.ok(Math.abs(got - expected) < 0.02, `${tier}: ${got.toFixed(4)} s vs ${expected.toFixed(4)} s`);
  }
  assert.ok(seen.easy > seen.normal + 0.05, `easy ${seen.easy} normal ${seen.normal}`);
  assert.ok(seen.normal > seen.hard + 0.05, `normal ${seen.normal} hard ${seen.hard}`);
});

test('measured aim error is the configured uniform error', () => {
  const easy = aimError('easy');
  const normal = aimError('normal');
  const hard = aimError('hard');
  // Uniform +-aim has mean absolute error aim/2; normal is exact.
  assert.ok(Math.abs(easy - BOT_TIERS.easy.aim / 2) < 0.02, `easy ${easy}`);
  assert.equal(normal, 0);
  assert.ok(Math.abs(hard - BOT_TIERS.hard.aim / 2) < 0.005, `hard ${hard}`);
  assert.ok(easy > hard && hard > normal);
});

test('a tier changes no stat, move or level', () => {
  const a = bot('easy', 1234).p;
  const b = bot('hard', 1234).p;
  assert.equal(a.sp, b.sp);
  assert.equal(a.lvl, b.lvl);
  assert.equal(a.form, b.form);
  assert.equal(a.mh, b.mh);
  assert.deepEqual(a.stat, b.stat);
  assert.deepEqual(a.moves, b.moves);
  assert.deepEqual(a.iv, b.iv);
  assert.deepEqual(a.up, b.up);
  assert.equal(a.nat, b.nat);
  assert.equal(a.ab, b.ab);
  assert.equal(a.exp, b.exp);
  assert.equal(a.r, b.r);
  assert.deepEqual(a.types, b.types);
});

test('hard beats easy over seeded duels', () => {
  const games = 40;
  let hard = 0;
  let easy = 0;
  let draws = 0;
  for (let i = 0; i < games; i++) {
    const hardLeft = i % 2 === 0;
    const out = duel(9000 + i, hardLeft ? 'hard' : 'easy', hardLeft ? 'easy' : 'hard');
    if (out === 'draw') draws++;
    else if ((out === 'left') === hardLeft) hard++;
    else easy++;
  }
  assert.equal(hard + easy + draws, games);
  assert.ok(hard > easy, `hard ${hard} easy ${easy} draws ${draws}`);
});
