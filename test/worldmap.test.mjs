// World map: per-region progress rows, and Fly costs an upgrade point.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { World, REGIONS, FLY_COST, TILE } from '../shared/sim.js';
import { regionRows } from '../public/js/worldmap.js';

const FULL = new URL('../data/game.json', import.meta.url);
const data = JSON.parse(fs.readFileSync(fs.existsSync(FULL) ? FULL : new URL('./fixtures/game.fixture.json', import.meta.url)));

function flyer() {
  const w = new World(data, { seed: 7 });
  const p = w.addPlayer('Flyer', 'charmander');
  p.calm = 5;
  p.flyCd = 0;
  return { w, p };
}

test('fly charges upgrade points and lands at the town', () => {
  const { w, p } = flyer();
  p.pts = 3;
  const dest = w.towns[0];
  w.fly(p, 0);
  assert.equal(p.pts, 3 - FLY_COST);
  assert.equal(p.x, dest.x);
  assert.equal(p.y, dest.y + TILE * 6);
  assert.ok(p.flyCd > 0);
});

test('fly with no points is refused without moving or charging', () => {
  const { w, p } = flyer();
  p.pts = 0;
  const x = p.x,
    y = p.y;
  w.fly(p, 1);
  assert.equal(p.x, x);
  assert.equal(p.y, y);
  assert.equal(p.pts, 0);
  assert.match(w.fx.at(-1).s, new RegExp(`costs ${FLY_COST} upgrade point`));
});

test('one row per region carries the progress and the native sample', () => {
  const w = new World(data, { seed: 7 });
  const visited = new Set(w.towns.slice(0, 10).map(t => t.id));
  const rows = regionRows(data, { towns: w.towns, visited, badges: i => (i === 0 ? [0, 1] : []), champs: i => (i === 2 ? 1 : 0), here: 1 });
  assert.equal(rows.length, REGIONS.length);
  assert.equal(rows.filter(r => r.here).length, 1);
  assert.equal(rows[1].here, true);
  assert.equal(
    rows.reduce((n, r) => n + r.seen, 0),
    10,
  );
  assert.equal(
    rows.reduce((n, r) => n + r.towns, 0),
    w.towns.length,
  );
  assert.equal(rows[0].badges, 2);
  assert.equal(rows[0].badgeTotal, REGIONS[0].gyms.length);
  assert.equal(rows[2].champs, 1);
  for (const r of rows) assert.equal(r.natives.count, r.natives.names.length + r.natives.more);
});
