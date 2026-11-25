// Share pictures: the stamp under the frame names the seed, the run and when it was taken.
import test from 'node:test';
import assert from 'node:assert/strict';
import { stampRows, BAND } from '../public/js/share.js';
import { newRun } from '../public/js/runs.js';

test('the stamp carries the seed, the mode and the run', () => {
  const run = { ...newRun(0), peak: 12, kos: 34, cats: 5, dist: 2100 };
  const rows = stampRows({ seed: 4242, mode: 'daily', name: 'Red', run, secs: 192, when: new Date('2026-11-25T14:03:09Z') });
  assert.equal(rows.length, 3);
  assert.equal(rows[0], 'PokeIO · daily · seed 4242');
  assert.equal(rows[1], 'Red · Lv12 · 34 KO · 5 caught · 210 m · 3m 12s');
  assert.equal(rows[2], '2026-11-25 14:03');
  assert.ok(BAND > 0, 'the band under the frame has a height');
});

test('an unnamed player and a fresh run still make a readable stamp', () => {
  const rows = stampRows({ seed: 7 });
  assert.equal(rows[0], 'PokeIO · ffa · seed 7');
  assert.equal(rows[1], 'Trainer · Lv1 · 0 KO · 0 caught · 0 m · 0m 0s');
});
