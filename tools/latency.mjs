// Input latency: how long the real client input path takes to apply a click. The path is DOM pointer events ->
// public/js/input.js -> the aim that input.read() reports. The in-game loop is dead at HEAD (main.js:718 throws
// in hud()), so no frame consumes the input; this measures the synchronous event -> state work instead.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openBrowser } from './browser.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TRIALS = 30;
const VIEW = { width: 1280, height: 800, dpr: 1 };

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.mjs'], {
      cwd: ROOT,
      env: { ...process.env, PORT: '0', BOTS: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let settled = false,
      out = '';
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error(`server did not print READY within 20 s\n${out}`));
    }, 20000);
    const stop = () => {
      clearTimeout(timer);
      settled = true;
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', d => {
      out += d;
      const m = /READY (\d+)/.exec(out);
      if (m && !settled) {
        stop();
        resolve({ child, port: +m[1] });
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', d => process.stderr.write(d));
    child.once('exit', code => {
      if (settled) return;
      stop();
      reject(new Error(`server exited (${code}) before READY\n${out}`));
    });
  });
}

// Runs inside the page. It uses the shipped modules and the real #game canvas, and times the dispatch of real DOM
// events through input.js and the input.read() call that reports the new aim. No animation frame is involved.
async function measure(trials) {
  const { Input } = await import('/js/input.js');
  const { Renderer } = await import('/js/render.js');
  const { prep } = await import('/shared/rules.js');
  const data = prep(await (await fetch('/data/game.json')).json());
  const canvas = document.querySelector('#game');
  const renderer = new Renderer(canvas, document.querySelector('#mini'), data);
  // The same inputs main.js feeds read(): a live player and the room's player list. The list is empty, so no soft
  // lock-on can steal the aim and the pointer angle is what the game would report.
  const me = { id: -1, x: 5000, y: 5000, r: 16, fa: 0 };
  renderer.cam = { x: me.x, y: me.y, z: 1 };
  renderer.camInit = true;
  const input = new Input(canvas, []);
  const read = () => input.read(renderer, me, []).aim;

  const point = (a, r) => [me.x + Math.cos(a) * r, me.y + Math.sin(a) * r];
  const screen = ([x, y]) => [renderer.W / 2 + (x - renderer.cam.x) * renderer.cam.z, renderer.H / 2 + (y - renderer.cam.y) * renderer.cam.z];
  const init = (cx, cy, extra) => ({ bubbles: true, cancelable: true, clientX: cx, clientY: cy, view: window, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, ...extra });
  const move = (cx, cy) => {
    canvas.dispatchEvent(new PointerEvent('pointermove', init(cx, cy)));
    canvas.dispatchEvent(new MouseEvent('mousemove', init(cx, cy)));
  };
  const pointer = (cx, cy) => {
    move(cx, cy);
    canvas.dispatchEvent(new PointerEvent('pointerdown', init(cx, cy, { buttons: 1 })));
    canvas.dispatchEvent(new MouseEvent('mousedown', init(cx, cy, { buttons: 1 })));
    canvas.dispatchEvent(new PointerEvent('pointerup', init(cx, cy, { buttons: 0 })));
    canvas.dispatchEvent(new MouseEvent('mouseup', init(cx, cy, { buttons: 0 })));
  };
  const pressOnly = (cx, cy) => {
    canvas.dispatchEvent(new PointerEvent('pointerdown', init(cx, cy, { buttons: 1 })));
    canvas.dispatchEvent(new MouseEvent('mousedown', init(cx, cy, { buttons: 1 })));
    canvas.dispatchEvent(new PointerEvent('pointerup', init(cx, cy, { buttons: 0 })));
    canvas.dispatchEvent(new MouseEvent('mouseup', init(cx, cy, { buttons: 0 })));
  };

  let errors = 0;
  const out = [];
  // One click sequence is below the clock's 0.1 ms resolution, so each trial times a batch and reports the mean.
  const BATCH = 200;
  const diff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  for (let i = 0; i < trials; i++) {
    // A fresh target every trial: 12 degrees apart, at a different radius than the starting point.
    const target = (i * 2 * Math.PI) / trials + Math.PI / trials;
    const base = target + Math.PI;
    move(...screen(point(base, 300)));
    const before = read();
    const [sx, sy] = screen(point(target, 200));

    pointer(sx, sy);
    const after = read();
    if (diff(after, before) <= 0.01) errors++;

    const a = performance.now();
    for (let k = 0; k < BATCH; k++) pointer(sx, sy);
    const b = performance.now();
    for (let k = 0; k < BATCH; k++) read();
    const c = performance.now();
    out.push({ aim: target, handler: (b - a) / BATCH, read: (c - b) / BATCH, err: diff(after, target) });
  }

  // Control: a press at a new point with no pointermove anywhere. input.js reads position on mousemove only, so
  // the aim must not change; if it did, the measurement above would be attributing the turn to the press.
  let unchanged = 0;
  const controls = 5;
  for (let i = 0; i < controls; i++) {
    const before = read();
    pressOnly(...screen(point((i + 0.5) * ((2 * Math.PI) / controls) + 0.37, 250)));
    if (Math.abs(read() - before) <= 0.01) unchanged++;
  }

  return { viewport: { w: renderer.W, h: renderer.H, dpr: renderer.dpr }, trials: out, errors, control: { unchanged, total: controls } };
}

function pct(xs, p) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * p,
    lo = Math.floor(i),
    hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
}

const f = x => x.toFixed(4).padStart(9);

let server, browser;
try {
  server = await startServer();
  browser = await openBrowser(VIEW);
  await browser.goto(`http://127.0.0.1:${server.port}/`);
  const r = await browser.evaluate(`(${measure.toString()})(${TRIALS})`);

  const handler = r.trials.map(t => t.handler),
    read = r.trials.map(t => t.read),
    resolve = r.trials.map(t => t.handler + t.read),
    err = Math.max(...r.trials.map(t => t.err));

  console.log('pokeio input latency: click to turn on the real client input path');
  console.log(`server  http://127.0.0.1:${server.port} (PORT=0, default DATA, BOTS=0)`);
  console.log(`page    ${r.viewport.w}x${r.viewport.h} css px, dpr ${r.viewport.dpr}`);
  console.log('mode    synchronous DOM event -> input state; no animation frame is sampled');
  console.log('why     the in-game loop is dead at HEAD: main.js:718 throws in hud() before it reschedules');
  console.log('clock   per-event mean over 200 click sequences, because one sequence is below the 0.1 ms clock');
  console.log('');
  console.log('  #  target aim  handler ms   read ms');
  r.trials.forEach((t, i) => console.log(`  ${String(i + 1).padStart(2)}  ${t.aim.toFixed(3).padStart(10)}  ${f(t.handler)}  ${f(t.read)}`));
  console.log('');
  console.log(`handler  p50 ${f(pct(handler, 0.5))} ms  p95 ${f(pct(handler, 0.95))} ms  max ${f(Math.max(...handler))} ms`);
  console.log(`read     p50 ${f(pct(read, 0.5))} ms  p95 ${f(pct(read, 0.95))} ms  max ${f(Math.max(...read))} ms`);
  console.log(`resolve  p50 ${f(pct(resolve, 0.5))} ms  p95 ${f(pct(resolve, 0.95))} ms  max ${f(Math.max(...resolve))} ms`);
  console.log(`aim changed on the event: ${r.trials.length - r.errors}/${r.trials.length}; worst aim error ${err.toExponential(2)} rad`);
  console.log(`pointerdown with no pointermove: aim unchanged ${r.control.unchanged}/${r.control.total}${r.control.unchanged === r.control.total ? ' (the move turns, the press does not)' : ''}`);
  console.log('excludes  the render frame (no game-loop frame reads the input at HEAD), server RTT and network, the 50 ms');
  console.log('          server tick, compositor and display scanout, the OS pointer stack (events are synthetic DOM events)');
} finally {
  if (browser) await browser.close();
  if (server) server.child.kill();
}
