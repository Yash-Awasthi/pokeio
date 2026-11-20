// Per-run stats and the local leaderboard. Pure so the arithmetic is testable: a run is a plain object, ranking is a
// sort, and storage is the caller's business.
export const RUN_LIMIT = 5;
export const TELEPORT = 800; // a jump further than this in one frame is a Fly or a respawn, not walking
export const PER_METRE = 10; // world units per displayed metre

export function newRun(now) {
  return { t0: now, dist: 0, kos: 0, cats: 0, peak: 1, badges: 0, mode: 'ffa' };
}

// Add the step since the last frame, ignoring the first sample and any jump across the map.
export function step(run, prev, p) {
  if (!prev || !p || p.d) return;
  const d = Math.hypot(p.x - prev.x, p.y - prev.y);
  if (d > 0 && d < TELEPORT) run.dist += d;
}

export const metres = run => Math.round(run.dist / PER_METRE);

// A run's worth: level first, then knockouts, then catches, then distance.
export function score(run) {
  return (run.peak || 0) * 1e9 + (run.kos || 0) * 1e6 + (run.cats || 0) * 1e3 + Math.min(999, metres(run) / 10);
}

// Insert a finished run into a list of past runs, best first, at most `limit` of them.
export function rank(runs, run, limit = RUN_LIMIT) {
  const list = [...(runs || []), run].filter(r => r && Number.isFinite(r.peak));
  list.sort((a, b) => score(b) - score(a));
  return list.slice(0, limit);
}

export function label(run, secs) {
  const m = Math.floor(secs / 60),
    s = Math.round(secs % 60);
  return `Lv${run.peak} · ${run.kos} KO · ${run.cats} caught · ${metres(run)} m · ${m}m ${s}s`;
}

// Runs come back from localStorage as JSON; anything unreadable is dropped rather than breaking the panel.
export function parseRuns(raw) {
  try {
    const list = JSON.parse(raw || '[]');
    return Array.isArray(list) ? list.filter(r => r && Number.isFinite(r.peak)).slice(0, RUN_LIMIT) : [];
  } catch {
    return [];
  }
}
