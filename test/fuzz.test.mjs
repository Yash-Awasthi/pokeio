// Fuzzes the socket message handler with random JSON and checks the server never throws.
// Duration is 2 s by default; CI (and anyone chasing a bug) sets FUZZ_MS=10000. FUZZ_SEED reproduces a run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(ROOT, 'test/fixtures/game.fixture.json');
const DURATION = +(process.env.FUZZ_MS ?? 2000);
const SEED = +(process.env.FUZZ_SEED ?? 1);

function boot(t) {
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT,
    env: { ...process.env, PORT: '0', DATA: FIXTURE, BOTS: '2' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => child.kill());
  let out = '',
    err = '';
  child.stderr.on('data', d => {
    err += d;
  });
  return new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error(`server did not report READY in 10s: ${out}${err}`)), 10000);
    child.stdout.on('data', d => {
      out += d;
      const m = /READY (\d+)/.exec(out);
      if (m) {
        clearTimeout(timer);
        res({ port: +m[1], child, warn: () => err });
      }
    });
    child.on('exit', c => {
      clearTimeout(timer);
      rej(new Error(`server exited ${c}: ${out}${err}`));
    });
  });
}

// xorshift32: the fuzz corpus must be reproducible from FUZZ_SEED alone.
function prng(seed) {
  let x = seed | 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 4294967296;
  };
}

const TYPES = ['join', 'in', 'learn', 'up', 'swap', 'fly', 'reward', 'challenge', 'respawn', 'chat', 'nope', '', '__proto__'];

function payload(rnd) {
  const pick = a => a[(rnd() * a.length) | 0];
  const value = depth => {
    const r = rnd();
    if (depth > 1 || r < 0.35) return pick([0, -1, 1, 1e9, -1e9, 1e-9, null, true, false, '', 'x'.repeat((rnd() * 200) | 0)]);
    if (r < 0.55) return pick(TYPES);
    if (r < 0.7) return Math.round(rnd() * 2e9 - 1e9) / 1000;
    if (r < 0.85) return { nested: value(depth + 1) };
    return [value(depth + 1), value(depth + 1)];
  };
  const m = {};
  const keys = ['t', 'ix', 'iy', 'aim', 'use', 'slot', 'i', 'town', 'kind', 'id', 'badges', 'sp', 'name', 'opts', 's', 'x', 'constructor'];
  for (let i = 0, n = 1 + ((rnd() * 5) | 0); i < n; i++) m[keys[(rnd() * keys.length) | 0]] = value(0);
  if (rnd() < 0.8) m.t = pick(TYPES);
  return JSON.stringify(m);
}

test(`random messages for ${DURATION} ms never take the server down`, async t => {
  const { port, child } = await boot(t);
  const rnd = prng(SEED);
  const ws = await new Promise((res, rej) => {
    const s = new WebSocket(`ws://127.0.0.1:${port}`);
    s.once('open', () => res(s));
    s.once('error', rej);
  });
  t.after(() => ws.terminate());
  ws.on('error', () => {});
  ws.send(JSON.stringify({ t: 'join', name: 'Fuzz', sp: 'charmander' }));

  let sent = 0;
  const end = Date.now() + DURATION;
  while (Date.now() < end) {
    if (ws.readyState !== WebSocket.OPEN) break; // a flood may be cut off by the rate cap: that is allowed
    ws.send(payload(rnd));
    sent++;
    await new Promise(r => setTimeout(r, 22)); // ~45/s, under the 60/s cap
  }
  assert.ok(sent > DURATION / 60, `sent ${sent} messages`);

  // The handler must still be alive: a fresh client gets its init and a snapshot.
  const fresh = await new Promise((res, rej) => {
    const s = new WebSocket(`ws://127.0.0.1:${port}`);
    s.once('open', () => res(s));
    s.once('error', rej);
  });
  t.after(() => fresh.terminate());
  const got = await new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error('the server stopped answering after the fuzz')), 3000);
    fresh.on('message', raw => {
      const m = JSON.parse(raw);
      if (m.t === 'init') {
        clearTimeout(timer);
        res('init');
      }
    });
    fresh.send(JSON.stringify({ t: 'join', name: 'After', sp: 'squirtle' }));
  });
  assert.equal(got, 'init');
  assert.equal(child.exitCode, null, 'no uncaught exception killed the server');
});
