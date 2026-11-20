// Touch input without a browser: the stick math, the tap-to-target rule, and the intent `read()` produces.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Input } from '../public/js/input.js';
import { stickVector, pickTarget, TAP_SLOP, TAP_MS, STICK_RADIUS } from '../public/js/touch.js';

const fakeRenderer = (cam = { x: 0, y: 0, z: 1 }) => ({ cam, screenToWorld: (sx, sy) => [sx - 180, sy - 320] });

// A 360x640 phone: the game canvas is the whole screen.
const phone = () => {
  let t = 0;
  const input = new Input(null, [], { now: () => t });
  input.setClock = v => (t = v);
  return input;
};

const touch = (id, clientX, clientY) => ({ identifier: id, clientX, clientY });

test('the stick is zero at its origin and saturates at the radius', () => {
  assert.deepEqual(stickVector(100, 100, 100, 100), { dx: 0, dy: 0 });
  const half = stickVector(100, 100, 125, 100);
  assert.ok(Math.abs(half.dx - 0.5) < 1e-9, 'half the radius is half tilt');
  const far = stickVector(100, 100, 400, 100);
  assert.ok(Math.abs(far.dx - 1) < 1e-9 && Math.abs(far.dy) < 1e-9, 'past the radius it stops at full tilt');
  const diag = stickVector(0, 0, 30, 40); // exactly STICK_RADIUS*? length 50
  assert.ok(Math.abs(Math.hypot(diag.dx, diag.dy) - Math.min(1, 50 / STICK_RADIUS)) < 1e-9);
});

test('a tap picks the nearest live unit to the tapped point, not the nearest one to the player', () => {
  const me = { id: 1, x: 0, y: 0, r: 12 };
  const near = { id: 2, x: 60, y: 0, r: 12 };
  const far = { id: 3, x: 300, y: 0, r: 12 };
  const dead = { id: 4, x: 305, y: 0, r: 12, d: 1 };
  const npc = { id: 5, x: 310, y: 0, r: 12, np: [0, 0, 0, 1] };
  const players = [me, near, far, dead, npc];
  assert.equal(pickTarget(290, 0, players, me)?.id, 3, 'the tapped spot wins over the nearest to me');
  assert.equal(pickTarget(20, 0, players, me)?.id, 2);
  assert.equal(pickTarget(2000, 0, players, me), null, 'nothing within reach of the tap');
  assert.notEqual(pickTarget(0, 0, players, me)?.id, 1, 'never the player itself');
  assert.notEqual(pickTarget(300, 0, players, me)?.id, 4, 'never a dead unit');
  assert.notEqual(pickTarget(310, 0, players, me)?.id, 5, 'never a hidden npc');
});

test('a tap on a phone locks the aim on the tapped unit, and the stick still steers', () => {
  const input = phone();
  const renderer = fakeRenderer();
  const me = { id: 1, x: 180, y: 320, r: 12, fa: 0 };
  const target = { id: 7, x: 300, y: 320, r: 12 };
  const players = [me, target];

  // Drag the stick right and read: steering follows the stick, aim takes the nearest foe.
  input.touchStart(touch(1, 40, 500));
  input.touchMove(touch(1, 90, 500));
  let out = input.read(renderer, me, players);
  assert.ok(out.ix > 0.9, 'full tilt right');
  assert.ok(Math.abs(out.iy) < 1e-9);
  assert.equal(out.aim, 0, 'foe straight to the right is 0 radians');

  // Lift the steering finger, then tap: a quick lift that did not move is a tap, here far to the left.
  input.touchEnd(touch(1, 90, 500));
  input.setClock(1000);
  input.touchStart(touch(2, 60, 320));
  input.setClock(1000 + TAP_MS - 10);
  assert.equal(input.touchEnd(touch(2, 60, 320)), true, 'a still finger under TAP_MS is a tap');

  // Nothing is near the tapped point, so the aim goes there instead of to the foe.
  out = input.read(renderer, me, players);
  assert.deepEqual(input.tapPoint, { x: 60 - 180, y: 320 - 320 }, 'pinned to world coordinates on the next frame');
  const want = Math.atan2(input.tapPoint.y - me.y, input.tapPoint.x - me.x);
  assert.ok(Math.abs(out.aim - want) < 1e-9, 'aims at the tapped point when nothing is near it');
  assert.ok(input.tapPoint, 'the tap survives a read');
});

test('a drag is not a tap, and a slow press is not either', () => {
  const input = phone();
  const renderer = fakeRenderer();
  const me = { id: 1, x: 180, y: 320, r: 12, fa: 0 };
  input.usedTouch = true;

  input.setClock(0);
  input.touchStart(touch(1, 40, 500));
  input.setClock(50);
  input.touchMove(touch(1, 40 + TAP_SLOP + 2, 500));
  input.setClock(60);
  assert.equal(input.touchEnd(touch(1, 40 + TAP_SLOP + 2, 500)), false, 'moving past TAP_SLOP is a drag');
  assert.equal(input.tapPoint, null);

  input.setClock(1000);
  input.touchStart(touch(2, 40, 500));
  input.setClock(1000 + TAP_MS + 50);
  assert.equal(input.touchEnd(touch(2, 40, 500)), false, 'held too long to be a tap');
  assert.equal(input.tapPoint, null);

  // With no tap point the touch aim falls back to the nearest foe and a 250-unit reach.
  const foe = { id: 3, x: 180, y: 420, r: 12 };
  const out = input.read(renderer, me, [me, foe]);
  assert.ok(Math.abs(out.aim - Math.PI / 2) < 1e-9, 'aims down at the only foe');
  assert.equal(out.ad, 100);
});

test('a tap on a unit keeps that unit as the target, and lets go when it dies', () => {
  const input = phone();
  const renderer = fakeRenderer();
  const me = { id: 1, x: 0, y: 0, r: 12, fa: 0 };
  const hunted = { id: 8, x: 120, y: 0, r: 12 };
  const other = { id: 9, x: 0, y: -400, r: 12 }; // far from the tapped spot
  input.touchStart(touch(1, 300, 320));
  input.setClock(100);
  assert.equal(input.touchEnd(touch(1, 300, 320)), true);
  let out = input.read(renderer, me, [me, hunted, other]);
  assert.equal(out.aim, 0, 'the tapped unit is dead ahead');
  assert.equal(input.tap, 8, 'the reticle follows the tapped unit');

  // Even when the tapped unit is dead, the aim stays on the spot the finger chose.
  hunted.d = 1;
  out = input.read(renderer, me, [me, hunted, other]);
  assert.equal(input.tap, null);
  assert.ok(Math.abs(out.aim) < 1e-9, 'still aims at the tapped spot, which is straight right');
});
