// The daily challenge: one seed per UTC day, a small fixed starter set derived from that seed, and the table the room
// prints into the game log. Everything here is a pure function of the date, so two machines agree without talking.
export const DAILY_SIZE = 3;

export function dayKey(date = new Date()) {
  return date.toISOString().slice(0, 10); // YYYY-MM-DD, UTC: the day rolls over at the same moment everywhere
}

// FNV-1a over the day string: small, stable, and needs no dependency.
export function dailySeed(date = new Date()) {
  let h = 0x811c9dc5;
  for (const ch of `pokeio:${dayKey(date)}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

// The same LCG the simulation uses, so the starter set is reproducible from the day alone.
function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// A fixed starter set: the same three species for everyone on the same day, chosen from the regional starters.
export function dailyStarters(list, date = new Date(), n = DAILY_SIZE) {
  const pool = [...(list || [])].sort();
  if (pool.length <= n) return pool;
  const rand = lcg(dailySeed(date)),
    out = [];
  while (out.length < n) {
    const pick = pool.splice(Math.floor(rand() * pool.length), 1)[0];
    if (!out.includes(pick)) out.push(pick);
  }
  return out;
}

// One line for the game log: the day, then the top of the table.
export function tableLine(rows, date = new Date(), limit = 3) {
  const top = [...(rows || [])]
    .filter(r => r && r.name)
    .sort((a, b) => (b.l || 0) - (a.l || 0) || (b.e || 0) - (a.e || 0) || (a.id || 0) - (b.id || 0))
    .slice(0, limit);
  const body = top.length ? top.map((r, i) => `${i + 1}. ${r.name} Lv${r.l || 1}`).join(' · ') : 'nobody has scored yet';
  return `Daily ${dayKey(date)}: ${body}`;
}
