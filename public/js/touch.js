// Touch math with no DOM in it, so it can be unit tested: how far a finger has to travel for full tilt, how far it
// may wander and still count as a tap, and which unit a tapped point means.
export const STICK_RADIUS = 50;
export const TAP_SLOP = 12;
export const TAP_MS = 250;

// Drag from the stick origin, clamped to the unit disc.
export function stickVector(ox, oy, x, y, radius = STICK_RADIUS) {
  const dx = x - ox,
    dy = y - oy,
    L = Math.hypot(dx, dy);
  if (!L) return { dx: 0, dy: 0 };
  const k = Math.min(L, radius) / radius / L;
  return { dx: dx * k, dy: dy * k };
}

// Nearest live unit to a tapped world point: a tap picks a target, it does not need pixel accuracy.
export function pickTarget(wx, wy, players, me, maxD = 300) {
  let best = null,
    bd = maxD;
  for (const p of players) {
    if (!p || p.id === me?.id || p.d || (p.np && p.np[3])) continue;
    const d = Math.hypot(p.x - wx, p.y - wy) - (p.r || 0);
    if (d < bd) {
      bd = d;
      best = p;
    }
  }
  return best;
}
