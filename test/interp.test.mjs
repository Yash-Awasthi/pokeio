// Interpolation between 20 Hz snapshots: smooth positions and a measured drop in per-frame jitter.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Interp, DELAY } from '../public/js/interp.js';

const snap = (t, x, id = 2) => ({
  t,
  p: [
    { id: 1, x: 0, y: 0, r: 10 },
    { id, x, y: 0, r: 10 },
  ],
  pr: [],
  z: [],
});
const at = (s, id) => s.p.find(p => p.id === id).x;

test('a frame between two snapshots sits halfway after one tick of delay', () => {
  const i = new Interp();
  i.frame(snap(1, 0), 0);
  i.frame(snap(2, 100), DELAY);
  assert.ok(Math.abs(at(i.sample(DELAY + DELAY / 2), 2) - 50) < 1e-9);
  assert.equal(at(i.sample(0), 2), 0, 'before the first arrival it holds');
});

test('the local player is never delayed', () => {
  const i = new Interp();
  i.frame(snap(1, 0), 0, 2);
  i.frame(snap(2, 100), DELAY, 2);
  assert.equal(at(i.sample(DELAY + DELAY / 2, 2), 2), 100);
});

test('jitter falls to at least half of the raw hold-and-jump steps', () => {
  const frames = [];
  const raw = [];
  const i = new Interp();
  const snaps = [snap(1, 0), snap(2, 100), snap(3, 200)];
  for (let f = 0; f <= 12; f++) {
    const t = f / 60;
    const s = snaps[Math.min(2, Math.floor(t / DELAY + 1e-9))];
    raw.push(at(s, 2));
    frames.push(at(i.frame(s, t), 2));
  }
  const steps = xs => xs.slice(1).map((x, n) => Math.abs(x - xs[n]));
  const stdev = xs => Math.sqrt(xs.reduce((n, x) => n + (x - xs.reduce((a, b) => a + b, 0) / xs.length) ** 2, 0) / xs.length);
  const rawSteps = steps(raw).slice(3, 11),
    smoothSteps = steps(frames).slice(3, 11);
  assert.ok(Math.max(...smoothSteps) < Math.max(...rawSteps) * 0.6, 'no 100 px jumps');
  assert.ok(stdev(smoothSteps) < stdev(rawSteps) / 2, 'even thirds instead of 0,0,100');
});

test('a new entity and a missing coordinate pass through without NaN', () => {
  const i = new Interp();
  i.frame({ t: 1, p: [{ id: 1, x: 0, y: 0 }], pr: [], z: [] }, 0);
  const s = i.frame(
    {
      t: 2,
      p: [
        { id: 1, x: 10, y: 0 },
        { id: 9, x: 40, y: 0 },
      ],
      pr: [],
      z: [],
    },
    DELAY,
  );
  assert.equal(at(s, 9), 40);
  const still = i.frame({ t: 3, p: [{ id: 1, x: undefined, y: 0 }], pr: [], z: [] }, DELAY * 2);
  assert.equal(still.p[0].x, undefined);
});
