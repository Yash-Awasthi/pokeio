// Baseline screenshots of the real client. Boots server.mjs on an ephemeral port, drives headless Chrome over raw
// CDP and writes PNGs plus a size/blank check. tools/browser.mjs is read-only for this unit and has no
// Page.captureScreenshot, so the small CDP client it needs lives here instead.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs/screenshots/before');
const CHROME = process.env.CHROME_BIN || 'C:/Users/Yash/AppData/Local/ms-playwright/chromium-1255/chrome-win64/chrome.exe';
const MIN_BYTES = 20 * 1024;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// One PNG shot: the viewport to emulate and what the image is for.
const SHOTS = [
  { name: 'start.png', width: 1280, height: 800, dpr: 1, note: 'Start screen, desktop: menu panel, partner picker, mode buttons.' },
  { name: 'game.png', width: 1280, height: 800, dpr: 1, game: true, note: 'Offline free-for-all in play, desktop: world, sprites, HUD, minimap.' },
  { name: 'game-360.png', width: 360, height: 640, dpr: 1, game: true, note: 'The same run at phone portrait width.' },
  { name: 'mobile-landscape.png', width: 844, height: 390, dpr: 1, game: true, note: 'The same run at phone landscape, where the HUD has the least room.' },
];

async function startServer() {
  const child = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, env: { ...process.env, PORT: '0', QUIET: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', d => (out += d));
  child.stderr.on('data', d => (out += d));
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server.mjs printed no READY line in 20 s:\n${out}`)), 20000);
    child.stdout.on('data', () => {
      const m = out.match(/READY (\d+)/);
      if (m) {
        clearTimeout(timer);
        resolve(+m[1]);
      }
    });
    child.once('exit', code => {
      clearTimeout(timer);
      reject(new Error(`server.mjs exited (${code}) before READY:\n${out}`));
    });
  });
  return {
    child,
    port,
    // stdin `quit` is the portable stop path on Windows, where kill() alone leaves the process to the OS.
    stop: () => {
      child.stdin.end('quit\n');
      setTimeout(() => child.kill(), 2000).unref();
    },
  };
}

async function openChrome(width, height, dpr) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pokeio-shots-'));
  const chrome = spawn(
    CHROME,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--no-first-run',
      '--hide-scrollbars',
      '--mute-audio',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      `--window-size=${width},${height}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 150 && !fs.existsSync(portFile); i++) await sleep(100);
  if (!fs.existsSync(portFile)) {
    chrome.kill();
    throw new Error('Chrome did not start: no DevToolsActivePort after 15 s');
  }
  const [port, wsPath] = fs.readFileSync(portFile, 'utf8').trim().split('\n');
  const ws = new WebSocket(`ws://127.0.0.1:${port}${wsPath}`);
  await new Promise((res, rej) => {
    ws.once('open', res);
    ws.once('error', rej);
  });

  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.on('message', raw => {
    const m = JSON.parse(raw);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text + ' ' + (m.params.exceptionDetails.exception?.description || ''));
    const p = m.id && pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.error) p.rej(new Error(m.error.message));
    else p.res(m.result);
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((res, rej) => {
      const n = ++id;
      pending.set(n, { res, rej });
      ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }));
    });

  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const page = (method, params) => send(method, params, sessionId);
  await page('Page.enable');
  await page('Runtime.enable');
  const metrics = (w, h, d) => page('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: d, mobile: w < 1000 });
  await metrics(width, height, dpr);

  const evaluate = async expression => {
    const r = await page('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };

  return {
    evaluate,
    metrics,
    errors,
    async goto(url, timeout = 30000) {
      await page('Page.navigate', { url });
      const until = Date.now() + timeout;
      for (;;) {
        try {
          if ((await evaluate('document.readyState')) === 'complete') return;
        } catch {
          // the old document is going away: try again
        }
        if (Date.now() > until) throw new Error(`page did not load: ${url}`);
        await sleep(100);
      }
    },
    async screenshot(file) {
      const { data } = await page('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
    },
    async close() {
      try {
        await page('Page.close');
      } catch {
        // already gone
      }
      ws.close();
      const exited = new Promise(r => chrome.once('exit', r));
      chrome.kill();
      await Promise.race([exited, sleep(3000)]);
      try {
        fs.rmSync(profile, { recursive: true, force: true });
      } catch {
        // Windows can hold the profile for a moment; it is in the temp directory either way.
      }
    },
  };
}

// Ask for n animation frames so the canvas has drawn after a resize or a start.
const frames = (page, n) => page.evaluate(`new Promise(r => { let i = 0; const f = () => (++i >= ${n} ? r(true) : requestAnimationFrame(f)); requestAnimationFrame(f); })`);

async function waitFor(page, expr, ms, what) {
  const until = Date.now() + ms;
  for (;;) {
    try {
      if (await page.evaluate(expr)) return Date.now();
    } catch {
      // mid-navigation evaluate: try again
    }
    if (Date.now() > until) throw new Error(`timed out after ${ms} ms waiting for ${what}`);
    await sleep(100);
  }
}

// A real PNG, at the size the viewport asked for, big enough to hold a scene, and not one flat colour.
function pngStats(file) {
  const buf = fs.readFileSync(file);
  if (buf.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error(`${file}: missing PNG signature`);
  const width = buf.readUInt32BE(16),
    height = buf.readUInt32BE(20),
    depth = buf[24],
    color = buf[25];
  const idat = [];
  for (let off = 8; off + 8 <= buf.length;) {
    const len = buf.readUInt32BE(off),
      type = buf.toString('ascii', off + 4, off + 8);
    if (type === 'IDAT') idat.push(buf.subarray(off + 8, off + 8 + len));
    off += 12 + len;
    if (type === 'IEND') break;
  }
  // Distinct byte values in the inflated scanlines: a single-colour image leaves one or two.
  const distinct = new Set(zlib.inflateSync(Buffer.concat(idat))).size;
  return { bytes: buf.length, width, height, depth, color, distinct };
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await startServer();
  const url = `http://127.0.0.1:${server.port}/`;
  const seen = [];
  let page;
  try {
    page = await openChrome(SHOTS[0].width, SHOTS[0].height, SHOTS[0].dpr);
    for (const shot of SHOTS) {
      // Load fresh at the shot's own viewport: a resize alone would move the canvas under the last frame.
      await page.metrics(shot.width, shot.height, shot.dpr);
      await page.goto(url);
      await waitFor(page, "!!(window.__pokeio && document.querySelector('#menu') && !document.querySelector('#menu').hidden)", 15000, 'the start screen');
      if (shot.game) {
        // Start an offline free-for-all the way a player does, then wait for a live player and loaded sprites.
        await page.evaluate("document.querySelector('#offlineBtn').click(), true");
        const t0 = Date.now();
        await waitFor(page, '!!(window.__pokeio && window.__pokeio.playableMs && window.__pokeio.sprites > 0)', 30000, 'playable offline game');
        const frames0 = await page.evaluate('window.__pokeio.frames');
        await frames(page, 10);
        await sleep(200);
        const frames1 = await page.evaluate('window.__pokeio.frames');
        const sprites = await page.evaluate('window.__pokeio.sprites');
        seen.push(`${shot.name}: playable in ${Date.now() - t0} ms, ${sprites} sprites, game loop ${frames0} -> ${frames1} frames`);
      } else {
        await frames(page, 10);
        await sleep(300);
      }
      await page.screenshot(path.join(OUT, shot.name));
    }

    const rows = [];
    for (const shot of SHOTS) {
      const file = path.join(OUT, shot.name);
      const s = pngStats(file);
      const ok = s.bytes >= MIN_BYTES && s.width === shot.width && s.height === shot.height && s.distinct > 8;
      rows.push({ shot, s, ok });
      if (!ok) throw new Error(`${shot.name}: ${JSON.stringify(s)} (wanted ${shot.width}x${shot.height}, >= ${MIN_BYTES} bytes, > 8 distinct bytes)`);
    }
    for (const r of rows)
      console.log(
        `${r.shot.name.padEnd(20)} ${String(r.shot.width).padStart(4)}x${String(r.shot.height).padEnd(4)} dpr ${r.shot.dpr}  ${String(r.s.bytes).padStart(7)} bytes  ${r.s.width}x${r.s.height} depth ${r.s.depth} colour ${r.s.color}  distinct ${r.s.distinct}  ok`,
      );
    for (const line of seen) console.log(`server ${url} ${line}`);
    if (seen.some(l => /loop (\d+) -> \1 frames/.test(l))) console.log('note: the game loop did not advance past its first frame; see docs/SCREENSHOTS.md');
    if (page.errors.length) console.log(`page errors: ${page.errors.length}\n  ${page.errors.join('\n  ')}`);
    console.log(`${rows.length}/${SHOTS.length} shots captured into docs/screenshots/before/`);
  } finally {
    if (page) await page.close();
    server.stop();
    await sleep(300);
  }
}

main().catch(e => {
  console.error(`shots: ${e.message}`);
  process.exit(1);
});
