// Gamepad state in, the same intent the keyboard and mouse produce out. Pure, so a test can drive it with a
// synthetic snapshot and no browser: { axes: [lx, ly, rx, ry], buttons: [{ pressed }] }.
export const PAD_DEAD = 0.2;

const BTN = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, lt: 6, rt: 7 };

const axis = (v = 0) => (Math.abs(v) < PAD_DEAD ? 0 : v);

// Left stick is movement exactly like WASD, right stick is aim, the face buttons are moves 1-4, and the shoulders
// are dodge (RB) and throw (LB). Returns null when nothing is held, so the caller can fall back to the stick or mouse.
export function padIntent(pad) {
  if (!pad || !pad.axes) return null;
  const [rawX = 0, rawY = 0, rawAimX = 0, rawAimY = 0] = pad.axes;
  const lx = axis(rawX),
    ly = axis(rawY),
    ax = axis(rawAimX),
    ay = axis(rawAimY);
  const down = i => !!pad.buttons?.[i]?.pressed;
  let use = -1;
  for (const i of [0, 1, 2, 3]) if (down(BTN[['a', 'b', 'x', 'y'][i]])) use = i;
  if (use < 0 && down(BTN.rt)) use = 0;
  if (use < 0 && down(BTN.lt)) use = 1;
  const aim = ax || ay ? Math.atan2(ay, ax) : null;
  return {
    ix: lx,
    iy: ly,
    moving: !!(lx || ly),
    aim,
    use,
    dodge: down(BTN.rb),
    throw: down(BTN.lb),
    active: !!(lx || ly || aim !== null || use >= 0 || down(BTN.rb) || down(BTN.lb)),
  };
}

// The pad hardware, when there is one. Separate so the pure mapping above stays testable.
export function activePad() {
  for (const gp of globalThis.navigator?.getGamepads?.() || []) if (gp?.connected) return gp;
  return null;
}
