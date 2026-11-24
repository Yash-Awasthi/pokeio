// Mouse steering, WASD, gamepad and touch joystick, all reduced to analog {ix, iy, aim, ad, use}.
// The DOM only forwards events into the touchStart/touchMove/touchEnd methods below; the math lives in touch.js.
import { stickVector, pickTarget, TAP_SLOP, TAP_MS } from './touch.js';
import { padIntent, activePad } from './gamepad.js';

const DEAD = 0.2;

export class Input {
  constructor(canvas, moveButtons = [], { now = () => performance.now(), pad = activePad } = {}) {
    this.keys = new Set();
    this.mouse = { x: (globalThis.innerWidth || 0) / 2, y: (globalThis.innerHeight || 0) / 2, l: false, r: false, seen: false };
    this.held = -1;
    this.follow = true;
    this.dodgeHeld = false;
    this.throwHeld = false;
    this.now = now;
    this.padSource = pad;
    // A finger drag is a stick; a quick lift without moving is a tap, which picks the target nearest the tapped spot.
    this.touch = { active: false, id: null, ox: 0, oy: 0, dx: 0, dy: 0, t0: 0, moved: false };
    this.tapPoint = null;
    this.tapScreen = null;
    this.renderer = null;
    if (canvas && typeof globalThis.addEventListener === 'function') this.bindDom(canvas, moveButtons);
  }

  // Finger down: the stick starts wherever the thumb lands.
  touchStart(t) {
    this.usedTouch = true;
    if (this.touch.active) return false;
    Object.assign(this.touch, { active: true, id: t.identifier, ox: t.clientX, oy: t.clientY, dx: 0, dy: 0, t0: this.now(), moved: false });
    return true;
  }

  touchMove(t) {
    if (!this.touch.active || t.identifier !== this.touch.id) return false;
    if (Math.hypot(t.clientX - this.touch.ox, t.clientY - this.touch.oy) > TAP_SLOP) this.touch.moved = true;
    const v = stickVector(this.touch.ox, this.touch.oy, t.clientX, t.clientY);
    this.touch.dx = v.dx;
    this.touch.dy = v.dy;
    return true;
  }

  // Finger up: a short, still touch is a tap and picks a target; a drag just stops the stick.
  touchEnd(t) {
    if (!this.touch.active || t.identifier !== this.touch.id) return false;
    const quick = !this.touch.moved && this.now() - this.touch.t0 <= TAP_MS;
    Object.assign(this.touch, { active: false, id: null, dx: 0, dy: 0 });
    // The tap is kept in screen space until a frame knows where the camera is, then it is pinned to the world.
    if (quick) this.tapScreen = { x: t.clientX, y: t.clientY };
    return quick;
  }

  bindDom(canvas, moveButtons) {
    addEventListener('keydown', e => {
      if (e.target.tagName !== 'INPUT') this.keys.add(e.code);
    });
    addEventListener('keyup', e => this.keys.delete(e.code));
    addEventListener('blur', () => {
      this.keys.clear();
      this.mouse.l = this.mouse.r = false;
      this.held = -1;
    });
    canvas.addEventListener('mousemove', e => {
      Object.assign(this.mouse, { x: e.clientX, y: e.clientY, seen: true });
      this.usedTouch = false;
      this.usedPad = false;
    });
    canvas.addEventListener('mousedown', e => {
      if (e.button === 0) this.mouse.l = true;
      if (e.button === 2) this.mouse.r = true;
    });
    addEventListener('mouseup', e => {
      if (e.button === 0) this.mouse.l = false;
      if (e.button === 2) this.mouse.r = false;
    });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    document.addEventListener('mouseleave', () => {
      this.mouse.seen = false;
    });

    canvas.addEventListener(
      'touchstart',
      e => {
        e.preventDefault();
        for (const t of e.changedTouches) if (this.touchStart(t)) break;
      },
      { passive: false },
    );
    canvas.addEventListener(
      'touchmove',
      e => {
        e.preventDefault();
        for (const t of e.changedTouches) this.touchMove(t);
      },
      { passive: false },
    );
    const end = e => {
      for (const t of e.changedTouches) this.touchEnd(t);
    };
    canvas.addEventListener('touchend', end);
    canvas.addEventListener('touchcancel', end);

    moveButtons.forEach((b, i) => {
      const down = e => {
        e.preventDefault();
        this.held = i;
        if (e.type === 'touchstart') this.usedTouch = true;
      };
      const up = () => {
        if (this.held === i) this.held = -1;
      };
      b.addEventListener('touchstart', down, { passive: false });
      b.addEventListener('mousedown', down);
      b.addEventListener('touchend', up);
      b.addEventListener('mouseup', up);
      b.addEventListener('mouseleave', up);
    });
  }

  bindDodge(b) {
    const down = e => {
      e.preventDefault();
      this.dodgeHeld = true;
    };
    const up = () => {
      this.dodgeHeld = false;
    };
    for (const [ev, fn] of [
      ['touchstart', down],
      ['mousedown', down],
      ['touchend', up],
      ['mouseup', up],
      ['mouseleave', up],
    ])
      b.addEventListener(ev, fn, { passive: false });
  }

  bindThrow(b) {
    const down = e => {
      e.preventDefault();
      this.throwHeld = true;
    };
    const up = () => {
      this.throwHeld = false;
    };
    for (const [ev, fn] of [
      ['touchstart', down],
      ['mousedown', down],
      ['touchend', up],
      ['mouseup', up],
      ['mouseleave', up],
    ])
      b.addEventListener(ev, fn, { passive: false });
  }

  pad() {
    return this.padSource();
  }

  nearest(me, players, maxD) {
    let best = null,
      bd = maxD;
    for (const p of players) {
      if (p.id === me.id || p.d) continue;
      const d = Math.hypot(p.x - me.x, p.y - me.y);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  }

  read(renderer, me, players) {
    if (!me) return { ix: 0, iy: 0, aim: 0, ad: 250, use: -1, dodge: false, throw: false };
    this.renderer = renderer;
    if (this.tapScreen && renderer?.screenToWorld) {
      const [wx, wy] = renderer.screenToWorld(this.tapScreen.x, this.tapScreen.y);
      this.tapPoint = { x: wx, y: wy };
      this.tapScreen = null;
    }
    const k = c => this.keys.has(c);
    let ix = (k('KeyD') || k('ArrowRight')) - (k('KeyA') || k('ArrowLeft'));
    let iy = (k('KeyS') || k('ArrowDown')) - (k('KeyW') || k('ArrowUp'));
    const keyMove = ix || iy;
    if (keyMove) {
      const L = Math.hypot(ix, iy);
      ix /= L;
      iy /= L;
    }
    const [wx, wy] = renderer.screenToWorld(this.mouse.x, this.mouse.y);
    let aim = Math.atan2(wy - me.y, wx - me.x),
      ad = Math.hypot(wx - me.x, wy - me.y),
      use = -1;
    // Soft lock-on: the foe nearest the cursor (within a forgiving radius) gets every attack.
    this.lock = null;
    let best = 130 / renderer.cam.z;
    for (const p of players) {
      if (p.id === me.id || p.d || (p.np && p.np[3])) continue;
      const d = Math.hypot(p.x - wx, p.y - wy) - p.r;
      if (d < best) {
        best = d;
        this.lock = p.id;
        aim = Math.atan2(p.y - me.y, p.x - me.x);
        ad = Math.hypot(p.x - me.x, p.y - me.y);
      }
    }

    // A pad is the third way in, mapped by the same pure function the gamepad test drives: left stick is WASD,
    // right stick is aim, and the shoulder buttons sit on the same dodge/throw flags the Q and C keys set.
    const pi = padIntent(this.pad());
    let dodge = k('KeyQ') || this.dodgeHeld || !!pi?.dodge;
    const thrPad = !!pi?.throw;
    if (pi?.moving) {
      ix = pi.ix;
      iy = pi.iy;
      this.usedPad = true;
    }
    if (pi?.aim !== null && pi?.aim !== undefined) {
      aim = pi.aim;
      ad = 300;
      this.usedPad = true;
    } else if (this.usedPad) {
      const t = this.nearest(me, players, 520);
      aim = t ? Math.atan2(t.y - me.y, t.x - me.x) : Math.hypot(ix, iy) > DEAD ? Math.atan2(iy, ix) : me.fa;
      ad = t ? Math.hypot(t.x - me.x, t.y - me.y) : 250;
    }
    if (pi && pi.use >= 0) {
      use = pi.use;
      this.usedPad = true;
    }
    if (this.usedTouch) {
      if (this.touch.active) {
        ix = this.touch.dx;
        iy = this.touch.dy;
      }
      // A tap decides the target and keeps it: the unit nearest the tapped spot, or the spot itself. Only with no
      // tap at all does the nearest foe get the attacks, so a deliberate tap is never stolen by a closer enemy.
      const tapped = this.tapPoint && pickTarget(this.tapPoint.x, this.tapPoint.y, players, me);
      const t = tapped || (this.tapPoint ? null : this.nearest(me, players, 520));
      const point = t ? { x: t.x, y: t.y } : this.tapPoint;
      if (point) {
        aim = Math.atan2(point.y - me.y, point.x - me.x);
        ad = Math.hypot(point.x - me.x, point.y - me.y);
        this.tap = t ? t.id : null;
      } else {
        aim = Math.hypot(ix, iy) > DEAD ? Math.atan2(iy, ix) : me.fa;
        ad = 250;
        this.tap = null;
      }
    } else if (this.follow && !keyMove && !this.usedPad && this.mouse.seen) {
      // Slither-style steering: head toward the cursor, easing off as it gets close.
      const dx = wx - me.x,
        dy = wy - me.y,
        L = Math.hypot(dx, dy);
      if (L > me.r * 0.8) {
        const s = Math.min(1, (L - me.r * 0.8) / 120);
        ix = (dx / L) * s;
        iy = (dy / L) * s;
      }
    }
    if (use < 0) use = this.held;
    if (!k('ShiftLeft') && !k('ShiftRight')) for (let i = 0; i < 4; i++) if (k('Digit' + (i + 1)) || k('Numpad' + (i + 1))) use = i;
    if (use < 0 && this.mouse.l) use = 0;
    if (use < 0 && this.mouse.r) use = 1;
    if (use < 0 && k('Space')) use = 2;
    if (use < 0 && k('KeyE')) use = 3;
    const thr = k('KeyC') || this.throwHeld || thrPad;
    return { ix, iy, aim, ad, use, dodge, throw: thr };
  }
}
