// Measures the CPU cost of one room tick with a full house, so a change to serialisation is a number, not a hunch.
// Usage: node tools/bench-tick.mjs [clients] [ticks]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { World } from '../shared/sim.js';
import { createRoom } from '../server/room.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataPath = path.join(ROOT, 'data/game.json');
const fixture = path.join(ROOT, 'test/fixtures/game.fixture.json');
const data = JSON.parse(fs.readFileSync(fs.existsSync(dataPath) ? dataPath : fixture, 'utf8'));

const CLIENTS = +(process.argv[2] ?? 30),
  TICKS = +(process.argv[3] ?? 600),
  DT = 1 / 30;

const world = new World(data, { seed: 5 });
const room = createRoom({ world, bots: 0, now: () => 0, log: { log() {}, warn() {} } });
let bytes = 0;
for (let i = 0; i < CLIENTS; i++) {
  const ws = {
    readyState: 1,
    on() {},
    last: '',
    send(s) {
      bytes += s.length;
      this.last = s;
    },
    close() {},
  };
  room.attach(ws);
  room.handle(ws, JSON.stringify({ t: 'join', name: `bot${i}`, sp: i % 2 ? 'charmander' : 'squirtle' }));
  room.handle(ws, JSON.stringify({ t: 'in', ix: 1, iy: 0.3, aim: i / 10, use: 0 }));
}

// Warm up so the JIT is not part of the number.
for (let i = 0; i < 120; i++) room.tick(DT);
bytes = 0;
const started = process.hrtime.bigint();
for (let i = 0; i < TICKS; i++) {
  for (const ws of room.clients.keys()) room.handle(ws, JSON.stringify({ t: 'in', ix: Math.sin(i / 8), iy: Math.cos(i / 9), aim: i / 10, use: i % 4 }));
  room.tick(DT);
}
const ms = Number(process.hrtime.bigint() - started) / 1e6;
const perTick = ms / TICKS;
console.log(`clients ${CLIENTS}  ticks ${TICKS}  total ${ms.toFixed(0)} ms`);
console.log(`CPU per tick ${perTick.toFixed(3)} ms (${((perTick / 16.67) * 100).toFixed(1)}% of a 60 fps frame, budget ${(1000 / 30).toFixed(1)} ms at 30 Hz)`);
console.log(`wire per tick ${(bytes / TICKS / 1024).toFixed(1)} KiB (${(bytes / TICKS / CLIENTS / 1024).toFixed(2)} KiB/client)`);
console.log(`players ${world.players.size} orbs ${world.orbs.size}`);

// What perMessageDeflate costs and saves: compress the very payloads the room just sent, at the level the server uses.
const probes = [...room.clients.keys()].map(ws => Buffer.from(ws.last));
let packed = 0;
const c0 = process.hrtime.bigint();
for (let i = 0; i < 100; i++) for (const buf of probes) packed += zlib.deflateRawSync(buf, { level: 1 }).length;
const cms = Number(process.hrtime.bigint() - c0) / 1e6 / 100;
const raw = probes.reduce((n, b) => n + b.length, 0);
console.log(`deflate level 1: ${(raw / 1024).toFixed(1)} KiB → ${(packed / 100 / 1024).toFixed(1)} KiB per tick, ${cms.toFixed(2)} ms of extra CPU`);
