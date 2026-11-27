// A tiny Chrome DevTools Protocol driver for the measurement tools: launch headless Chrome, open a page, run
// JavaScript in it, close it. No Puppeteer here; Playwright is installed in another repo, not this one.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

const CHROME = process.env.CHROME_BIN || 'C:/Users/Yash/AppData/Local/ms-playwright/chromium-1255/chrome-win64/chrome.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Chrome writes the port it chose (we pass 0) into <profile>/DevToolsActivePort, so nothing has to be free here.
export async function openBrowser({ width = 1280, height = 800, dpr = 1 } = {}) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pokeio-cdp-'));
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
  ws.on('message', raw => {
    const m = JSON.parse(raw);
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
  await page('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false });

  const evaluate = async expression => {
    const r = await page('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };

  return {
    evaluate,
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
        // Windows can still hold the profile for a moment; it is in the temp directory either way.
      }
    },
  };
}
