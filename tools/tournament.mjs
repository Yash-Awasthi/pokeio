// Round-robin tournament harness for the pokeio battle sim.
//
// Usage:
//   node tools/tournament.mjs [--matches 1000] [--seed 20260815] [--level 20]
//                             [--data data/game.json] [--out .cache/tournament.json]
//                             [--md docs/BALANCE.md]
//
// Every pair of scheduled fighters is played twice with the same match seed, once
// with pair[0] on the left and once with pair[1] on the left. Position A is the
// left slot; a clear confidence interval away from 0.5 there aborts the run.
//
// Rates use the Wilson score interval with z = 1.96 (95%). Draws are recorded but
// excluded from rates: n = wins + losses, rate = wins / n. Wilson with n = 0
// returns { p: 0, lo: 0, hi: 1 }. Tables and JSON use ASCII species/move keys as
// entity identifiers so output stays ASCII regardless of display names.
//
// schedule() builds `matches` fighter slots by repeatedly appending a seeded
// Fisher-Yates shuffle of the starter list (never Math.random), then pairs
// consecutive slots. Each pair's seed is
//   (baseSeed ^ Math.imul(pairIndex + 1, 0x9e3779b1)) >>> 0
// so it is deterministic, unsigned 32-bit, and independent of pair order.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { World } from '../shared/sim.js';

const TICK = 1 / 30;
const MAX_TICKS = 3600;
const Z = 1.96;

// A dominant strategy would win nearly every game whatever the opponent. Anything near 0.5 is not
// dominant, and with this many entities a loose bar would flag noise, so the bar is strict on purpose.
export const DOMINANCE = { minN: 50, floor: 0.65 };

const DEFAULTS = {
  matches: 1000,
  seed: 20260815,
  level: 20,
  data: 'data/game.json',
  out: '.cache/tournament.json',
  md: '',
};

/** Deterministic 32-bit PRNG returning floats in [0, 1). */
export function mulberry32(seed) {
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
export function wilson(wins, n, z = Z) {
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

/** Aggregate { key, outcome } entries. n counts decided games only. */
export function tally(entries) {
  const out = new Map();
  for (const entry of entries) {
    const { key, outcome } = entry || {};
    let row = out.get(key);
    if (!row) {
      row = { wins: 0, losses: 0, draws: 0, n: 0 };
      out.set(key, row);
    }
    if (outcome === 'win') {
      row.wins++;
      row.n++;
    } else if (outcome === 'loss') {
      row.losses++;
      row.n++;
    } else if (outcome === 'draw') {
      row.draws++;
    } else {
      throw new Error(`unknown outcome: ${JSON.stringify(outcome)}`);
    }
  }
  return out;
}

/** Seeded Fisher-Yates shuffle of a copy. */
function shuffle(list, rand) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = (rand() * (i + 1)) | 0;
    const tmp = a[i];
    a[i] = a[j];
    a[j] = tmp;
  }
  return a;
}

/** Build exactly `matches / 2` seeded fighter pairs. */
export function schedule(starters, matches, seed) {
  if (!Array.isArray(starters) || starters.length === 0) {
    throw new Error('starters must be a non-empty array');
  }
  if (!Number.isInteger(matches) || matches <= 0) {
    throw new Error(`matches must be a positive integer (got ${matches})`);
  }
  if (matches % 2 !== 0) {
    throw new Error(`matches must be even to form pairs (got ${matches})`);
  }
  const rand = mulberry32(seed);
  const slots = [];
  while (slots.length < matches) {
    slots.push(...shuffle(starters, rand));
  }
  slots.length = matches;
  const pairs = [];
  for (let i = 0; i < matches; i += 2) pairs.push([slots[i], slots[i + 1]]);
  return pairs;
}

/** Deterministic unsigned 32-bit seed for a pair index. */
export function matchSeed(baseSeed, pairIndex) {
  return (baseSeed ^ Math.imul(pairIndex + 1, 0x9e3779b1)) >>> 0;
}

/** SHA-256 over the canonical, explicitly ordered summary (no wallMs, no digest). */
export function digestOf(summary) {
  const canonical = {
    seed: summary.seed,
    date: summary.date,
    matches: summary.matches,
    level: summary.level,
    data: summary.data,
    draws: summary.draws,
    decided: summary.decided,
    cappedDraws: summary.cappedDraws,
    avgTicks: summary.avgTicks,
    medianTicks: summary.medianTicks,
    starters: summary.starters,
    positionA: summary.positionA,
    species: summary.species,
    moves: summary.moves,
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

/** Parse CLI arguments; throws on unknown flags, bad values, or odd matches. */
export function parseArgs(argv) {
  const opts = { ...DEFAULTS };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (typeof token !== 'string' || !token.startsWith('--') || token === '--') {
      throw new Error(`unknown argument: ${String(token)}`);
    }
    let name = token.slice(2);
    let value;
    const eq = name.indexOf('=');
    if (eq >= 0) {
      value = name.slice(eq + 1);
      name = name.slice(0, eq);
    }
    if (!Object.hasOwn(DEFAULTS, name)) throw new Error(`unknown flag: --${name}`);
    if (value === undefined) {
      value = argv[++i];
      if (value === undefined || (typeof value === 'string' && value.startsWith('--'))) {
        throw new Error(`missing value for --${name}`);
      }
    }
    if (name === 'data' || name === 'out' || name === 'md') {
      if (!value) throw new Error(`--${name} requires a non-empty value`);
      opts[name] = value;
      continue;
    }
    if (!/^-?\d+$/.test(value)) {
      throw new Error(`--${name} must be an integer (got ${JSON.stringify(value)})`);
    }
    const n = Number(value);
    if (!Number.isSafeInteger(n)) {
      throw new Error(`--${name} is out of range (got ${JSON.stringify(value)})`);
    }
    if (name === 'level' && n <= 0) {
      throw new Error(`--level must be a positive integer (got ${n})`);
    }
    opts[name] = n;
  }
  if (opts.matches <= 0) {
    throw new Error(`--matches must be a positive even integer (got ${opts.matches})`);
  }
  if (opts.matches % 2 !== 0) {
    throw new Error(`--matches must be even (got ${opts.matches})`);
  }
  return opts;
}

function median(xs) {
  if (xs.length === 0) return 0;
  const s = xs.slice().sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// One configurable match. Returns the outcome, ticks used and captured moves.
function playMatch(data, seed, leftSp, rightSp, level) {
  const w = new World(data, { seed, wilds: 0 });
  w.players.clear();
  const left = w.addPlayer('a', leftSp, { bot: true, lvl: level });
  const right = w.addPlayer('b', rightSp, { bot: true, lvl: level });
  w.place(left, leftSp, leftSp, level, 1000, 1000);
  w.place(right, rightSp, rightSp, level, 1260, 1000);
  const leftSpecies = left.sp;
  const rightSpecies = right.sp;
  const leftMoves = left.moves.slice();
  const rightMoves = right.moves.slice();

  let ticks = 0;
  while (ticks < MAX_TICKS && !left.dead && !right.dead) {
    w.tick(TICK);
    ticks++;
  }

  let outcome;
  if (left.dead && right.dead) outcome = 'draw';
  else if (left.dead) outcome = 'right';
  else if (right.dead) outcome = 'left';
  else outcome = 'draw';

  const capped = ticks >= MAX_TICKS && !left.dead && !right.dead;
  return { outcome, ticks, capped, leftSpecies, rightSpecies, leftMoves, rightMoves };
}

/** Rows with enough decided games to judge, the strongest of them, and any that clear the dominance bar. */
export function dominant(rows, { minN = DOMINANCE.minN, floor = DOMINANCE.floor } = {}) {
  const tested = rows.filter(r => r.n >= minN);
  let best = null;
  for (const r of tested) if (!best || r.lo > best.lo) best = r;
  return { minN, floor, tested, flagged: tested.filter(r => r.lo > floor), best };
}

function rowsFrom(counts) {
  return [...counts.entries()]
    .filter(([, v]) => v.n > 0)
    .map(([key, v]) => {
      const ci = wilson(v.wins, v.n);
      return {
        key,
        wins: v.wins,
        n: v.n,
        rate: ci.p,
        lo: ci.lo,
        hi: ci.hi,
        draws: v.draws,
      };
    })
    .sort((a, b) => b.rate - a.rate || b.n - a.n || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

function dateStamp() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function num(x, digits = 3) {
  return Number.isFinite(x) ? x.toFixed(digits) : String(x);
}

function printTable(title, head, rows) {
  const body = rows.map(r => [r.key, String(r.wins), String(r.n), num(r.rate), `[${num(r.lo)}, ${num(r.hi)}]`]);
  const widths = head.map((h, i) => Math.max(h.length, ...body.map(row => row[i].length)));
  const line = cols => cols.map((c, i) => (i === 0 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join('  ');
  console.log(title);
  console.log(line(head));
  console.log(widths.map(w => '-'.repeat(w)).join('  '));
  for (const row of body) console.log(line(row));
  console.log('');
} /** Markdown table body: one row per entity, wins, n, rate and the Wilson interval. */

function mdRows(rows) {
  return rows.map(r => `| ${r.key} | ${r.wins} | ${r.n} | ${num(r.rate)} | [${num(r.lo)}, ${num(r.hi)}] |`);
}

/** The published balance table. Kept next to the run so the doc and the JSON agree. */
export function markdown(summary) {
  const dm = dominant(summary.moves),
    ds = dominant(summary.species),
    fullest = summary.species.reduce((a, r) => (!a || r.n > a.n ? r : a), null),
    share = summary.matches ? summary.decided / summary.matches : 0,
    secPerMatch = summary.wallMs ? Math.round(summary.wallMs / summary.matches / 10) / 100 : 0,
    hours = Math.round((((summary.starters * 100) / (2 * (share || 1))) * secPerMatch) / 360) / 10;
  const out = [
    '# Balance table',
    '',
    `Generated by \`node tools/tournament.mjs --matches ${summary.matches} --seed ${summary.seed} --level ${summary.level} --md docs/BALANCE.md\` on ${summary.date}.`,
    `Source: \`${summary.data}\`. Digest: \`${summary.digest}\`.`,
    '',
    `- ${summary.matches} matches: ${summary.matches / 2} seeded pairs, each played twice with the sides swapped.`,
    `- Decided games: ${summary.decided}; draws: ${summary.draws} (${summary.cappedDraws} hit the ${MAX_TICKS}-tick cap).`,
    `- Position A (left slot) won ${summary.positionA.wins}/${summary.positionA.n}, rate ${num(summary.positionA.rate)}, 95% CI [${num(summary.positionA.lo)}, ${num(summary.positionA.hi)}]; the run refuses to publish if that interval excludes 0.5.`,
    `- Ticks per game: mean ${summary.avgTicks}, median ${summary.medianTicks}. Starters scheduled: ${summary.starters}.`,
    '',
    'Rates ignore draws, so n = wins + losses. The 95% interval is the Wilson score interval, z = 1.96.',
    `With ${summary.starters} starters and ${summary.matches} matches most Pokemon rows have a small n; read the interval, not the point estimate.`,
    '',
    '## Pokemon',
    '',
    '| Pokemon | wins | n | win rate | 95% CI |',
    '| --- | ---: | ---: | ---: | --- |',
    ...mdRows(summary.species),
    '',
    '## Moves',
    '',
    '| Move | wins | n | win rate | 95% CI |',
    '| --- | ---: | ---: | ---: | --- |',
    ...mdRows(summary.moves),
    '',
    '## Dominant strategies',
    '',
    `An entry (a Pokemon or a move) is dominant when its Wilson 95% lower bound clears ${num(dm.floor)} over at least ${dm.minN} decided games. The bar is strict on purpose: ${summary.species.length} Pokemon and ${summary.moves.length} move rows are each tested at 5%, so a looser one would flag noise.`,
    '',
    `- Moves with at least ${dm.minN} decided games: ${dm.tested.length}; flagged as dominant: ${dm.flagged.length ? dm.flagged.map(r => r.key + ' ' + num(r.rate) + ' [' + num(r.lo) + ', ' + num(r.hi) + ']').join(', ') : 'none'}.`,
    dm.best ? `- Strongest tested move: ${dm.best.key}, ${dm.best.wins}/${dm.best.n} = ${num(dm.best.rate)}, 95% CI [${num(dm.best.lo)}, ${num(dm.best.hi)}].` : '- No move reached the minimum n.',
    `- Pokemon with at least ${dm.minN} decided games: ${ds.tested.length}; flagged as dominant: ${ds.flagged.length}.`,
    fullest
      ? `- The fullest Pokemon row is ${fullest.key} with ${fullest.n} decided games, 95% CI [${num(fullest.lo)}, ${num(fullest.hi)}]. At ${summary.starters} starters this schedule cannot separate a strong species from two lucky ones; about 100 decided games each needs roughly ${Math.round((summary.starters * 100) / (2 * share))} matches, or ${hours} h at the measured ${secPerMatch} s/match. No species verdict is claimed.`
      : '- No Pokemon rows.',
    '',
  ];
  return out.join('\n');
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const started = performance.now();

    let raw;
    try {
      raw = fs.readFileSync(path.resolve(opts.data), 'utf8');
    } catch (err) {
      throw new Error(`cannot read data file: ${opts.data} (${err.code || err.message})`);
    }
    let data;
    try {
      data = JSON.parse(raw);
    } catch (err) {
      throw new Error(`cannot parse data file: ${opts.data} (${err.message})`);
    }

    const starters = new World(data, { seed: 1, wilds: 0 }).starters;
    if (!Array.isArray(starters) || starters.length === 0) {
      throw new Error('no starters found in data');
    }

    const pairs = schedule(starters, opts.matches, opts.seed);
    const speciesEntries = [];
    const moveEntries = [];
    const tickList = [];
    let ticksSum = 0;
    let draws = 0;
    let decided = 0;
    let cappedDraws = 0;
    let positionAWins = 0;

    for (let p = 0; p < pairs.length; p++) {
      const seed = matchSeed(opts.seed, p);
      const [first, second] = pairs[p];
      for (let orientation = 0; orientation < 2; orientation++) {
        const leftSp = orientation === 0 ? first : second;
        const rightSp = orientation === 0 ? second : first;
        const result = playMatch(data, seed, leftSp, rightSp, opts.level);
        const { outcome } = result;

        const { leftSpecies, rightSpecies } = result;
        const leftOutcome = outcome === 'left' ? 'win' : outcome === 'right' ? 'loss' : 'draw';
        const rightOutcome = leftOutcome === 'win' ? 'loss' : leftOutcome === 'loss' ? 'win' : 'draw';

        speciesEntries.push({ key: leftSpecies, outcome: leftOutcome });
        speciesEntries.push({ key: rightSpecies, outcome: rightOutcome });
        for (const move of new Set(result.leftMoves)) {
          moveEntries.push({ key: move, outcome: leftOutcome });
        }
        for (const move of new Set(result.rightMoves)) {
          moveEntries.push({ key: move, outcome: rightOutcome });
        }

        if (outcome === 'draw') draws++;
        else decided++;
        if (result.capped) cappedDraws++;
        if (outcome === 'left') positionAWins++;
        ticksSum += result.ticks;
        tickList.push(result.ticks);
      }
    }

    const species = rowsFrom(tally(speciesEntries));
    const moves = rowsFrom(tally(moveEntries));

    const positionCi = wilson(positionAWins, decided);
    const positionA = {
      wins: positionAWins,
      n: decided,
      rate: positionCi.p,
      lo: positionCi.lo,
      hi: positionCi.hi,
    };

    const avgTicks = Math.round((ticksSum / opts.matches) * 100) / 100;
    const medianTicks = median(tickList);
    const summary = {
      seed: opts.seed,
      date: dateStamp(),
      matches: opts.matches,
      level: opts.level,
      data: opts.data,
      wallMs: Math.round(performance.now() - started),
      draws,
      decided,
      cappedDraws,
      avgTicks,
      medianTicks,
      starters: starters.length,
      positionA,
      species,
      moves,
    };

    if (positionA.lo > 0.5 || positionA.hi < 0.5) {
      console.error(
        `POSITION BIAS: position A win rate ${num(positionA.rate)} ` +
          `(${positionA.wins}/${positionA.n}) CI [${num(positionA.lo)}, ${num(positionA.hi)}] ` +
          'excludes 0.5; refusing to write results',
      );
      process.exit(2);
    }

    summary.digest = digestOf(summary);
    fs.mkdirSync(path.dirname(opts.out), { recursive: true });
    fs.writeFileSync(opts.out, JSON.stringify(summary, null, 2) + '\n');
    if (opts.md) {
      fs.mkdirSync(path.dirname(opts.md), { recursive: true });
      fs.writeFileSync(opts.md, markdown(summary));
      console.log(`wrote:  ${opts.md}`);
    }

    console.log('TOURNAMENT');
    console.log(`  seed:         ${summary.seed}`);
    console.log(`  date:         ${summary.date}`);
    console.log(`  matches:      ${summary.matches}`);
    console.log(`  level:        ${summary.level}`);
    console.log(`  data:         ${summary.data}`);
    console.log(`  wall:         ${summary.wallMs} ms`);
    console.log(`  draws:        ${summary.draws}`);
    console.log(`  decided:      ${summary.decided}`);
    console.log(`  capped draws: ${summary.cappedDraws}`);
    console.log(`  avg ticks:    ${summary.avgTicks}`);
    console.log(`  median ticks: ${summary.medianTicks}`);
    console.log(`  starters:     ${summary.starters}`);
    console.log(`Position A (left slot): ${positionA.wins}/${positionA.n} wins, ` + `rate ${num(positionA.rate)}, 95% CI [${num(positionA.lo)}, ${num(positionA.hi)}]`);
    console.log('');
    printTable('SPECIES', ['Pokemon', 'wins', 'n', 'win rate', '95% CI'], species);
    printTable('MOVES', ['Move', 'wins', 'n', 'win rate', '95% CI'], moves);
    const dm = dominant(moves),
      ds = dominant(species);
    console.log(
      `DOMINANCE (min n ${dm.minN}, floor ${dm.floor}): ${dm.flagged.length} moves and ${ds.flagged.length} Pokemon flagged; strongest tested move ` +
        (dm.best ? `${dm.best.key} ${num(dm.best.rate)} [${num(dm.best.lo)}, ${num(dm.best.hi)}] n=${dm.best.n}` : 'none'),
    );
    console.log(`digest: ${summary.digest}`);
    console.log(`wrote:  ${opts.out}`);
  } catch (err) {
    console.error(err && err.message ? err.message : String(err));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
