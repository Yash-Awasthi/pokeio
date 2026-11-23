// The learnset as a plain list, so the dex card can show every move with its type, power and cooldown instead of only
// the four strongest. Pure: data in, rows out, no DOM.
import { cooldown, KIND, moveKind } from '../../shared/rules.js';

// A species learns each move once, at the earliest level that appears in its learnset.
export function moveRows(data, form, { limit = Infinity } = {}) {
  const p = data?.pokemon?.[form];
  const rows = [];
  const seen = new Map();
  for (const [lvl, name] of p?.m || []) {
    const m = data.moves[name];
    if (!m || seen.has(name)) continue;
    seen.set(name, lvl);
    // `prep()` stamps `k` on the live data; a raw JSON load has not been through it, so derive it here too.
    const kind = m.k || moveKind(m, name);
    rows.push({
      lvl,
      name,
      title: m.n,
      type: m.t,
      kind: KIND[kind]?.label || kind,
      power: m.p || 0,
      cd: Math.round(cooldown(m.pp, m.p) * 10) / 10,
    });
  }
  rows.sort((a, b) => a.lvl - b.lvl || a.title.localeCompare(b.title));
  return rows.slice(0, limit);
}
