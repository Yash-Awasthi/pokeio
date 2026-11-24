// Per-run stats and the local leaderboard: distance that ignores teleports, a ranking that is stable, and a label.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newRun, step, metres, score, rank, label, parseRuns, RUN_LIMIT, TELEPORT, PER_METRE } from '../public/js/runs.js';

const run = (extra = {}) => ({ ...newRun(0), ...extra });

test('distance adds up walking and ignores the first frame, deaths and long jumps', () => {
  const r = run();
  step(r, null, { x: 100, y: 100 });
  assert.equal(r.dist, 0, 'the first sample has nothing to compare with');
  step(r, { x: 0, y: 0 }, { x: 30, y: 40 });
  assert.equal(r.dist, 50, 'a 3-4-5 step is 50 units');
  step(r, { x: 0, y: 0 }, { x: 0, y: TELEPORT + 1 });
  assert.equal(r.dist, 50, 'a jump across the map is a fly or a respawn, not walking');
  step(r, { x: 0, y: 0 }, { x: 10, y: 0, d: 1 });
  assert.equal(r.dist, 50, 'a dead player stops covering ground');
  assert.equal(metres(r), Math.round(50 / PER_METRE), 'metres are world units over PER_METRE');
});

test('a run ranks by level, then knockouts, then catches, then distance', () => {
  assert.ok(score(run({ peak: 9 })) > score(run({ peak: 8, kos: 30 })), 'level beats everything');
  assert.ok(score(run({ peak: 9, kos: 4 })) > score(run({ peak: 9, kos: 3, cats: 40 })), 'then knockouts');
  assert.ok(score(run({ peak: 9, kos: 1, cats: 6 })) > score(run({ peak: 9, kos: 1, cats: 5, dist: 9e6 })), 'then catches');
  assert.ok(score(run({ peak: 9, kos: 1, cats: 1, dist: 900 })) > score(run({ peak: 9, kos: 1, cats: 1, dist: 800 })), 'then distance');
});

test('the leaderboard keeps the best five, best first, and survives junk from storage', () => {
  const runs = [
    { peak: 5, kos: 1, cats: 0, dist: 0 },
    { peak: 12, kos: 0, cats: 0, dist: 0 },
    { peak: 8, kos: 2, cats: 0, dist: 0 },
  ];
  const next = rank(runs, { peak: 10, kos: 0, cats: 0, dist: 0, secs: 30 });
  assert.deepEqual(
    next.map(r => r.peak),
    [12, 10, 8, 5],
  );
  let many = runs;
  for (let i = 0; i < 10; i++) many = rank(many, { peak: i, kos: 0, cats: 0, dist: 0 }, RUN_LIMIT);
  assert.equal(many.length, RUN_LIMIT, 'ten runs later it is still five');

  assert.deepEqual(rank(null, { peak: 1 }).length, 1, 'an empty list is fine');
  assert.deepEqual(parseRuns('not json'), []);
  assert.deepEqual(parseRuns('{"a":1}'), []);
  assert.equal(parseRuns(JSON.stringify(runs)).length, 3);
  assert.deepEqual(parseRuns(JSON.stringify([{ peak: 2 }, null, { nope: 1 }])).length, 1, 'junk entries are dropped');
});

test('a finished run reads as one line', () => {
  const text = label({ peak: 14, kos: 6, cats: 3, dist: 4200 }, 185);
  assert.equal(text, 'Lv14 · 6 KO · 3 caught · 420 m · 3m 5s');
});
