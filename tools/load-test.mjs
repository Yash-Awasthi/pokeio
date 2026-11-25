// Synthetic load test for the real room: websocket clients over loopback, the same 20 Hz (50 ms) interval
// server.mjs runs, and a summary of tick duration, wire bandwidth and memory.
//
// Usage:
//   node tools/load-test.mjs                     # 30 clients for 10 minutes, then a 15/30/60 sweep
//   node tools/load-test.mjs --minutes 1 --no-sweep
//   node tools/load-test.mjs --sweep-only --ticks 400
//
// Every client speaks the browser protocol: it joins on open, gets `init`, then sends `in` at 20 Hz.
// Tick duration is measured around room.tick, like server.mjs. Wire bytes are the client socket's
// bytesRead, so framing and perMessageDeflate are included. The sweep raises the room cap on purpose,
// to find where the tick budget breaks; the shipped server refuses the 31st player instead.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import WebSocket, { WebSocketServer } from 'ws';
import { World } from '../shared/sim.js';
import { createRoom, VIEW } from '../server/room.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataPath = path.join(ROOT, 'data/game.json');
const fixture = path.join(ROOT, 'test/fixtures/game.fixture.json');
const real = fs.existsSync(dataPath);
const data = JSON.parse(fs.readFileSync(real ? dataPath : fixture, 'utf8'));

const TICK_MS = 50,
  DT = TICK_MS / 1000,
  SEED = 20260826,
  SWEEP = [15, 30, 60];
const quiet = { log() {}, warn() {}, error() {} };

const opts = { clients: 30, minutes: 10, ticks: 400, sweep: true, sweepOnly: false };
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  const v = () => process.argv[++i];
  if (a === '--clients') opts.clients = +v();
  else if (a === '--minutes') opts.minutes = +v();
  else if (a === '--ticks') opts.ticks = +v();
  else if (a === '--no-sweep') opts.sweep = false;
  else if (a === '--sweep-only') opts.sweepOnly = true;
  else throw new Error(`unknown argument: ${a}`);
}
if (!(opts.clients > 0)) throw new Error(`--clients must be positive (got ${opts.clients})`);
if (!(opts.minutes > 0)) throw new Error(`--minutes must be positive (got ${opts.minutes})`);

function pct(list, p) {
  if (!list.length) return 0;
  const s = list.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
}
const ms = n => n.toFixed(2);
const mib = b => b / 1048576;

// One world, one room, real sockets, one timer at the shipped cadence.
async function runRoom({ clients, ticks, warmup = 100 }) {
  const world = new World(data, { seed: SEED });
  const room = createRoom({ world, max: clients, bots: 0, log: quiet });
  const server = http.createServer((req, res) => {
    res.writeHead(404);
    res.end();
  });
  const wss = new WebSocketServer({ server, maxPayload: 4096, perMessageDeflate: { threshold: 0, zlibDeflateOptions: { level: 1, memLevel: 5, chunkSize: 8192 } } });
  wss.on('connection', ws => room.attach(ws));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  const startedAt = performance.now();
  const sockets = [];
  const timers = [];
  let snapshots = 0;
  let joined = 0;
  await new Promise((resolve, reject) => {
    for (let i = 0; i < clients; i++) {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`);
      sockets.push(ws);
      let seated = false;
      ws.on('error', reject);
      // The room answers a join with init; it never speaks first.
      ws.on('open', () => {
        ws.send(JSON.stringify({ t: 'join', name: `load${i}`, sp: world.starters[i % world.starters.length] }));
        let step = 0;
        timers.push(
          setInterval(() => {
            step++;
            ws.send(JSON.stringify({ t: 'in', ix: Math.sin(step / 7 + i), iy: Math.cos(step / 9 + i), aim: i + step / 20, use: step % 37 ? -1 : i % 4, throw: step % 53 === 0 }));
          }, TICK_MS),
        );
      });
      ws.on('message', raw => {
        if (!seated) {
          const m = JSON.parse(raw.toString());
          if (m.t !== 'init') return;
          seated = true;
          if (++joined === clients) resolve();
          return;
        }
        snapshots++;
      });
    }
  });
  // Let joins and the first snapshots settle; they are not steady state.
  await new Promise(r => setTimeout(r, 500));

  const durations = [];
  const heaps = [];
  let measured = 0;
  await new Promise(resolve => {
    const timer = setInterval(() => {
      const t0 = process.hrtime.bigint();
      room.tick(DT);
      const took = Number(process.hrtime.bigint() - t0) / 1e6;
      measured++;
      if (measured > warmup) durations.push(took);
      if (measured % 200 === 0) heaps.push(process.memoryUsage().heapUsed);
      if (measured >= warmup + ticks) {
        clearInterval(timer);
        resolve();
      }
    }, TICK_MS);
  });

  for (const t of timers) clearInterval(t);
  const wire = sockets.map(ws => (ws._socket && ws._socket.bytesRead) || 0);
  const rss = process.memoryUsage().rss;
  // Wall time since the first client connected; the wire totals are cumulative from that moment.
  const seconds = (performance.now() - startedAt) / 1000;
  for (const ws of sockets) ws.close(1000, 'done');
  await new Promise(r => setTimeout(r, 200));
  for (const ws of sockets) ws.terminate();
  await new Promise(r => wss.close(r));
  await new Promise(r => server.close(r));

  const totalWire = wire.reduce((a, b) => a + b, 0);
  return {
    clients,
    ticks: durations.length,
    seconds,
    p50: pct(durations, 50),
    p99: pct(durations, 99),
    p999: pct(durations, 99.9),
    max: durations.length ? Math.max(...durations) : 0,
    over: durations.filter(d => d > TICK_MS).length,
    heapFirst: heaps.length ? heaps[0] : 0,
    heapLast: heaps.length ? heaps[heaps.length - 1] : 0,
    heapPeak: heaps.length ? Math.max(...heaps) : 0,
    rss,
    players: world.players.size,
    orbs: world.orbs.size,
    kibs: wire.map(b => b / 1024 / seconds),
    totalMiB: mib(totalWire),
    snapshotsPerSec: snapshots / seconds,
  };
}

function report(label, r) {
  const mean = r.kibs.reduce((a, b) => a + b, 0) / (r.kibs.length || 1);
  const worst = r.kibs.length ? Math.max(...r.kibs) : 0;
  console.log(`${label}: ${r.clients} clients, ${r.ticks} ticks over ${r.seconds.toFixed(1)} s`);
  console.log(`  tick ms: p50 ${ms(r.p50)}  p99 ${ms(r.p99)}  p99.9 ${ms(r.p999)}  max ${ms(r.max)}  (budget ${TICK_MS}, over budget ${r.over})`);
  console.log(`  wire: ${mean.toFixed(1)} KiB/s per client (worst ${worst.toFixed(1)}), ${((r.totalMiB / r.seconds) * 1024).toFixed(0)} KiB/s total, ${r.totalMiB.toFixed(1)} MiB`);
  console.log(`  snapshots: ${r.snapshotsPerSec.toFixed(0)}/s total, ${(r.snapshotsPerSec / r.clients).toFixed(1)}/s per client`);
  console.log(
    `  entities: players ${r.players} orbs ${r.orbs}; heap ${mib(r.heapFirst).toFixed(1)} -> ${mib(r.heapLast).toFixed(1)} MB (peak ${mib(r.heapPeak).toFixed(1)}), rss ${mib(r.rss).toFixed(1)} MB`,
  );
}

// `node --test` matches *-test.mjs; never run a ten-minute load test as a unit test.
if (process.env.NODE_TEST_CONTEXT) process.exit(0);

const main = async () => {
  console.log(`LOAD seed ${SEED} view ${VIEW} tick ${TICK_MS} ms data ${path.relative(ROOT, real ? dataPath : fixture)}`);
  if (!opts.sweepOnly) report('MAIN', await runRoom({ clients: opts.clients, ticks: Math.round((opts.minutes * 60000) / TICK_MS) }));
  if (opts.sweep) {
    console.log('SWEEP (tick p99 and per-client wire by client count)');
    for (const n of SWEEP) {
      const r = await runRoom({ clients: n, ticks: opts.ticks });
      console.log(`  ${String(n).padStart(3)} clients  p50 ${ms(r.p50)}  p99 ${ms(r.p99)}  max ${ms(r.max)}  wire ${(r.kibs.reduce((a, b) => a + b, 0) / n).toFixed(1)} KiB/s  players ${r.players}`);
    }
  }
};

main().catch(e => {
  console.error(e && e.stack ? e.stack : String(e));
  process.exit(1);
});
