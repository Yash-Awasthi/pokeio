// The daily challenge is a pure function of the calendar day, so every machine plays the same world.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { dayKey, dailySeed, dailyStarters, tableLine, DAILY_SIZE } from '../shared/daily.js';
import { starterList } from '../shared/sim.js';

const FULL = new URL('../data/game.json', import.meta.url);
const data = JSON.parse(fs.readFileSync(fs.existsSync(FULL) ? FULL : new URL('./fixtures/game.fixture.json', import.meta.url)));
const starters = starterList(data);

const at = iso => new Date(`${iso}T12:00:00Z`);

test('the day key is the UTC date, and the seed follows the day', () => {
  assert.equal(dayKey(at('2026-11-24')), '2026-11-24');
  assert.equal(dayKey(new Date('2026-11-24T23:59:59Z')), '2026-11-24');
  assert.equal(dayKey(new Date('2026-11-25T00:00:01Z')), '2026-11-25', 'the day rolls over at UTC midnight');

  const a = dailySeed(at('2026-11-24')),
    b = dailySeed(at('2026-11-24')),
    c = dailySeed(at('2026-11-25'));
  assert.equal(a, b, 'the same day gives the same seed everywhere');
  assert.notEqual(a, c, 'the next day gives a different world');
  assert.ok(Number.isInteger(a) && a >= 0 && a <= 0xffffffff, 'the seed fits an unsigned 32-bit integer');
});

test('the starter set is fixed for the day and drawn from the real starters', () => {
  const one = dailyStarters(starters, at('2026-11-24'));
  const two = dailyStarters(starters, at('2026-11-24'));
  assert.deepEqual(one, two, 'same day, same set');
  assert.equal(one.length, Math.min(DAILY_SIZE, starters.length));
  assert.equal(new Set(one).size, one.length, 'no duplicates');
  for (const sp of one) assert.ok(starters.includes(sp), `${sp} is a starter`);
  const next = dailyStarters(starters, at('2026-11-25'));
  assert.notDeepEqual(one, next, 'another day should reshuffle the set');
});

test('the table line names the day and ranks by level, then exp, then id', () => {
  const rows = [
    { id: 3, name: 'Blue', l: 9, e: 10 },
    { id: 1, name: 'Red', l: 12, e: 5 },
    { id: 2, name: 'Green', l: 9, e: 400 },
  ];
  const line = tableLine(rows, at('2026-11-24'));
  assert.equal(line, 'Daily 2026-11-24: 1. Red Lv12 · 2. Green Lv9 · 3. Blue Lv9');
  assert.equal(tableLine([], at('2026-11-24')), 'Daily 2026-11-24: nobody has scored yet');
});
