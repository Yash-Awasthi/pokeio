// A gamepad drives the same intent as WASD, and the mapping is pure so it can be tested without hardware.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Input } from '../public/js/input.js';
import { padIntent, PAD_DEAD } from '../public/js/gamepad.js';

const pad = (axes = [0, 0, 0, 0], pressed = []) => ({
  connected: true,
  axes,
  buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: pressed.includes(i) })),
});

const fakeRenderer = { cam: { x: 0, y: 0, z: 1 }, screenToWorld: (sx, sy) => [sx - 180, sy - 320] };
const me = { id: 1, x: 0, y: 0, r: 12, fa: 0 };
const foe = { id: 2, x: 200, y: 0, r: 12 };

const withPad = p => new Input(null, [], { now: () => 0, pad: () => p });

test('the left stick moves exactly like the WASD keys', () => {
  const player = withPad(pad([1, 0, 0, 0]));
  const keys = new Input(null, [], { now: () => 0, pad: () => null });
  keys.keys.add('KeyD');
  const a = player.read(fakeRenderer, me, [me]);
  const b = keys.read(fakeRenderer, me, [me]);
  assert.equal(a.ix, 1);
  assert.equal(b.ix, 1);
  assert.deepEqual([a.ix, a.iy], [b.ix, b.iy], 'a full stick right is a held D');

  const half = withPad(pad([0, 0.5, 0, 0]));
  assert.equal(half.read(fakeRenderer, me, [me]).iy, 0.5, 'analog values survive: a stick is not a key');
});

test('inside the dead zone the stick is centred, so a resting thumb does not drift', () => {
  const inside = padIntent(pad([PAD_DEAD / 2, -PAD_DEAD / 2, 0, 0]));
  assert.equal(inside.moving, false);
  assert.equal(inside.ix, 0);
  assert.equal(inside.iy, 0);
  const outside = padIntent(pad([0.9, 0, 0, 0]));
  assert.equal(outside.moving, true);
  assert.equal(outside.ix, 0.9);
  assert.equal(padIntent(null), null, 'no pad, no intent');
});

test('face buttons are moves 1-4 and the shoulders are dodge and throw', () => {
  assert.equal(padIntent(pad([0, 0, 0, 0], [0])).use, 0);
  assert.equal(padIntent(pad([0, 0, 0, 0], [1])).use, 1);
  assert.equal(padIntent(pad([0, 0, 0, 0], [2])).use, 2);
  assert.equal(padIntent(pad([0, 0, 0, 0], [3])).use, 3);
  assert.equal(padIntent(pad([0, 0, 0, 0], [7])).use, 0, 'RT is a trigger for move 1');
  assert.equal(padIntent(pad([0, 0, 0, 0], [6])).use, 1, 'LT is a trigger for move 2');
  assert.equal(padIntent(pad([0, 0, 0, 0], [5])).dodge, true);
  assert.equal(padIntent(pad([0, 0, 0, 0], [4])).throw, true);
  assert.equal(padIntent(pad([0, 0, 0, 0], [9])).use, -1, 'an unmapped button fires nothing');
});

test('the right stick aims, and letting go falls back to the nearest foe', () => {
  const aiming = withPad(pad([0, 0, 0, 1]));
  const out = aiming.read(fakeRenderer, me, [me, foe]);
  assert.ok(Math.abs(out.aim - Math.PI / 2) < 1e-9, 'right stick down means aim down, even with a foe to the right');
  assert.equal(out.ad, 300);

  // Stick released after use: the pad keeps steering to the nearest foe rather than snapping to the old angle.
  const released = withPad(pad([0, 0, 0, 0]));
  released.read(fakeRenderer, me, [me, foe]); // one frame with the stick held
  released.padSource = () => pad([0, 0, 0, 0]);
  released.usedPad = true;
  const back = released.read(fakeRenderer, me, [me, foe]);
  assert.equal(back.aim, 0, 'aims at the foe on the right');
  assert.equal(back.ad, 200);
});

test('pad input produces the same intent shape as every other source', () => {
  const input = withPad(pad([0.5, 0, 0.5, 0], [1, 4]));
  const out = input.read(fakeRenderer, me, [me, foe]);
  assert.deepEqual(Object.keys(out).sort(), ['ad', 'aim', 'dodge', 'ix', 'iy', 'throw', 'use']);
  assert.equal(out.use, 1);
  assert.equal(out.throw, true);
  assert.equal(out.dodge, false);
  assert.ok(Math.abs(out.ix - 0.5) < 1e-9);
});
