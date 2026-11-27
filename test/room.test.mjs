// One room on its own: fake sockets, a fixed clock, and tick() called by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { World } from '../shared/sim.js';
import { createRoom, intent, cleanOpts, encodeSnapshot, RATE } from '../server/room.mjs';

const FULL = new URL('../data/game.json', import.meta.url);
const data = JSON.parse(fs.readFileSync(fs.existsSync(FULL) ? FULL : new URL('./fixtures/game.fixture.json', import.meta.url)));

const quiet = { log() {}, warn() {} };

function fakeSocket() {
  const handlers = {};
  const sent = [];
  return {
    readyState: 1,
    sent,
    closed: null,
    on(ev, fn) {
      handlers[ev] = fn;
    },
    send(s) {
      sent.push(JSON.parse(s));
    },
    close(code, why) {
      this.readyState = 3;
      this.closed = { code, why };
    },
    fire(ev, arg) {
      handlers[ev]?.(arg);
    },
    last(type) {
      return sent.filter(m => m.t === type).at(-1);
    },
  };
}

function room0(opts = {}) {
  const world = new World(data, { seed: 9 });
  let clock = 1_000_000;
  const room = createRoom({ world, bots: 0, now: () => clock, log: quiet, ...opts });
  return { world, room, tick: n => (clock += n) };
}

test('a join answers with init, a tick with a snapshot, and a chat reaches the room', () => {
  const { room } = room0();
  const ws = fakeSocket();
  room.attach(ws);
  ws.fire('message', JSON.stringify({ t: 'join', name: 'Ash', sp: 'charmander' }));
  const init = ws.last('init');
  assert.equal(typeof init.id, 'number');
  assert.equal(typeof init.seed, 'number');
  assert.ok(Array.isArray(init.orbs));

  room.tick(1 / 30);
  const snap = ws.last('s');
  assert.ok(
    snap.c.p.some(p => p.id === init.id),
    'the joined player is in the snapshot',
  );
  assert.ok(Array.isArray(snap.oa) || Array.isArray(snap.or), 'orb deltas are on the wire');

  ws.fire('message', JSON.stringify({ t: 'chat', s: 'hello' }));
  assert.equal(ws.last('chat').s, 'hello');
});

test('bad messages are counted and never reach the world', () => {
  const { room, world } = room0();
  const ws = fakeSocket();
  room.attach(ws);
  ws.fire('message', JSON.stringify({ t: 'join', name: 'Ash', sp: 'charmander' }));
  const me = [...world.players.values()].find(p => p.name === 'Ash');
  const before = { x: me.x, y: me.y };

  for (const raw of ['not json', '{"t":"nope"}', '{"t":"in","ix":null}', '{"t":"up","i":99}', '{"t":"constructor"}']) ws.fire('message', raw);
  assert.ok(room.stats.rejectedInput >= 1, 'the malformed input was counted');
  assert.ok(room.stats.rejectedMessage >= 2, 'the unknown types were counted');
  assert.equal(me.x, before.x);
  assert.equal(me.y, before.y);

  assert.deepEqual(intent({ ix: 5, iy: -5, aim: 0, use: 9, ad: 9999 }), { ix: 1, iy: -1, aim: 0, ad: 2000, use: -1, dodge: false, throw: false });
  assert.equal(intent({ ix: NaN, iy: 0, aim: 0 }), null);
  assert.deepEqual(cleanOpts({ mastery: 99, shiny: 1 }), { mastery: 5, shiny: true });
});

test('the room refuses the seat after max and the rate cap closes the socket', () => {
  const { room } = room0({ max: 2 });
  const a = fakeSocket(),
    b = fakeSocket(),
    c = fakeSocket();
  room.attach(a);
  room.attach(b);
  a.fire('message', JSON.stringify({ t: 'join', name: 'A', sp: 'charmander' }));
  b.fire('message', JSON.stringify({ t: 'join', name: 'B', sp: 'charmander' }));
  // The room is full of players: a socket may still attach (a spectator has no seat), but a join is refused.
  room.attach(c);
  c.fire('message', JSON.stringify({ t: 'join', name: 'C', sp: 'charmander' }));
  assert.deepEqual(c.closed, { code: 1013, why: 'Server full' });
  for (let i = 0; i < 200; i++) a.fire('message', JSON.stringify({ t: 'in', ix: 0, iy: 0, aim: 0 }));
  assert.equal(a.closed?.code, 1008);
  assert.match(a.closed.why, new RegExp(`^Rate limit: ${RATE} messages/s$`));
});

test('a disconnect frees the entity and tells the room', () => {
  const { room, world } = room0();
  const a = fakeSocket(),
    b = fakeSocket();
  room.attach(a);
  room.attach(b);
  a.fire('message', JSON.stringify({ t: 'join', name: 'Ash', sp: 'charmander' }));
  b.fire('message', JSON.stringify({ t: 'join', name: 'Gary', sp: 'squirtle' }));
  const ash = room.clients.get(a);
  a.fire('close');
  assert.equal(world.players.has(ash.id), false, 'the entity is gone from the world');
  assert.equal(b.last('leave').id, ash.id);
  assert.match(b.last('chat').s, /Ash left\./);
});

test('the encoded snapshot is valid JSON and never carries the literal string undefined', () => {
  const snap = {
    t: 1.5,
    br: undefined,
    day: 0.25,
    sky: [{ k: 'clear' }],
    p: [
      { id: 1, n: 'a', x: 10, y: 10, hp: 5 },
      { id: 2, n: 'b', x: 5000, y: 5000, hp: 5, w: 1 }, // a wild far away is filtered
    ],
    pr: [],
    z: [],
    fx: [],
  };
  const text = encodeSnapshot(snap, 1800).for({ x: 10, y: 10 }, ',"oa":[],"or":[]', { hp: 5 });
  assert.equal(text.includes('undefined'), false, 'no key serialised as the string undefined');
  const got = JSON.parse(text);
  assert.equal(got.t, 's');
  assert.equal(got.c.br, undefined, 'an undefined key is dropped, exactly like JSON.stringify did');
  assert.equal(got.c.day, 0.25);
  assert.deepEqual(
    got.c.p.map(p => p.id),
    [1],
    'a far wild pokemon is filtered out of this client’s view',
  );
  assert.deepEqual(got.me, { hp: 5 });
});

test('the interest radius is a parameter: narrower view, fewer entities', () => {
  const snap = {
    t: 1,
    p: [
      { id: 1, n: 'me', x: 10, y: 10, hp: 5 },
      { id: 2, n: 'close wild', x: 210, y: 10, hp: 5, w: 1 },
      { id: 3, n: 'far wild', x: 1200, y: 10, hp: 5, w: 1 },
      { id: 4, n: 'boss', x: 9000, y: 9000, hp: 5, w: 1, b: 1 },
    ],
    pr: [],
    z: [],
    fx: [{ k: 'feed', s: 'a world-wide message' }],
  };
  const ids = view => JSON.parse(encodeSnapshot(snap, view).for({ x: 10, y: 10 }, '', { hp: 5 })).c.p.map(p => p.id);
  assert.deepEqual(ids(300), [1, 2, 4], 'the player, the wild inside 300 and the always-sent boss');
  assert.deepEqual(ids(1800), [1, 2, 3, 4], 'a wider radius adds the wild at 1200');
  assert.deepEqual(ids(Infinity), [1, 2, 3, 4], 'no radius keeps everything');
  const body = view => encodeSnapshot(snap, view).for({ x: 10, y: 10 }, '', { hp: 5 });
  assert.ok(body(300).length < body(Infinity).length, 'and the narrower view is a shorter message');
});

test('the room view option reaches the encoder', () => {
  const view = radius => {
    const { room, world } = room0({ bots: 0, view: radius });
    const ws = fakeSocket();
    room.attach(ws);
    ws.fire('message', JSON.stringify({ t: 'join', name: 'Ash', sp: 'charmander' }));
    const me = [...room.clients.values()][0];
    const near = world.addPlayer('Close', 'bulbasaur');
    Object.assign(near, { x: me.x + 150, y: me.y, wild: 1 });
    const far = world.addPlayer('Far', 'bulbasaur');
    Object.assign(far, { x: me.x + 900, y: me.y, wild: 1 });
    room.tick(1 / 30);
    return { ids: ws.last('s').c.p.map(p => p.id), me: me.id, near: near.id, far: far.id };
  };
  const narrow = view(400),
    wide = view(1800);
  assert.ok(narrow.ids.includes(narrow.me) && narrow.ids.includes(narrow.near), 'a 400 unit view keeps the client and the wild at 150');
  assert.equal(narrow.ids.includes(narrow.far), false, 'and drops the wild at 900');
  assert.ok(wide.ids.includes(wide.far), 'a 1800 unit view sends the far wild too');
});

test('a spectator joins without taking a seat and watches the leader', () => {
  const { room, world } = room0({ bots: 0 });
  const player = fakeSocket(),
    watcher = fakeSocket();
  room.attach(player);
  player.fire('message', JSON.stringify({ t: 'join', name: 'Ace', sp: 'charmander' }));
  const before = world.players.size;

  room.attach(watcher);
  watcher.fire('message', JSON.stringify({ t: 'join', name: 'Watcher', sp: 'charmander', spectate: true }));
  const init = watcher.last('init');
  assert.ok(init, 'a spectator gets an init');
  assert.equal(init.id, 0, 'and no entity id');
  assert.equal(init.spectate, true);
  assert.equal(world.players.size, before, 'the world gained no player');
  assert.equal(room.viewers.size, 1);

  for (let i = 0; i < 10; i++) room.tick(1 / 30);
  const snap = watcher.last('s');
  assert.ok(snap, 'a spectator gets snapshots');
  assert.equal(snap.me, null, 'with no self state');
  assert.ok(snap.c.p.length > 0, 'and the world in view');
  const leader = room.leader();
  assert.ok(Math.abs(room.viewers.get(watcher).x - leader.x) < 2000 && Math.abs(room.viewers.get(watcher).y - leader.y) < 2000, 'the camera sits on the leader');
});

test('a spectator cannot move, learn, upgrade or respawn, but can talk', () => {
  const { room, world } = room0({ bots: 0 });
  const player = fakeSocket(),
    watcher = fakeSocket();
  room.attach(player);
  player.fire('message', JSON.stringify({ t: 'join', name: 'Ace', sp: 'charmander' }));
  room.attach(watcher);
  watcher.fire('message', JSON.stringify({ t: 'join', name: 'Watcher', sp: 'charmander', spectate: true }));

  const p = [...world.players.values()].find(q => q.name === 'Ace' && !q.bot);
  const start = { x: p.x, y: p.y, moves: p.moves.length, pts: p.pts };
  const messages = [
    { t: 'in', ix: 1, iy: 1, aim: 0, use: 0 },
    { t: 'learn', slot: 0 },
    { t: 'up', i: 0 },
    { t: 'respawn', sp: 'charmander' },
    { t: 'swap', i: 1 },
    { t: 'fly', town: 1 },
  ];
  for (const m of messages) watcher.fire('message', JSON.stringify(m));
  room.tick(1 / 30);
  assert.deepEqual([p.x, p.y], [start.x, start.y], 'a spectator cannot move anyone');
  assert.equal(p.moves.length, start.moves, 'nor spend a move slot');
  assert.equal(p.pts, start.pts, 'nor an upgrade point');
  assert.equal(room.stats.rejectedMessage, 0, 'their messages are ignored, not counted as malformed');

  watcher.fire('message', JSON.stringify({ t: 'chat', s: 'nice run' }));
  const chat = watcher.last('chat');
  assert.equal(chat.s, 'nice run');
  assert.equal(chat.n, 'Watcher', 'chat carries the spectator name, not an entity');
});

test('a daily room posts the shared table into the game log, at most every 30 s', () => {
  const world = new World(data, { seed: 77 });
  let clock = 0;
  const room = createRoom({ world, bots: 0, now: () => clock, log: quiet, daily: true });
  const a = fakeSocket();
  room.attach(a);
  a.fire('message', JSON.stringify({ t: 'join', name: 'Ace', sp: 'charmander' }));
  a.fire('message', JSON.stringify({ t: 'join', name: 'Ace', sp: 'charmander' })); // second join on the same socket is ignored
  for (let i = 0; i < 3; i++) room.tick(1 / 30);
  const first = a.sent.filter(m => m.t === 'chat' && /^Daily /.test(m.s));
  assert.equal(first.length, 1, 'the table is posted once at the start of the room');

  clock = 20000;
  for (let i = 0; i < 3; i++) room.tick(1 / 30);
  assert.equal(a.sent.filter(m => m.t === 'chat' && /^Daily /.test(m.s)).length, 1, 'not again inside 30 s');

  clock = 31000;
  room.tick(1 / 30);
  const all = a.sent.filter(m => m.t === 'chat' && /^Daily /.test(m.s));
  assert.equal(all.length, 2, 'a new table after 30 s');
  assert.match(all[1].s, /Daily \d{4}-\d{2}-\d{2}: /);
  assert.match(all[1].s, /Ace Lv/, 'the table names the trainers in the room');
});
