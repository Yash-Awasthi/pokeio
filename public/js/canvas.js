// One path for every canvas in the game. A screen asks for a surface, gets a device-pixel-sized canvas and a
// 2d context set up the same way, so nothing has to remember the DPR dance on its own.
export function setupCanvas(canvas, { width, height, dpr = globalThis.devicePixelRatio || 1, smoothing = false } = {}) {
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  const g = canvas.getContext('2d');
  g.imageSmoothingEnabled = smoothing;
  return g;
}

// CSS pixels per canvas pixel: what a click at (clientX, clientY) has to be multiplied by.
export function canvasScale(canvas) {
  const rect = canvas.getBoundingClientRect();
  return rect.width ? canvas.width / rect.width : 1;
}
