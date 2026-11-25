// Per-region progress and native encounters for the world map. Pure: data in, rows out, no DOM.
import { REGIONS, starterList } from '../../shared/sim.js';

const CACHE = new WeakMap();

// A region's wild pool: species of its generation, plus species that only show up there as regional forms.
function pool(data, r) {
  return starterList(data)
    .filter(sp => {
      const base = data.pokemon[data.species[sp].base];
      return base && (r.gen.some(([lo, hi]) => base.id >= lo && base.id <= hi) || (r.forms || []).some(f => data.pokemon[`${data.species[sp].base}-${f}`]));
    })
    .map(sp => data.species[sp].n)
    .sort((a, b) => a.localeCompare(b));
}

// The widest region has around 450 natives, so each row carries the count plus a short sample of names.
export function regionRows(data, { towns = [], visited = new Set(), badges = () => [], champs = () => 0, here = -1, sample = 4 } = {}) {
  let all = CACHE.get(data);
  if (!all) CACHE.set(data, (all = REGIONS.map(r => pool(data, r))));
  return REGIONS.map((r, i) => {
    const mine = towns.filter(t => t.region === i),
      list = all[i];
    return {
      i,
      name: r.n,
      arc: r.arc,
      here: i === here,
      seen: mine.filter(t => visited.has(t.id)).length,
      towns: mine.length,
      badges: badges(i).length,
      badgeTotal: r.gyms.length,
      champs: champs(i) || 0,
      natives: { count: list.length, names: list.slice(0, sample), more: Math.max(0, list.length - sample) },
    };
  });
}
