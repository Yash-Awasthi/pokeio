// Authoritative game simulation. Runs in the browser for offline play and on the server for LAN.
// World's methods are grouped by concern in shared/world/*.js and mixed into the class chain below.
import {
  BIOMES,
  BOSS_EVERY,
  BOT_NAMES,
  CELL,
  DAY,
  FAR,
  HELD,
  HELD_NAMES,
  MAP,
  NEAR,
  ORBS,
  REGIONS,
  RS,
  SKIES,
  SOLID,
  STONES,
  T,
  TILE,
  WILDS,
  WORLD,
  clamp,
  genMap,
  prep,
  randomSeed,
  rng,
  starterList,
} from './world/util.js';
import { WorldCore } from './world/core.js';
import { WorldMovement } from './world/movement.js';
import { WorldCombat } from './world/combat.js';
import { WorldAi } from './world/ai.js';
import { WorldProgression } from './world/progression.js';
import { WorldSnapshot } from './world/snapshot.js';

export * from './world/util.js';

class WorldBase extends WorldSnapshot(WorldProgression(WorldAi(WorldCombat(WorldMovement(WorldCore()))))) {
  /** @param {any} data @param {{seed?: number, wilds?: number, mode?: string}} [opts] */
  constructor(data, opts) {
    super(data, opts);
  }
}

export class World extends WorldBase {
  /**
   * @param {any} data the fetched game data (`data/game.json` or a fixture)
   * @param {{seed?: number, wilds?: number, mode?: string}} [opts]
   */
  constructor(data, opts) {
    super(data, opts);
  }
}
for (let proto = World.prototype, seen = new Set(); proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
  for (const name of Object.getOwnPropertyNames(proto)) {
    if (name === 'constructor') continue;
    if (seen.has(name)) throw new Error(`duplicate World method ${name}`);
    seen.add(name);
  }
}
