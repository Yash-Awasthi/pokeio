// Replay format and player, plus the world hash that recording relies on.
// The browser-safe half lives in replay-player.js; only this file may reach for node:crypto.
import crypto from 'node:crypto';

export { REPLAY_VERSION, DEFAULT_DT, makeReplay, encodeReplay, decodeReplay, playReplay } from './replay-player.js';

// One hash over everything a viewer would see: the snapshot plus each named player's private state.
export function hashWorld(w, names = []) {
  const body = JSON.stringify([w.snapshot(), ...names.map(n => [...w.players.values()].filter(p => p.name === n).map(p => w.mine(p)))]);
  return crypto.createHash('sha256').update(body).digest('hex');
}
