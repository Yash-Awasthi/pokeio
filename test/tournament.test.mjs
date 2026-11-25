import test from 'node:test';
import assert from 'node:assert/strict';
import { wilson, tally, schedule, matchSeed, parseArgs, digestOf, markdown } from '../tools/tournament.mjs';

test('wilson 50/100 sits near the standard normal interval', () => {
  const w = wilson(50, 100);
  assert.equal(w.p, 0.5);
  assert.ok(Math.abs(w.lo - 0.404) <= 0.003, `lo ${w.lo}`);
  assert.ok(Math.abs(w.hi - 0.596) <= 0.003, `hi ${w.hi}`);
  assert.ok(w.lo <= 0.5 && w.hi >= 0.5);
});

test('wilson handles zero games', () => {
  assert.doesNotThrow(() => wilson(0, 0));
  const w = wilson(0, 0);
  assert.equal(w.p, 0);
  assert.equal(w.lo, 0);
  assert.equal(w.hi, 1);
});

test('tally excludes draws from n', () => {
  const counts = tally([
    { key: 'a', outcome: 'win' },
    { key: 'a', outcome: 'loss' },
    { key: 'a', outcome: 'draw' },
    { key: 'b', outcome: 'win' },
  ]);
  const a = counts.get('a');
  assert.equal(a.wins, 1);
  assert.equal(a.n, 2);
  assert.equal(a.draws, 1);
  const b = counts.get('b');
  assert.equal(b.wins, 1);
  assert.equal(b.n, 1);
  assert.equal(b.draws, 0);
});

test('schedule pairs seeded slots without mutating starters', () => {
  const starters = Array.from({ length: 453 }, (_, i) => 's' + i);
  const pairs = schedule(starters, 1000, 20260815);
  assert.equal(pairs.length, 500);
  assert.equal(starters.length, 453);

  const allowed = new Set(starters);
  const seen = new Map();
  for (const pair of pairs) {
    assert.equal(pair.length, 2);
    for (const sp of pair) {
      assert.ok(allowed.has(sp), `unexpected starter ${sp}`);
      seen.set(sp, (seen.get(sp) || 0) + 1);
    }
  }
  for (const sp of allowed) assert.ok((seen.get(sp) || 0) >= 2, `${sp} appeared once`);

  assert.deepEqual(schedule(starters, 1000, 20260815), pairs);
  assert.notDeepEqual(schedule(starters, 1000, 20260816), pairs);
});

test('schedule rejects odd match counts', () => {
  const list = Array.from({ length: 10 }, (_, i) => 's' + i);
  assert.throws(() => schedule(list, 999, 1), /even/i);
});

test('matchSeed is deterministic unsigned 32-bit', () => {
  const seed = matchSeed(123, 4);
  assert.equal(seed, matchSeed(123, 4));
  assert.notEqual(matchSeed(123, 4), matchSeed(123, 5));
  assert.ok(Number.isInteger(seed));
  assert.ok(seed >= 0 && seed <= 0xffffffff);
});

test('parseArgs takes even matches, a seed, a level and a markdown path', () => {
  const opts = parseArgs(['--matches', '1000', '--seed=7', '--level', '20', '--md', 'docs/BALANCE.md']);
  assert.equal(opts.matches, 1000);
  assert.equal(opts.seed, 7);
  assert.equal(opts.level, 20);
  assert.equal(opts.md, 'docs/BALANCE.md');
  assert.throws(() => parseArgs(['--matches', '999']), /even/i);
  assert.throws(() => parseArgs(['--nope', '1']), /unknown flag/i);
});

test('digest ignores the wall clock and follows the data', () => {
  const base = {
    seed: 20260815,
    date: '2026-11-26',
    matches: 1000,
    level: 20,
    data: 'data/game.json',
    draws: 60,
    decided: 940,
    cappedDraws: 0,
    avgTicks: 500,
    medianTicks: 400,
    starters: 453,
    positionA: { wins: 470, n: 940, rate: 0.5, lo: 0.47, hi: 0.53 },
    species: [],
    moves: [],
  };
  assert.equal(digestOf(base), digestOf({ ...base, wallMs: 1, digest: 'ignored' }));
  assert.notEqual(digestOf(base), digestOf({ ...base, seed: 20260816 }));
});

test('markdown publishes the seed, date, digest and interval rows', () => {
  const doc = markdown({
    seed: 20260815,
    date: '2026-11-26',
    matches: 1000,
    level: 20,
    data: 'data/game.json',
    digest: 'f'.repeat(64),
    decided: 940,
    draws: 60,
    cappedDraws: 2,
    avgTicks: 500,
    medianTicks: 400,
    starters: 453,
    positionA: { wins: 470, n: 940, rate: 0.5, lo: 0.47, hi: 0.53 },
    species: [{ key: 'charmander', wins: 6, n: 10, rate: 0.6, lo: 0.31, hi: 0.83 }],
    moves: [{ key: 'ember', wins: 3, n: 8, rate: 0.375, lo: 0.14, hi: 0.69 }],
  });
  assert.match(doc, /seed 20260815/);
  assert.match(doc, /2026-11-26/);
  assert.ok(doc.includes('f'.repeat(64)));
  assert.ok(doc.includes('| charmander | 6 | 10 | 0.600 | [0.310, 0.830] |'));
  assert.ok(doc.includes('| ember | 3 | 8 | 0.375 | [0.140, 0.690] |'));
  assert.equal(/[^ -~\n]/.test(doc), false, 'doc is ASCII');
});
