// The dex card's move list: every move a species learns, with the type, power and cooldown the sim will apply.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { moveRows } from '../public/js/movelist.js';
import { cooldown } from '../shared/rules.js';

const FULL = new URL('../data/game.json', import.meta.url);
const data = JSON.parse(fs.readFileSync(fs.existsSync(FULL) ? FULL : new URL('./fixtures/game.fixture.json', import.meta.url)));

test('the move list is the learnset, earliest level first and each move once', () => {
  const form = Object.keys(data.pokemon).find(f => (data.pokemon[f].m || []).length > 4);
  assert.ok(form, 'the data has a form with a real learnset');
  const rows = moveRows(data, form);
  const learn = data.pokemon[form].m;
  assert.ok(rows.length >= 4, `${rows.length} rows`);
  assert.equal(rows.length, new Set(learn.map(([, mv]) => mv)).size, 'one row per distinct move');
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i].lvl >= rows[i - 1].lvl, 'sorted by level');
  // The level shown is the earliest one, which is when the move actually becomes available.
  for (const r of rows) {
    const levels = learn.filter(([, mv]) => mv === r.name).map(([l]) => l);
    assert.equal(r.lvl, Math.min(...levels), `${r.name} starts at Lv${Math.min(...levels)}`);
  }
});

test('every row carries a type, a kind, the power from the data and the real cooldown', () => {
  const form = Object.keys(data.pokemon).find(f => (data.pokemon[f].m || []).length > 4);
  for (const r of moveRows(data, form)) {
    const m = data.moves[r.name];
    assert.ok(r.title, 'a display name');
    assert.equal(r.type, m.t);
    assert.equal(r.power, m.p || 0);
    assert.ok(r.kind, 'a kind label for the card');
    assert.equal(r.cd, Math.round(cooldown(m.pp, m.p) * 10) / 10, `${r.title} cooldown matches the sim`);
    assert.ok(r.cd > 0.3 && r.cd < 3, `a sensible cooldown (${r.cd}s)`);
  }
});

test('the limit keeps the earliest moves and an unknown form gives an empty list', () => {
  const form = Object.keys(data.pokemon).find(f => (data.pokemon[f].m || []).length > 4);
  const all = moveRows(data, form);
  const four = moveRows(data, form, { limit: 4 });
  assert.deepEqual(four, all.slice(0, 4));
  assert.deepEqual(moveRows(data, 'no-such-form'), []);
  assert.deepEqual(moveRows({}, form), []);
});
