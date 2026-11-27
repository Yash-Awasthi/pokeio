// Frame budget for the renderer alone: how much main-thread CPU one frame of draw plus the effect stream costs
// for 30 entities in view. This drives the real Renderer /js/render.js on a harness loop against the real server,
// data and sprites; it is not the game's frame loop and it does not include the DOM HUD (the game's loop stops
// after one frame at HEAD, see docs/FRAMEBUDGET.md).
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openBrowser } from './browser.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VIEW = { width: 1280, height: 800, dpr: 1 };
const FRAMES = 360;
const ENTITIES = 30;
const TARGET = 16;

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.mjs'], {
      cwd: ROOT,
      env: { ...process.env, PORT: '0' },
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
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', d => {
      out += d;
      const m = /READY (\d+)/.exec(out);
      if (m && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ child, port: +m[1] });
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', d => process.stderr.write(d));
    child.once('exit', code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`server exited (${code}) before READY\n${out}`));
    });
  });
}

// Runs inside the page. First it stops the start screen's attract loop (one stub hop kills its rAF chain), then
// it boots the shipped World and Renderer, clusters 30 players around the camera and times draw() per frame.
async function measure(frames, entities) {
  const realRaf = window.requestAnimationFrame.bind(window);
  await new Promise(res => {
    window.requestAnimationFrame = () => {
      window.requestAnimationFrame = realRaf;
      return 0;
    };
    realRaf(() => setTimeout(res, 50));
  });

  const { World } = await import('/shared/sim.js');
  const { prep } = await import('/shared/rules.js');
  const { Renderer } = await import('/js/render.js');
  const data = prep(await (await fetch('/data/game.json')).json());

  const world = new World(data, { seed: 20260226 });
  for (const id of [...world.players.keys()]) world.removePlayer(id);
  const me = world.addPlayer('Frame Budget', world.pick(world.starters), {});
  world.addBots(entities - 1);
  while (world.players.size > entities) world.removePlayer([...world.players.keys()].pop());

  const cx = Math.round(me.x),
    cy = Math.round(me.y),
    cols = 6;
  const others = [...world.players.values()].filter(p => p.id !== me.id);
  me.x = cx;
  me.y = cy;
  const rows = Math.ceil(others.length / cols);
  others.forEach((p, i) => {
    const col = i % cols,
      row = (i / cols) | 0;
    p.x = cx + (col - (cols - 1) / 2) * 140;
    p.y = cy + (row - (rows - 1) / 2) * 115;
    p.face = i % 2 ? 0.3 : Math.PI - 0.3;
    p.aim = p.face;
    p.vx = i % 3 ? 60 : 0;
    p.vy = i % 3 ? 20 : 0;
    if (i % 5 === 1) p.status = 'burn';
    if (i % 7 === 3) p.status = 'poison';
    if (i % 11 === 5) p.shiny = 1;
  });

  const canvas = document.querySelector('#game'),
    renderer = new Renderer(canvas, document.querySelector('#mini'), data);
  renderer.setMap(world.world);

  const orbs = 24;
  for (let i = 0; i < orbs; i++) world.spawnOrb(i % 4 ? 'e' : 'x', cx + ((i % 6) - 2.5) * 150, cy + (((i / 6) | 0) - 1.5) * 120, 1 + (i % 5));

  const snap = world.snapshot(),
    mine = world.mine(me),
    byId = new Map(snap.p.map(p => [p.id, p])),
    base = snap.p.map(p => [p.x, p.y]);

  const load = img =>
    new Promise(res => {
      if (!img || img.complete) return res();
      img.onload = img.onerror = () => res();
    });
  const loading = [];
  for (const p of snap.p) for (const sh of [0, 1]) for (const bk of [false, true]) loading.push(load(renderer.sprite(p.f, sh, bk)));
  await Promise.race([Promise.all(loading), new Promise(res => setTimeout(res, 5000))]);

  const kinds = [
    { k: 'melee', mv: 'tackle', t: 'normal', st: 1 },
    { k: 'beam', mv: 'thunderbolt', t: 'electric' },
    { k: 'aoe', mv: 'earthquake', t: 'ground' },
    { k: 'quake', mv: 'earthquake', t: 'ground' },
    { k: 'self', mv: 'recover', t: 'psychic', hl: 50 },
    { k: 'boom', mv: 'fire-blast', t: 'fire' },
    { k: 'dmg', mv: '', t: 'fire' },
    { k: 'ko', mv: '', t: 'normal' },
    { k: 'catch', mv: '', t: 'normal' },
    { k: 'pop', mv: 'water-gun', t: 'water' },
    { k: 'roll', mv: '', t: 'normal' },
    { k: 'splash', mv: '', t: 'water' },
    { k: 'rustle', mv: '', t: 'grass' },
    { k: 'lvl', mv: '', t: 'normal' },
    { k: 'evo', mv: '', t: 'normal' },
  ];
  const fxFor = (kind, p, i) => {
    const a = (i * 1.7) % (Math.PI * 2);
    const f = { ...kind, id: p.id, x: Math.round(p.x), y: Math.round(p.y), a: +a.toFixed(2), r: p.r };
    if (kind.k === 'beam') f.l = 400;
    if (kind.k === 'boom' || kind.k === 'quake') f.r = 130;
    if (kind.k === 'aoe') f.r = 150;
    if (kind.k === 'dmg') f.v = 10 + (i % 40);
    if (kind.k === 'ko') f.sp = p.sp;
    if (kind.k === 'catch') f.x = Math.round(p.x);
    if (kind.k === 'pop') f.mv = 'water-gun';
    if (kind.k === 'roll') f.a = a;
    return f;
  };

  const step = (i, timed) => {
    const t = i / 60;
    snap.p.forEach((p, j) => {
      p.x = base[j][0] + Math.cos(t * 2 + j) * 9;
      p.y = base[j][1] + Math.sin(t * 1.7 + j * 0.7) * 6;
      p.mv = 1;
    });
    let t0 = 0,
      t1 = 0,
      t2 = 0;
    if (timed) t0 = performance.now();
    renderer.addFx(fxFor(kinds[i % kinds.length], snap.p[(i * 7) % snap.p.length], i), byId, mine.id);
    renderer.addFx(fxFor(kinds[(i + 5) % kinds.length], snap.p[(i * 13) % snap.p.length], i + 1), byId, mine.id);
    if (timed) {
      t1 = performance.now();
      renderer.draw(snap, mine, world.orbs, null, null);
      t2 = performance.now();
    } else renderer.draw(snap, mine, world.orbs, null, null);
    return { ingest: t1 - t0, draw: t2 - t1, frame: t2 - t0 };
  };

  // What the tab's frame clock does here with no canvas work: separates the 60 Hz vsync from what a full
  // headless (software raster) scene costs the compositor.
  const idle = [];
  await new Promise(res => {
    let last = 0,
      n = 0;
    const f = ts => {
      if (last) idle.push(ts - last);
      last = ts;
      if (++n < 61) realRaf(f);
      else res();
    };
    realRaf(f);
  });

  for (let i = 0; i < 24; i++) {
    step(i, false);
    await new Promise(res => realRaf(res));
  }
  const cam = { x: renderer.cam.x, y: renderer.cam.y, z: renderer.cam.z },
    half = { x: renderer.W / 2 / cam.z, y: renderer.H / 2 / cam.z };
  const visible = snap.p.filter(p => !p.d && Math.abs(p.x - cam.x) < half.x && Math.abs(p.y - cam.y) < half.y).length;
  const orbView = [...world.orbs.values()].filter(o => Math.abs(o.x - cam.x) < half.x && Math.abs(o.y - cam.y) < half.y).length;

  const draw = [],
    ingest = [],
    frame = [],
    raf = [];
  let prev = 0,
    n = 0,
    parts = 0;
  await new Promise(resolve => {
    const loop = ts => {
      if (prev) raf.push(ts - prev);
      prev = ts;
      const r = step(n, true);
      ingest.push(r.ingest);
      frame.push(r.frame);
      draw.push(r.draw);
      n++;
      if (n < frames) realRaf(loop);
      else {
        parts = renderer.parts.length;
        resolve();
      }
    };
    realRaf(loop);
  });

  const imgs = [...renderer.imgs.values()];
  return {
    viewport: { w: renderer.W, h: renderer.H, dpr: renderer.dpr },
    frames: n,
    entities: { total: snap.p.length, visible },
    orbs: orbView,
    sprites: { cached: imgs.length, loaded: imgs.filter(i => i.complete && i.naturalWidth).length },
    parts,
    draw,
    ingest,
    frame,
    raf,
    idle,
  };
}

function pct(xs, p) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b),
    i = (s.length - 1) * p,
    lo = Math.floor(i),
    hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
}
const f2 = x => +x.toFixed(2);
const stat = xs => ({ n: xs.length, p50: f2(pct(xs, 0.5)), p95: f2(pct(xs, 0.95)), max: f2(Math.max(...xs)) });

// Start screen evidence: can the shipped offline game (with its live DOM HUD) actually run headlessly?
async function pageRun(browser, url) {
  await browser.goto(url);
  return browser.evaluate(`(async () => {
    const errs = [];
    addEventListener('error', e => errs.push(String((e.error && e.error.stack) || e.message)));
    addEventListener('unhandledrejection', e => errs.push('rejection: ' + String((e.reason && e.reason.message) || e.reason)));
    const btn = document.getElementById('offlineBtn');
    if (!btn) return { started: false, why: 'no #offlineBtn' };
    btn.click();
    await new Promise(r => setTimeout(r, 3000));
    const s = window.__pokeio || {};
    return {
      started: true,
      frames: s.frames ?? -1,
      playableMs: s.playableMs ?? null,
      sprites: s.sprites ?? 0,
      hudVisible: !document.getElementById('hud').hidden,
      error: errs[0] || null,
    };
  })()`);
}

let server, browser;
const json = process.argv.includes('--json');
try {
  server = await startServer();
  const url = `http://127.0.0.1:${server.port}/`;
  browser = await openBrowser(VIEW);
  const offline = await pageRun(browser, url);
  await browser.goto(url);
  const r = await browser.evaluate(`(${measure.toString()})(${FRAMES}, ${ENTITIES})`);

  const out = {
    frames: r.frames,
    entities: r.entities,
    orbs: r.orbs,
    sprites: r.sprites,
    parts: r.parts,
    draw: stat(r.draw),
    frame: stat(r.frame),
    ingest: stat(r.ingest),
    raf: stat(r.raf),
    idle: stat(r.idle),
    offline,
  };
  if (r.entities.visible < ENTITIES) throw new Error(`scene covers ${r.entities.visible}/${ENTITIES} entities; refusing to quote it`);
  out.verdict = out.frame.p95 <= TARGET ? 'PASS' : 'FAIL';
  out.marginMs = f2(TARGET - out.frame.p95);

  if (json) {
    console.log(JSON.stringify(out, null, 2));
  } else {
    console.log('pokeio frame budget: draw+fx cost of 30 entities in the real Renderer on a harness loop, HUD excluded, no live game loop');
    console.log(`page    ${r.viewport.w}x${r.viewport.h} css px, dpr ${r.viewport.dpr}, headless Chrome over ${url}`);
    console.log(`scene   ${r.entities.visible}/${r.entities.total} players in view, ${r.orbs} orbs in view, 2 attack effects per frame, walk cycle on`);
    console.log(`draw    p50 ${out.draw.p50} ms   p95 ${out.draw.p95} ms   max ${out.draw.max} ms   (${out.draw.n} frames)`);
    console.log(`frame   p50 ${out.frame.p50} ms   p95 ${out.frame.p95} ms   max ${out.frame.max} ms   (addFx + draw)`);
    console.log(`ingest  p50 ${out.ingest.p50} ms   p95 ${out.ingest.p95} ms   (one addFx call)`);
    console.log(`rAF     p50 ${out.raf.p50} ms   p95 ${out.raf.p95} ms   max ${out.raf.max} ms   (${out.raf.n} intervals, frame drawn)`);
    console.log(`rAF idle p50 ${out.idle.p50} ms  p95 ${out.idle.p95} ms  (${out.idle.n} intervals, nothing drawn)`);
    console.log(`sprites ${r.sprites.loaded}/${r.sprites.cached} loaded, ${r.parts} particles live at the last frame`);
    console.log(
      `offline ${offline.started ? `started, ${offline.frames} frames` : offline.why}` +
        (offline.playableMs !== null ? `, playable ${offline.playableMs} ms` : '') +
        (offline.hudVisible ? ', HUD visible' : ', HUD hidden') +
        (offline.error ? `, loop error: ${offline.error.split('\n')[0]}` : ''),
    );
    console.log('');
    console.log(
      `FRAME-BUDGET entities=${r.entities.visible} p50_ms=${out.frame.p50} p95_ms=${out.frame.p95} max_ms=${out.frame.max} target_ms=${TARGET} verdict=${out.verdict} margin_ms=${out.marginMs} sprites=${r.sprites.loaded} frames=${out.frames}`,
    );
    console.log('excludes  the DOM HUD (not updated in this scene), the simulation tick, Chrome raster/compositing, and the display scanout');
  }
} finally {
  if (browser) await browser.close();
  if (server) server.child.kill();
}
