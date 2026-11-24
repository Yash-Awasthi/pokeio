// The spectator camera target: who a watcher follows, decided the same way on both sides of the socket.
import test from 'node:test';
import assert from 'node:assert/strict';
import { leader } from '../public/js/spectate.js';

const p = (id, l, e = 0, extra = {}) => ({ id, l, e, ...extra });

test('the leader is the highest level, then the most exp, then the lowest id', () => {
  assert.equal(leader([p(1, 5, 100), p(2, 9, 10), p(3, 7, 900)])?.id, 2, 'level wins over exp');
  assert.equal(leader([p(4, 9, 10), p(5, 9, 40)])?.id, 5, 'a level tie goes to exp');
  assert.equal(leader([p(7, 3, 5), p(6, 3, 5)])?.id, 6, 'a full tie goes to the lower id, so the camera never flickers');
});

test('dead, wild and hidden entities are never the camera target', () => {
  const players = [p(1, 40, 0, { d: 1 }), p(2, 39, 0, { w: 1 }), p(3, 38, 0, { np: [0, 0, 0, 1] }), p(4, 2)];
  assert.equal(leader(players)?.id, 4);
  assert.equal(leader([]), null);
  assert.equal(leader(undefined), null);
});

test('fields are optional: a snapshot without level or exp does not throw', () => {
  assert.equal(leader([{ id: 2 }, { id: 1 }])?.id, 1, 'two level-less players: lowest id wins');
  assert.equal(leader([{ id: 9, l: 3 }])?.id, 9);
});
