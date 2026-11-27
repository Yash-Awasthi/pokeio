// Bot-vs-bot strategy sweep over the real simulation.
//
// Every pair of named strategies plays `reps` seeded mirror matches (the same
// species on both sides), once with the pair in each orientation. Matches are
// driven only through the public World API a client uses: addPlayer/place and
// setInput. The built-in think() is parked so each side's policy owns movement,
// aim and move choice.
//
// Draws are excluded from n; rates are wins / decided. The 95% interval is the
// Wilson score interval (z = 1.96). Position A is the left slot: the sweep
// refuses to report a verdict when its interval excludes 0.5.
//
// Usage:
//   node tools/dominance.mjs [--reps 100] [--seed 20261126] [--level 20]
//                            [--data data/game.json]
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { KIND, World, typeMul } from '../shared/sim.js';

const TICK = 1 / 30;
// Below the 75 s legendary spawn, so a roaming boss cannot decide a match.
const MAX_TICKS = 1800;
const Z = 1.96;
const MIN_DECIDED = 200;

const DEFAULTS = {
  reps: 100,
  seed: 20261126,
  level: 20,
  data: 'data/game.json',
};

/** Deterministic 32-bit PRNG returning floats in [0, 1). */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Wilson score interval. Draws must already be excluded from `n`. */
function wilson(wins, n, z = Z) {
  if (!n) return { p: 0, lo: 0, hi: 1 };
  const p = wins / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = p + z2 / (2 * n);
  const margin = z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
  return {
    p,
    lo: Math.max(0, (centre - margin) / denom),
    hi: Math.min(1, (centre + margin) / denom),
  };
}

function median(xs) {
  if (!xs.length) return 0;
  const s = xs.slice().sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function num(x, digits = 3) {
  return Number.isFinite(x) ? x.toFixed(digits) : String(x);
}

function parseArgs(argv) {
  const opts = { ...DEFAULTS };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (typeof token !== 'string' || !token.startsWith('--') || token === '--') throw new Error(`unknown argument: ${String(token)}`);
    const eq = token.indexOf('=');
    const name = eq >= 0 ? token.slice(2, eq) : token.slice(2);
    const value = eq >= 0 ? token.slice(eq + 1) : argv[++i];
    if (value === undefined || value === '') throw new Error(`missing value for --${name}`);
    if (!Object.hasOwn(DEFAULTS, name)) throw new Error(`unknown flag: --${name}`);
    if (name === 'data') {
      opts.data = value;
      continue;
    }
    if (!/^\d+$/.test(value)) throw new Error(`--${name} must be a non-negative integer (got ${JSON.stringify(value)})`);
    const n = Number(value);
    if (!Number.isSafeInteger(n)) throw new Error(`--${name} is out of range (got ${JSON.stringify(value)})`);
    if (n <= 0) throw new Error(`--${name} must be positive (got ${n})`);
    opts[name] = n;
  }
  return opts;
}

const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

/** Range at which a move can connect, mirroring the bot's fight() check. */
function kindRange(p, f, m) {
  const k = m.k;
  if (k === 'melee') return p.r + 85 + f.r;
  if (k === 'aoe' || k === 'quake') return 130 + p.r * 1.5 + f.r;
  return KIND[k]?.range ?? 0;
}

function aimAt(p, f, lead = 0) {
  const t = lead ? Math.min(0.35, dist(p, f) / 520) : 0;
  const x = f.x + (f.vx || 0) * t;
  const y = f.y + (f.vy || 0) * t;
  return { aim: Math.atan2(y - p.y, x - p.x), ad: Math.hypot(x - p.x, y - p.y) };
}

function moveScore(w, p, f, m) {
  return (m.p || 50) * typeMul(w.d.types, m.t, f.types) * (p.types.includes(m.t) ? 1.5 : 1);
}

/** Best ready damaging move that can reach the foe, shaped by the play style. */
function chooseAttack(w, p, f, d, style) {
  let best = -1;
  let bestScore = -1;
  p.moves.forEach((name, i) => {
    const m = w.d.moves[name];
    if (!m || m.c === 'status' || !(m.p > 0) || p.cd[i] > 0) return;
    if (d > kindRange(p, f, m)) return;
    let s = moveScore(w, p, f, m);
    if (style === 'melee') s *= m.k === 'melee' ? 1.8 : m.k === 'aoe' || m.k === 'quake' ? 1.2 : 0.8;
    else if (style === 'ranged') s *= m.k === 'melee' ? 0.5 : m.k === 'aoe' || m.k === 'quake' ? 0.7 : 1.25;
    if (s > bestScore) {
      bestScore = s;
      best = i;
    }
  });
  return best;
}

/** One step toward a point, with a cheap slope around solids and lava. */
function steer(w, p, tx, ty) {
  let dx = tx - p.x;
  let dy = ty - p.y;
  const L = Math.hypot(dx, dy) || 1;
  dx /= L;
  dy /= L;
  const open = (ux, uy) => !w.solid(p, p.x + ux * 44, p.y + uy * 44);
  if (open(dx, dy)) return { ix: dx, iy: dy };
  const a0 = Math.atan2(dy, dx);
  for (const off of [0.6, -0.6, 1.2, -1.2, 1.8, -1.8, 2.6, -2.6]) {
    const a = a0 + off;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    if (open(ux, uy)) return { ix: ux, iy: uy };
  }
  return { ix: 0, iy: 0 };
}

function nearestOrb(w, p) {
  let best = null;
  let bestScore = Infinity;
  const hurt = p.hp < p.mh * 0.6;
  for (const o of w.orbsNear(p.x, p.y, 1200)) {
    let s = (o.x - p.x) ** 2 + (o.y - p.y) ** 2;
    if (o.k !== 'e') s *= 0.5;
    if (o.k === 'rare-candy') s *= 0.3;
    if (hurt && (o.k === 'oran-berry' || o.k === 'sitrus-berry')) s *= 0.2;
    if (s < bestScore) {
      bestScore = s;
      best = o;
    }
  }
  return best;
}

// Melee: close to contact, then fire the strongest short-range move.
function meleeInput(w, p, f) {
  const d = dist(p, f);
  const a = aimAt(p, f);
  const dir = steer(w, p, f.x, f.y);
  return { ...dir, ...a, use: chooseAttack(w, p, f, d, 'melee'), dodge: false };
}

// Ranged: hold 240-420 px, strafe at mid range, fire the strongest long shot.
function rangedInput(w, p, f, tick) {
  const d = dist(p, f);
  const a = aimAt(p, f, 1);
  let dir;
  if (d < 220) dir = steer(w, p, p.x * 2 - f.x, p.y * 2 - f.y);
  else if (d > 420) dir = steer(w, p, f.x, f.y);
  else {
    const side = Math.floor(tick / 75) % 2 ? 1 : -1;
    const ux = f.x - p.x;
    const uy = f.y - p.y;
    const L = Math.hypot(ux, uy) || 1;
    dir = steer(w, p, p.x - (uy / L) * 300 * side, p.y + (ux / L) * 300 * side);
  }
  return { ...dir, ...a, use: chooseAttack(w, p, f, d, 'ranged'), dodge: false };
}

// Farm: race levels on orbs; retreat and shoot only when the foe is on top.
function farmInput(w, p, f, tick) {
  const d = dist(p, f);
  const a = aimAt(p, f, 1);
  const use = chooseAttack(w, p, f, d, 'ranged');
  if (d < 260 || p.hp < p.mh * 0.4) {
    const dir = steer(w, p, p.x * 2 - f.x, p.y * 2 - f.y);
    return { ...dir, ...a, use, dodge: false };
  }
  const orb = nearestOrb(w, p);
  if (orb) {
    const dir = steer(w, p, orb.x, orb.y);
    return { ...dir, ...a, use, dodge: false };
  }
  const dir = steer(w, p, p.hx + Math.cos(tick / 120) * 500, p.hy + Math.sin(tick / 120) * 500);
  return { ...dir, ...a, use, dodge: false };
}

const POLICIES = [
  { key: 'melee-chase', blurb: 'close to contact and use the best short-range move', input: meleeInput },
  { key: 'ranged-kite', blurb: 'hold 240-420 px, strafe, use the best long-range move', input: rangedInput },
  { key: 'orb-farm', blurb: 'race levels on orbs, fight only when the foe is close', input: farmInput },
];

function clearSpot(w, p, x, y, r0, r1) {
  for (let r = r0; r <= r1; r += 32) {
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const sx = x + Math.cos(a) * r;
      const sy = y + Math.sin(a) * r;
      if (!w.solid(p, sx, sy)) return [sx, sy];
    }
  }
  return [x, y];
}

// Two clear spawn points about 300 px apart in region 0, so both sides start even.
function arena(w, left, right) {
  const [ax, ay] = clearSpot(w, left, 1200, 1200, 0, 1600);
  let bx = ax;
  let by = ay;
  for (let r = 260; r <= 520; r += 32) {
    let found = false;
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const sx = ax + Math.cos(a) * r;
      const sy = ay + Math.sin(a) * r;
      if (!w.solid(right, sx, sy)) {
        bx = sx;
        by = sy;
        found = true;
        break;
      }
    }
    if (found) break;
  }
  return [
    [ax, ay],
    [bx, by],
  ];
}

function playMatch(data, seed, leftPolicy, rightPolicy, species, level) {
  const w = new World(data, { seed, wilds: 0 });
  w.players.clear();
  const left = w.addPlayer('a', species, { bot: true, lvl: level });
  const right = w.addPlayer('b', species, { bot: true, lvl: level });
  const [[ax, ay], [bx, by]] = arena(w, left, right);
  w.place(left, species, species, level, ax, ay);
  w.place(right, species, species, level, bx, by);
  // Park the built-in brain; the policy owns every input through setInput.
  left.think = 1e9;
  right.think = 1e9;

  let ticks = 0;
  while (ticks < MAX_TICKS && !left.dead && !right.dead) {
    w.setInput(left, leftPolicy.input(w, left, right, ticks));
    w.setInput(right, rightPolicy.input(w, right, left, ticks));
    w.tick(TICK);
    ticks++;
  }

  let outcome;
  if (left.dead && right.dead) outcome = 'draw';
  else if (left.dead) outcome = 'right';
  else if (right.dead) outcome = 'left';
  else outcome = 'draw';
  return { outcome, ticks, capped: ticks >= MAX_TICKS && !left.dead && !right.dead, leftLvl: left.lvl, rightLvl: right.lvl };
}

function fmtCi(row) {
  return `[${num(row.lo)}, ${num(row.hi)}]`;
}

function printTable(title, head, rows) {
  const body = rows.map(r => r.map(String));
  const widths = head.map((h, i) => Math.max(h.length, ...body.map(row => row[i].length)));
  const line = cols => cols.map((c, i) => (i === 0 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join('  ');
  console.log(title);
  console.log(line(head));
  console.log(widths.map(n => '-'.repeat(n)).join('  '));
  for (const row of body) console.log(line(row));
  console.log('');
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const started = performance.now();
  let data;
  try {
    data = JSON.parse(fs.readFileSync(path.resolve(opts.data), 'utf8'));
  } catch (err) {
    throw new Error(`cannot read data file: ${opts.data} (${err.code || err.message})`);
  }

  const starters = new World(data, { seed: 1, wilds: 0 }).starters;
  if (!Array.isArray(starters) || !starters.length) throw new Error('no starters found in data');

  const rows = new Map(POLICIES.map(p => [p.key, { key: p.key, wins: 0, losses: 0, draws: 0, n: 0, ticks: [], lvls: [] }]));
  const pairs = [];
  for (let a = 0; a < POLICIES.length; a++) {
    for (let b = a + 1; b < POLICIES.length; b++) pairs.push({ a: POLICIES[a], b: POLICIES[b], aw: 0, bw: 0, leftWins: 0, decided: 0, draws: 0, games: 0 });
  }

  const perStrategy = opts.reps * (POLICIES.length - 1) * 2;
  if (perStrategy < MIN_DECIDED) throw new Error(`--reps ${opts.reps} gives at most ${perStrategy} games per strategy, below the ${MIN_DECIDED} decided minimum`);

  for (let pi = 0; pi < pairs.length; pi++) {
    const pair = pairs[pi];
    for (let rep = 0; rep < opts.reps; rep++) {
      const seed = (opts.seed ^ Math.imul(pi * opts.reps + rep + 1, 0x9e3779b1)) >>> 0;
      const pick = Math.floor(mulberry32(seed ^ 0x5f356495)() * starters.length);
      const species = starters[pick];
      for (let orientation = 0; orientation < 2; orientation++) {
        const leftPolicy = orientation === 0 ? pair.a : pair.b;
        const rightPolicy = orientation === 0 ? pair.b : pair.a;
        const result = playMatch(data, seed, leftPolicy, rightPolicy, species, opts.level);
        pair.games++;
        if (result.outcome === 'draw') pair.draws++;
        else pair.decided++;
        if (result.outcome === 'left') pair.leftWins++;
        const winner = result.outcome === 'left' ? leftPolicy : result.outcome === 'right' ? rightPolicy : null;
        if (winner) {
          if (winner.key === pair.a.key) pair.aw++;
          else pair.bw++;
        }
        for (const [policy, won, lost, lvl] of [
          [leftPolicy, result.outcome === 'left', result.outcome === 'right', result.leftLvl],
          [rightPolicy, result.outcome === 'right', result.outcome === 'left', result.rightLvl],
        ]) {
          const row = rows.get(policy.key);
          row.ticks.push(result.ticks);
          row.lvls.push(lvl);
          if (won) {
            row.wins++;
            row.n++;
          } else if (lost) {
            row.losses++;
            row.n++;
          } else row.draws++;
        }
      }
    }
  }

  const table = [...rows.values()]
    .map(r => {
      const ci = wilson(r.wins, r.n);
      return { ...r, rate: ci.p, lo: ci.lo, hi: ci.hi, medianTicks: median(r.ticks), medianLvl: median(r.lvls) };
    })
    .sort((x, y) => y.rate - x.rate || y.n - x.n);

  let leftWins = 0;
  let decided = 0;
  let draws = 0;
  for (const pair of pairs) {
    leftWins += pair.leftWins;
    decided += pair.decided;
    draws += pair.draws;
  }
  const pos = wilson(leftWins, decided);

  console.log('STRATEGY SWEEP');
  console.log(`  seed:    ${opts.seed}`);
  console.log(`  level:   ${opts.level}`);
  console.log(`  reps:    ${opts.reps} per pair per side`);
  console.log(`  species: ${starters.length} starters, mirrored within a match`);
  console.log(`  data:    ${opts.data}`);
  console.log(`  games:   ${pairs.reduce((n, p) => n + p.games, 0)} (draws ${draws})`);
  console.log(`  position A (left slot): ${leftWins}/${decided} wins, rate ${num(pos.p)}, 95% CI ${fmtCi(pos)}`);
  console.log('');
  printTable(
    'STRATEGIES (draws excluded from n)',
    ['strategy', 'wins', 'n', 'win rate', '95% CI', 'median ticks', 'median lvl'],
    table.map(r => [r.key, r.wins, r.n, num(r.rate), fmtCi(r), r.medianTicks, num(r.medianLvl, 1)]),
  );
  printTable(
    'PAIR OUTCOMES',
    ['pair', 'a wins', 'b wins', 'draws', 'A slot wins/n', 'A rate', '95% CI'],
    pairs.map(p => {
      const ci = wilson(p.leftWins, p.decided);
      return [`${p.a.key} vs ${p.b.key}`, p.aw, p.bw, p.draws, `${p.leftWins}/${p.decided}`, num(ci.p), fmtCi(ci)];
    }),
  );

  const tested = table.filter(r => r.n >= MIN_DECIDED);
  const dominant = tested.filter(r => r.lo > 0.5);
  const dominated = tested.filter(r => r.hi < 0.5);
  console.log(`DOMINANCE (min n ${MIN_DECIDED}): ${dominant.length} dominant, ${dominated.length} dominated`);
  for (const r of dominant) console.log(`  dominant: ${r.key} ${r.wins}/${r.n} = ${num(r.rate)}, 95% CI ${fmtCi(r)}`);
  for (const r of dominated) console.log(`  dominated: ${r.key} ${r.wins}/${r.n} = ${num(r.rate)}, 95% CI ${fmtCi(r)}`);

  const biased = pos.lo > 0.5 || pos.hi < 0.5;
  console.log(
    biased
      ? `POSITION BIAS: left slot rate ${num(pos.p)} ${fmtCi(pos)} excludes 0.5; no verdict`
      : `VERDICT: ${dominant.length ? `dominant strategy ${dominant.map(r => r.key).join(', ')}` : 'no dominant strategy'}`,
  );
  console.log(`wall: ${Math.round(performance.now() - started)} ms`);
  process.exitCode = biased ? 2 : 0;
}

try {
  main();
} catch (err) {
  console.error(err && err.message ? err.message : String(err));
  process.exitCode = 1;
}
