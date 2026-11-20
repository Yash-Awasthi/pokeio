// Replay format and player. A replay is seed + spawn list + input log + tick length; that is all the
// simulation needs to reproduce a run, because every random choice in World draws from the seed.
import crypto from 'node:crypto';
import { World } from './sim.js';

export const REPLAY_VERSION = 1;
export const DEFAULT_DT = 1 / 30;

export function makeReplay({ seed, players, log, bots = 0, mode = 'ffa', dt = DEFAULT_DT }) {
  return { v: REPLAY_VERSION, seed, mode, dt, bots, players, log };
}

export const encodeReplay = replay => JSON.stringify(replay);

export function decodeReplay(text) {
  let replay;
  try {
    replay = JSON.parse(text);
  } catch (e) {
    throw new Error(`replay is not valid JSON: ${e.message}`);
  }
  if (replay?.v !== REPLAY_VERSION) throw new Error(`unsupported replay version ${replay?.v} (expected ${REPLAY_VERSION})`);
  if (!Number.isInteger(replay.seed)) throw new Error('replay has no integer seed');
  if (!Array.isArray(replay.players) || !replay.players.length) throw new Error('replay has no players');
  if (!Array.isArray(replay.log)) throw new Error('replay has no input log');
  if (!(replay.dt > 0 && replay.dt < 1)) throw new Error(`replay tick length ${replay.dt} is out of range`);
  return replay;
}

// Rebuild the world exactly as it was recorded.
export function playReplay(data, replay) {
  const w = new World(data, { seed: replay.seed, mode: replay.mode });
  const byName = new Map();
  for (const pl of replay.players) byName.set(pl.name, w.addPlayer(pl.name, pl.sp, pl.opts ? { opts: pl.opts } : undefined));
  if (replay.bots) w.addBots(replay.bots);
  for (const f of replay.log) {
    const p = byName.get(f.n);
    if (!p) throw new Error(`replay frame names unknown player ${f.n}`);
    w.setInput(p, { ix: f.ix, iy: f.iy, aim: f.aim, use: f.use, dodge: f.dodge, throw: f.throw });
    w.tick(replay.dt);
    w.flush();
  }
  return w;
}

// One hash over everything a viewer would see: the snapshot plus each named player's private state.
export function hashWorld(w, names = []) {
  const body = JSON.stringify([w.snapshot(), ...names.map(n => [...w.players.values()].filter(p => p.name === n).map(p => w.mine(p)))]);
  return crypto.createHash('sha256').update(body).digest('hex');
}
