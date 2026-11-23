// Share pictures: the live frame plus a band underneath naming the world, the run and the moment.
// The stamp text is built apart from the canvas so the wording is testable without a browser.
import { setupCanvas } from './canvas.js';
import { label } from './runs.js';

const FONT = '"Press Start 2P", monospace';
export const BAND = 46; // band height at 1x, in the same 8px pixel type as the HUD

const pad = n => String(n).padStart(2, '0');

// Top to bottom: the world, the run, the moment. Defaults keep a picture taken before the first frame readable.
export function stampRows({ seed = 0, mode = 'ffa', name = '', run = { peak: 1, kos: 0, cats: 0, dist: 0 }, secs = 0, when = new Date() } = {}) {
  return [`PokeIO · ${mode} · seed ${seed}`, `${name || 'Trainer'} · ${label(run, secs)}`, `${when.toISOString().slice(0, 10)} ${pad(when.getUTCHours())}:${pad(when.getUTCMinutes())}`];
}

// Copy the frame and paint the band under it. The output canvas is sized through setupCanvas like every other screen.
export function composeShot(source, { width, height, rows, dpr = 1, band = BAND }) {
  const out = document.createElement('canvas');
  const g = setupCanvas(out, { width, height: height + band, dpr });
  const W = Math.round(width * dpr);
  const top = Math.round(height * dpr);
  g.drawImage(source, 0, 0, W, top);
  g.fillStyle = '#0a0c14';
  g.fillRect(0, top, W, Math.round(band * dpr));
  g.fillStyle = '#78c850';
  g.fillRect(0, top, W, Math.max(1, Math.round(2 * dpr)));
  g.textAlign = 'left';
  g.textBaseline = 'top';
  const style = [
    [7, '#f8f8f8', 8],
    [6, '#c8d0e0', 20],
    [5, '#8890a0', 31],
  ];
  style.forEach(([px, ink, dy], i) => {
    g.font = `${Math.round(px * dpr)}px ${FONT}`;
    g.fillStyle = ink;
    g.fillText(rows[i] ?? '', Math.round(8 * dpr), top + Math.round(dy * dpr));
  });
  return out;
}
