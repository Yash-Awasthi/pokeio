// Spectator camera: whoever is highest level, then most exp, then the lowest id so the view never flickers between
// two equal players. Mirrors `leader()` in server/room.mjs, and is pure so it can be tested.
export function leader(players) {
  let best = null;
  for (const p of players || []) {
    if (!p || p.d || p.w || (p.np && p.np[3])) continue;
    if (!best || (p.l || 0) > (best.l || 0) || ((p.l || 0) === (best.l || 0) && (p.e || 0) > (best.e || 0)) || ((p.l || 0) === (best.l || 0) && (p.e || 0) === (best.e || 0) && p.id < best.id))
      best = p;
  }
  return best;
}
