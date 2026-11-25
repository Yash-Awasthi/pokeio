// Constants and helpers shared by the world modules. sim.js re-exports the public ones.
import { calcStat, calcDamage, typeMul, stageMul, cooldown, CRIT, KIND, WEATHER, prep, natureMul, UPGRADE_MAX, UPGRADE_STEP } from '../rules.js';
import { ABIL, pickAbility } from '../abilities.js';
import { HELD, HELD_NAMES } from '../items.js';
import { TILE, MAP, WORLD, RS, T, SOLID, TREES, BIOMES, REGIONS, genMap } from '../map.js';
import { rng, randomSeed } from '../rng.js';

export { calcStat, calcDamage, typeMul, stageMul, cooldown, CRIT, KIND, WEATHER, prep, natureMul, UPGRADE_MAX, UPGRADE_STEP } from '../rules.js';
export { ABIL, pickAbility } from '../abilities.js';
export { HELD, HELD_NAMES } from '../items.js';
export { TILE, MAP, WORLD, RS, T, SOLID, TREES, BIOMES, REGIONS, genMap } from '../map.js';
export { rng, randomSeed } from '../rng.js';
export const ORBS = 6000,
  WILDS = 200,
  NEAR = 3200,
  FAR = 7500,
  CELL = 512,
  BOSS_EVERY = 150,
  SPAWN_PROT = 3,
  PARTY_MAX = 2,
  BALLS_MAX = 10,
  // Fast travel is paid in upgrade points, so reach always trades against power.
  FLY_COST = 1;
// Per-tick entity budget. A LAN server must not be drownable by one client bursting inputs.
export const BUDGET = { proj: 1200, strike: 200, zone: 120, fx: 600 };
export const STONES = ['fire-stone', 'water-stone', 'thunder-stone', 'leaf-stone', 'moon-stone', 'sun-stone', 'shiny-stone', 'dusk-stone', 'dawn-stone', 'ice-stone'];
export const STAT_KEY = { attack: 0, defense: 1, 'special-attack': 2, 'special-defense': 3, speed: 4 };
export const ABSORB_STAT = { atk: [0, 1], def: [1, 2], spa: [2, 1], spe: [4, 1] };
// Sleep is a full disable and every status move lands (the sim has no accuracy roll), so 2.5 s outlasted most
// fights; 1.2 s keeps the control archetype without letting one hit decide the match.
export const AILMENT_TIME = { burn: 6, poison: 6, paralysis: 5, sleep: 1.2, freeze: 2, confusion: 3, trap: 3, 'leech-seed': 6 };
export const DOT = { burn: 1 / 16, poison: 1 / 10, 'leech-seed': 1 / 16 };
export const MON_KEYS = ['rf', 'sp', 'form', 'lvl', 'exp', 'hp', 'mh', 'moves', 'cd', 'iv', 'nat', 'up', 'pts', 'status', 'statusT', 'st', 'shiny', 'item', 'pending'];
export const DAY = 360;
// Weather each region can roll; snowy/desert/sea-heavy regions bias toward their own.
export const SKIES = ['clear', 'clear', 'rain', 'sun', 'fog'];
export const SKY_BOOST = {
  rain: { water: 1.3, fire: 0.7 },
  sun: { fire: 1.3, water: 0.7, grass: 1.1 },
  sand: { rock: 1.2, ground: 1.2, steel: 1.2 },
  snow: { ice: 1.3 },
  fog: { ghost: 1.2, psychic: 1.1 },
};
export const STREAK_TITLES = { 3: 'on a roll', 5: 'on a rampage', 10: 'unstoppable', 15: 'godlike', 20: 'legendary' };
export const BOT_NAMES = [
  'Youngster Joey',
  'Lass Janice',
  'Bug Catcher Rick',
  'Hiker Marcos',
  'Ace Trainer Lola',
  'Swimmer Luis',
  'Picnicker Kelsey',
  'Camper Liam',
  'Biker Jaren',
  'Gentleman Arthur',
  'Beauty Bridget',
  'Super Nerd Jovan',
  'Juggler Dalton',
  'Psychic Tyron',
  'Black Belt Koichi',
  'Bird Keeper Sebastian',
  'Fisherman Ned',
  'Rocket Grunt',
  'Cooltrainer Mary',
  'Sailor Edmond',
  'Tamer Phil',
  'Burglar Quinn',
  'Engineer Baily',
  'Gambler Hugo',
  'Ruin Maniac Larry',
  'Channeler Hope',
  'Pokémaniac Mark',
  'Blackbelt Hitoshi',
  'Rival Blue',
  'Lass Robin',
];

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const angDiff = (a, b) => Math.abs(((a - b + Math.PI * 3) % (Math.PI * 2)) - Math.PI);

// Body radius from real height (decimetres): compressed so a 14 m Wailord stays playable next to a 0.3 m Joltik.
export const bodySize = (h, lvl) => clamp(8 + 16 * ((h || 10) / 10) ** 0.6, 11, 80) * (0.85 + lvl * 0.003);

export const starterList = d =>
  Object.keys(d.species).filter(n => {
    const s = d.species[n];
    return d.pokemon[s.base] && !s.from && !s.leg;
  });
