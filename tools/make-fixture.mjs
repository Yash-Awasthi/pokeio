// Derives test/fixtures/game.fixture.json from data/game.json: a committed subset big enough to
// boot the server and run the simulation tests without downloading PokeAPI. Run after `npm run fetch`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/game.json'), 'utf8'));

// Species the tests name directly, plus the whole of their lines (stages, megas, gmax forms).
const SEEDS = ['charmander', 'squirtle', 'bulbasaur', 'pichu', 'pidgey', 'rattata', 'munchlax', 'diglett', 'gastly', 'rhyhorn', 'cleffa', 'dratini'];
const MOVES = ['tackle', 'close-combat', 'snarl', 'flamethrower', 'hydro-pump', 'earthquake', 'ember'];

const species = new Map();
const takeSpecies = name => {
  const s = data.species[name];
  if (!s || species.has(name)) return;
  species.set(name, s);
  for (const e of s.evo || []) takeSpecies(e.to);
  for (const f of [...(s.mega || []), s.gmax].filter(Boolean)) takeSpecies(f);
  if (s.from) takeSpecies(s.from);
};
for (const s of SEEDS) takeSpecies(s);
// Close the `from` chains: a stage-1 seed must be reachable from nothing, a stage-2 must keep its child.
for (let changed = true; changed;) {
  changed = false;
  for (const s of [...species.values()])
    for (const e of s.evo || [])
      if (!species.has(e.to)) {
        takeSpecies(e.to);
        changed = true;
      }
}

const pokemon = {};
for (const [name, pk] of Object.entries(data.pokemon)) if (species.has(pk.sp)) pokemon[name] = pk;

const moves = {};
for (const m of MOVES) if (data.moves[m]) moves[m] = data.moves[m];
for (const m of Object.values(pokemon).flatMap(p => p.m.map(([, mv]) => mv))) if (data.moves[m]) moves[m] = data.moves[m];

const abilities = {};
for (const a of new Set(Object.values(pokemon).flatMap(p => p.ab.map(([n]) => n)))) if (data.abilities?.[a]) abilities[a] = data.abilities[a];

const growth = {};
for (const g of new Set([...species.values()].map(s => s.g))) growth[g] = data.growth[g];

const out = { pokemon, species: Object.fromEntries(species), moves, types: data.types, growth, abilities };
const file = path.join(ROOT, 'test/fixtures/game.fixture.json');
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify(out));
console.log(`fixture: ${Object.keys(pokemon).length} pokemon, ${species.size} species, ${Object.keys(moves).length} moves, ${Object.keys(abilities).length} abilities`);
console.log(`${file} ${(fs.statSync(file).size / 1024).toFixed(1)} KB`);
