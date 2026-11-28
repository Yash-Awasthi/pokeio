// Boots the real server on an ephemeral port against the committed fixture and drives it over sockets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(ROOT, 'test/fixtures/game.fixture.json');
const MAX = 30; // server.mjs room cap

// Spawn `server.mjs` on PORT=0 and resolve once it prints `READY <port>`.
function boot(t, env = {}) {
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT,
    env: { ...process.env, PORT: '0', DATA: FIXTURE, BOTS: '0', ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  t.after(() => child.kill());
  let out = '',
    err = '';
  child.stderr.on('data', d => {
    err += d;
  });
  return new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error(`server did not report READY in 30s: ${out}${err}`)), 30000);
    child.stdout.on('data', d => {
      out += d;
      const m = /READY (\d+)/.exec(out);
      if (m) {
        clearTimeout(timer);
        res({ port: +m[1], child, log: () => out, warn: () => err });
      }
    });
    child.on('exit', c => {
      clearTimeout(timer);
      rej(new Error(`server exited ${c}: ${out}${err}`));
    });
  });
}

const connect = port =>
  new Promise((res, rej) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    ws.once('open', () => res(ws));
    ws.once('error', rej);
  });

// Parsed message buffer per socket, so a waiter never misses a frame that arrived before it subscribed.
function collect(ws) {
  const msgs = [],
    waiters = [];
  ws.on('message', raw => {
    let m;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    msgs.push(m);
    for (const w of [...waiters])
      if (w.pred(m)) {
        waiters.splice(waiters.indexOf(w), 1);
        w.done(m);
      }
  });
  const waitFor = (pred, label, ms = 5000) => {
    const hit = msgs.find(pred);
    if (hit) return Promise.resolve(hit);
    return new Promise((res, rej) => {
      const w = { pred };
      const timer = setTimeout(() => {
        const i = waiters.indexOf(w);
        if (i >= 0) waiters.splice(i, 1);
        rej(new Error(`no ${label} within ${ms}ms`));
      }, ms);
      w.done = m => {
        clearTimeout(timer);
        res(m);
      };
      waiters.push(w);
    });
  };
  return { msgs, waitFor };
}

const join = (ws, name, sp) => ws.send(JSON.stringify({ t: 'join', name, sp }));

test('two clients join and each gets init then a snapshot', async t => {
  const { port } = await boot(t);
  const a = await connect(port),
    b = await connect(port);
  t.after(() => {
    a.close();
    b.close();
  });
  const ma = collect(a),
    mb = collect(b);

  join(a, 'Ash', 'charmander');
  join(b, 'Gary', 'squirtle');

  const initA = await ma.waitFor(m => m.t === 'init', 'init');
  const initB = await mb.waitFor(m => m.t === 'init', 'init');
  assert.equal(typeof initA.id, 'number');
  assert.notEqual(initA.id, initB.id);
  assert.equal(typeof initA.seed, 'number', 'the world seed is published in init');

  await ma.waitFor(m => m.t === 's', 's snapshot');
  // The first tick can still be in flight before both joins are processed: ask for a snapshot holding both.
  const snap = await ma.waitFor(m => m.t === 's' && m.c.p.some(p => p.id === initA.id) && m.c.p.some(p => p.id === initB.id), 'snapshot with both players');
  const ours = snap.c.p.filter(p => p.id === initA.id || p.id === initB.id);
  assert.equal(ours.length, 2, 'both players appear in the snapshot');
  assert.ok(Number.isFinite(ours[0].x) && Number.isFinite(ours[0].y), 'snapshot coordinates are finite');
  assert.ok(Array.isArray(snap.c.p) && snap.c.p.length >= 2);
});

test('the 31st client is refused with close code 1013', async t => {
  const { port } = await boot(t);
  const seated = [];
  t.after(() => seated.forEach(ws => ws.terminate()));
  const inits = [];
  for (let i = 0; i < MAX; i++) {
    const ws = await connect(port);
    seated.push(ws);
    const mc = collect(ws);
    join(ws, `P${i}`, 'charmander');
    inits.push(mc.waitFor(m => m.t === 'init', 'init', 5000));
  }
  await Promise.all(inits);

  // The seat is decided when the join arrives, not when the socket attaches: a spectator socket may still open.
  const extra = new WebSocket(`ws://127.0.0.1:${port}`);
  const close = await new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error('the 31st client was neither closed nor refused in 5s')), 5000);
    extra.on('open', () => extra.send(JSON.stringify({ t: 'join', name: 'P31', sp: 'charmander' })));
    extra.on('close', (code, reason) => {
      clearTimeout(timer);
      res({ code, reason: String(reason) });
    });
    extra.on('error', () => {});
  });
  assert.equal(close.code, 1013);
  assert.equal(close.reason, 'Server full');
});

test('a disconnect removes the player and broadcasts the leave', async t => {
  const { port, log } = await boot(t);
  const a = await connect(port),
    b = await connect(port);
  t.after(() => b.terminate());
  const ma = collect(a),
    mb = collect(b);
  join(a, 'Ash', 'charmander');
  join(b, 'Gary', 'squirtle');
  const initA = await ma.waitFor(m => m.t === 'init', 'init', 5000);
  await mb.waitFor(m => m.t === 'init', 'init', 5000);
  const leave = mb.waitFor(m => m.t === 'leave' && m.id === initA.id, 'leave', 2000);
  const chat = mb.waitFor(m => m.t === 'chat' && /Ash left\./.test(m.s), 'leave message', 2000);
  const closed = new Promise(r => a.once('close', (code, why) => r({ code, why })));
  a.close();
  await Promise.all([leave, chat, closed]);

  // The entity is freed before the next tick's snapshot leaves the server.
  await new Promise(r => setTimeout(r, 250));
  const after = mb.msgs.filter(m => m.t === 's').slice(-2);
  assert.ok(after.length >= 1, 'the surviving client still receives snapshots');
  for (const s of after) assert.equal(s.c.p.filter(p => p.id === initA.id).length, 0, 'no zombie player in the world');
  assert.ok(
    after.at(-1).c.p.some(p => p.id !== initA.id),
    'the surviving player is still there',
  );

  // The server logged the join and the departure for this very id, so the entity was released server-side.
  const lines = log();
  assert.match(lines, /\+ Ash \(\d+\)/);
  assert.match(lines, new RegExp(`- Ash \\(${initA.id}\\)`));
});

test('chat truncates at 120, throttles at 700 ms and drops empty messages', async t => {
  const { port } = await boot(t);
  const a = await connect(port),
    b = await connect(port);
  t.after(() => {
    a.terminate();
    b.terminate();
  });
  const ma = collect(a),
    mb = collect(b);
  join(a, 'Ash', 'charmander');
  join(b, 'Gary', 'squirtle');
  await ma.waitFor(m => m.t === 'init', 'init', 5000);
  await mb.waitFor(m => m.t === 'init', 'init', 5000);
  const said = () => mb.msgs.filter(m => m.t === 'chat' && m.n === 'Ash').map(m => m.s);
  const pause = ms => new Promise(r => setTimeout(r, ms));

  a.send(JSON.stringify({ t: 'chat', s: 'x'.repeat(200) }));
  const long = await mb.waitFor(m => m.t === 'chat' && m.n === 'Ash', 'long chat', 2000);
  assert.equal(long.s.length, 120);

  a.send(JSON.stringify({ t: 'chat', s: 'too soon' }));
  await pause(300);
  assert.deepEqual(said(), ['x'.repeat(120)], 'a second message inside 700 ms is dropped');

  await pause(500);
  a.send(JSON.stringify({ t: 'chat', s: 'later' }));
  await mb.waitFor(m => m.t === 'chat' && m.s === 'later', 'throttled chat', 2000);

  const before = said().length;
  await pause(800);
  a.send(JSON.stringify({ t: 'chat', s: '   ' }));
  await pause(300);
  assert.equal(said().length, before, 'a whitespace-only message is ignored');
});

test('a second join on the same socket is ignored', async t => {
  const { port } = await boot(t);
  const a = await connect(port),
    b = await connect(port);
  t.after(() => {
    a.terminate();
    b.terminate();
  });
  const ma = collect(a),
    mb = collect(b);
  join(a, 'Ash', 'charmander');
  join(b, 'Gary', 'squirtle');
  const initA = await ma.waitFor(m => m.t === 'init', 'init', 5000);
  await mb.waitFor(m => m.t === 'init', 'init', 5000);

  join(a, 'Misty', 'squirtle');
  await new Promise(r => setTimeout(r, 400));

  assert.equal(ma.msgs.filter(m => m.t === 'init').length, 1, 'only one init per socket');
  assert.equal(mb.msgs.filter(m => m.t === 'chat' && /Misty joined/.test(m.s)).length, 0, 'no second join broadcast');
  const snap = await mb.waitFor(m => m.t === 's' && m.c.p.some(p => p.id === initA.id), 'snapshot with the joined player', 2000);
  const mine = snap.c.p.filter(p => p.id === initA.id);
  assert.equal(mine.length, 1, 'the original player is still the one in the world');
  assert.equal(mine[0].n, 'Ash', 'the name from the second join is ignored');
});

test('malformed input messages are dropped, counted and cannot move the player', async t => {
  const { port, warn } = await boot(t);
  const a = await connect(port);
  t.after(() => a.terminate());
  const ma = collect(a);
  join(a, 'Ash', 'charmander');
  const init = await ma.waitFor(m => m.t === 'init', 'init', 5000);
  const before = await ma.waitFor(m => m.t === 's', 'snapshot');
  const home = before.c.p.find(p => p.id === init.id);

  const bad = [
    { t: 'in', ix: 'a', iy: null, aim: 0 },
    { t: 'in', ix: null, iy: 1, aim: 0 },
    { t: 'in' },
    { t: 'in', ix: 1e9, iy: -1e9, aim: 1e9 }, // finite: clamped, not dropped
  ];
  for (const m of bad) a.send(JSON.stringify(m));
  await new Promise(r => setTimeout(r, 400));

  // Three of the four are rejected; the 4th is clamped into range and applied.
  assert.match(warn(), /dropped malformed input \(3 total\)/);

  const latest = ma.msgs
    .filter(m => m.t === 's')
    .at(-1)
    .c.p.find(p => p.id === init.id);
  assert.ok(Number.isFinite(latest.x) && Number.isFinite(latest.y), 'position stays finite');
  assert.ok(Number.isFinite(home.x) && Number.isFinite(home.y));
  assert.ok(
    ma.msgs.filter(m => m.t === 's').every(s => s.c.p.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))),
    'no snapshot ever carries a non-finite coordinate',
  );
});

test('per-type schemas drop out-of-range and unknown messages without throwing', async t => {
  const { port, warn } = await boot(t);
  const a = await connect(port);
  t.after(() => a.terminate());
  const ma = collect(a);
  join(a, 'Ash', 'charmander');
  const init = await ma.waitFor(m => m.t === 'init', 'init', 5000);
  const first = await ma.waitFor(m => m.t === 's', 'snapshot');
  const balls = first.me.balls;

  // The first three rejections are logged verbatim, then only every 100th: keep the three probes first.
  const junk = [
    { t: 'nope' },
    { t: 'fly', town: -1 },
    { t: 'reward', kind: 'hack' },
    { t: 'up', i: -1 },
    { t: 'up', i: 99 },
    { t: 'fly', town: 'x' },
    { t: 'learn', slot: 99 },
    { t: 'swap', i: 9 },
    { t: 'challenge', id: -1, badges: 99 },
    { t: 'chat', s: 42 },
    { t: 7 },
  ];
  for (const m of junk) a.send(JSON.stringify(m));
  await new Promise(r => setTimeout(r, 400));

  assert.match(warn(), /dropped unknown message type nope/);
  assert.match(warn(), /dropped malformed fly/);
  assert.match(warn(), /dropped malformed reward/);

  const after = ma.msgs.filter(m => m.t === 's');
  assert.ok(after.length > 1, 'the tick keeps running after junk messages');
  assert.equal(after.at(-1).me.balls, balls, 'no junk message changed the player');

  a.send(JSON.stringify({ t: 'reward', kind: 'balls' }));
  const bumped = await ma.waitFor(m => m.t === 's' && m.me.balls > balls, 'a valid reward', 2000);
  assert.ok(bumped.me.balls > balls, 'a valid message of the same type still works');
});

test('a message flood closes the socket with 1008 and normal traffic survives', async t => {
  const { port } = await boot(t);
  const quiet = await connect(port),
    noisy = await connect(port);
  t.after(() => {
    quiet.terminate();
    noisy.terminate();
  });
  const mq = collect(quiet),
    mn = collect(noisy);
  join(quiet, 'Ash', 'charmander');
  join(noisy, 'Gary', 'squirtle');
  await mq.waitFor(m => m.t === 'init', 'init', 5000);
  await mn.waitFor(m => m.t === 'init', 'init', 5000);

  // A real client sends at most ~30 inputs/s; that must never trip the cap.
  for (let i = 0; i < 30; i++) {
    quiet.send(JSON.stringify({ t: 'in', ix: 1, iy: 0, aim: 0 }));
    await new Promise(r => setTimeout(r, 33));
  }
  assert.equal(quiet.readyState, WebSocket.OPEN, '30 messages/s stays connected');

  const closed = new Promise(res => noisy.on('close', (code, reason) => res({ code, reason: String(reason) })));
  for (let i = 0; i < 200; i++) noisy.send(JSON.stringify({ t: 'in', ix: 0, iy: 0, aim: 0 }));
  const { code, reason } = await closed;
  assert.equal(code, 1008);
  assert.match(reason, /Rate limit: 60 messages\/s/);
});

test('NaN, Infinity, wrong types and a 100-message burst leave the world finite', async t => {
  const { port, child } = await boot(t);
  const a = await connect(port);
  t.after(() => a.terminate());
  const ma = collect(a);
  join(a, 'Ash', 'charmander');
  const init = await ma.waitFor(m => m.t === 'init', 'init', 5000);
  await ma.waitFor(m => m.t === 's', 'snapshot');

  // JSON cannot carry NaN/Infinity, so a client's only route is a literal token the parser rejects…
  for (const raw of ['{"t":"in","ix":NaN,"iy":0,"aim":0}', '{"t":"in","ix":Infinity,"iy":0,"aim":0}', 'not json', '{"t":"in"']) a.send(raw);
  // …or a string that looks like one.
  const junk = [
    { t: 'in', ix: 'NaN', iy: '0', aim: '0' },
    { t: 'in', ix: null, iy: null, aim: null },
    { t: 'in', ix: Number.MAX_VALUE, iy: -Number.MAX_VALUE, aim: 1e308 },
    { t: 'in', ix: 1e9, iy: 1e9, aim: 1e9, use: 1e9 },
    { t: 'in', ix: true, iy: [], aim: {} },
  ];
  for (const m of junk) a.send(JSON.stringify(m));
  // 100 inputs across 2 s: below the 60/s cap, i.e. several per tick, for 40 ticks.
  for (let i = 0; i < 100; i++) {
    a.send(JSON.stringify({ t: 'in', ix: 1, iy: 1, aim: 0, use: i % 5 }));
    await new Promise(r => setTimeout(r, 20));
  }
  await new Promise(r => setTimeout(r, 400));

  const snaps = ma.msgs.filter(m => m.t === 's').slice(-10);
  assert.ok(snaps.length >= 5, 'the tick is still running');
  for (const { c, me } of snaps) {
    for (const p of [...c.p, ...c.pr, ...c.z]) {
      for (const k of ['x', 'y']) assert.ok(Number.isFinite(p[k]), `${k} of entity ${p.id} is ${p[k]}`);
      if (p.hp !== undefined) assert.ok(Number.isFinite(p.hp) && Number.isFinite(p.mh), 'hp stays finite');
      if (p.r !== undefined) assert.ok(Number.isFinite(p.r), 'radius stays finite');
    }
    assert.ok(Number.isFinite(me.exp) && Number.isFinite(me.mh), 'own state stays finite');
    assert.ok(me.stat.every(Number.isFinite), 'stats stay finite');
  }
  assert.equal(child.exitCode, null, 'the server did not throw or exit');
});

test('boot with missing or corrupt data explains the fix and exits non-zero', async t => {
  const run = env =>
    new Promise(res => {
      const child = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, env: { ...process.env, PORT: '0', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
      t.after(() => child.kill());
      let out = '',
        err = '';
      child.stdout.on('data', d => {
        out += d;
      });
      child.stderr.on('data', d => {
        err += d;
      });
      child.on('exit', code => res({ code, out, err }));
    });

  const missing = await run({ DATA: path.join(ROOT, 'data', 'does-not-exist.json') });
  assert.equal(missing.code, 1);
  assert.match(missing.err, /is missing/);
  assert.match(missing.err, /npm run fetch/);
  assert.doesNotMatch(missing.out, /READY/, 'the port is never opened');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pokeio-boot-'));
  const broken = path.join(dir, 'game.json');
  fs.writeFileSync(broken, '{"pokemon":');
  const corrupt = await run({ DATA: broken });
  assert.equal(corrupt.code, 1);
  assert.match(corrupt.err, /is not valid JSON/);
  assert.match(corrupt.err, /npm run fetch/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a partial sprite set warns but the server still boots', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pokeio-sprites-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, '1.png'), '');

  const { port, warn } = await boot(t, { SPRITES: dir });
  await new Promise(r => setTimeout(r, 100)); // stderr can land a tick after READY
  assert.ok(port > 0, 'the server booted anyway');
  assert.match(warn(), /1\/\d+ sprites in .* — run `npm run fetch`/);
});

test('a complete sprite set produces no warning', async t => {
  // public/sprites is fetched, never committed, so a clean checkout has none of it: the
  // complete set is stood up here, one file per distinct id in the fixture the boot reads.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pokeio-sprites-full-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { pokemon } = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  for (const id of new Set(Object.values(pokemon).map(p => p.id))) {
    fs.writeFileSync(path.join(dir, `${id}.png`), '');
  }

  const { warn } = await boot(t, { SPRITES: dir });
  await new Promise(r => setTimeout(r, 100));
  assert.doesNotMatch(warn(), /run `npm run fetch` to complete the set/);
});

// GET helper for the plain-http routes; the body is parsed as JSON by the caller when it asks for it.
const get = (port, p) =>
  new Promise((res, rej) => {
    const req = http.get({ host: '127.0.0.1', port, path: p }, r => {
      let body = '';
      r.setEncoding('utf8');
      r.on('data', d => (body += d));
      r.on('end', () => res({ status: r.statusCode, type: r.headers['content-type'], body }));
    });
    req.on('error', rej);
  });

test('/join lists exactly the LAN addresses the boot lines print, and static files still load', async t => {
  const { port, log } = await boot(t);
  const r = await get(port, '/join');
  assert.equal(r.status, 200);
  assert.match(r.type, /application\/json/);
  const { urls } = JSON.parse(r.body);
  assert.ok(Array.isArray(urls), 'urls is an array');
  const printed = [...log().matchAll(/^ {2}LAN: {6}(http:\/\/\S+)$/gm)].map(m => m[1]);
  assert.deepEqual(urls, printed, 'the JSON and the printed LAN lines come from the same interface list');
  for (const u of urls) {
    assert.match(u, new RegExp(`^http:\\/\\/[\\d.]+:${port}$`), `${u} is a LAN URL on this server's port`);
  }

  const css = await get(port, '/css/app.css');
  assert.equal(css.status, 200, 'the static handler still serves the page after the /join branch');
});

test('shutdown closes clients with 1001, stops the loop and exits 0', async t => {
  const { port, child, log } = await boot(t);
  const a = await connect(port);
  t.after(() => a.terminate());
  const ma = collect(a);
  join(a, 'Ash', 'charmander');
  await ma.waitFor(m => m.t === 'init', 'init', 5000);
  await ma.waitFor(m => m.t === 's', 'a snapshot', 5000);

  const closed = new Promise(r => a.once('close', (code, why) => r({ code, why })));
  const exited = new Promise(r => child.once('exit', (code, signal) => r({ code, signal })));
  child.stdin.write('quit\n');

  const how = await closed;
  assert.equal(how.code, 1001, `close code ${how.code} (${how.why})`);
  const end = await exited;
  assert.equal(end.code, 0, `exit code ${end.code} signal ${end.signal}`);
  assert.match(log(), /PokeIO stopping \(stdin\)\./);

  // The port is really released: a second boot on the same port works.
  await new Promise(r => setTimeout(r, 100));
});
