// The static handler on its own: no sockets, no world, just paths in and bytes out.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { makeStaticHandler, MIME } from '../server/static.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function get(handler, url, headers = {}) {
  return new Promise(resolve => {
    const res = {
      status: 0,
      headers: {},
      body: '',
      writeHead(code, headers = {}) {
        this.status = code;
        this.headers = headers;
        return this;
      },
      end(body) {
        this.body = body ?? '';
        resolve(this);
      },
    };
    handler({ url, headers }, res);
  });
}

test('serves the shell, the client scripts and shared modules with the right types', async () => {
  const handler = makeStaticHandler({ root: ROOT });
  const index = await get(handler, '/');
  assert.equal(index.status, 200);
  assert.equal(index.headers['Content-Type'], 'text/html');
  assert.match(String(index.body), /<html/i);

  const net = await get(handler, '/js/net.js');
  assert.equal(net.status, 200);
  assert.equal(net.headers['Content-Type'], 'text/javascript');

  const sim = await get(handler, '/shared/sim.js');
  assert.equal(sim.status, 200);
  assert.equal(sim.headers['Content-Type'], 'text/javascript');

  assert.equal(MIME['.json'], 'application/json');
});

test('a missing file is 404 and a path outside the served trees is refused', async () => {
  const handler = makeStaticHandler({ root: ROOT });
  const missing = await get(handler, '/definitely-not-here.js');
  assert.equal(missing.status, 404);

  // Everything below resolves outside public/shared/data, by traversal or by an odd encoding.
  for (const url of ['/../package.json', '/shared/../../package.json', '/%2e%2e/package.json', '/..%2fpackage.json']) {
    const r = await get(handler, url);
    assert.notEqual(r.status, 200, `${url} must not be served`);
  }
});

test('the data set is served only when it was fetched', async () => {
  const handler = makeStaticHandler({ root: ROOT });
  const r = await get(handler, '/data/game.json');
  if (fs.existsSync(path.join(ROOT, 'data/game.json'))) {
    assert.equal(r.status, 200);
    assert.equal(r.headers['Content-Type'], 'application/json');
  } else {
    assert.equal(r.status, 404, 'without `npm run fetch` the data route is a plain 404');
  }
});

test('the stylesheet is a file of its own and every screen uses the one canvas setup path', async () => {
  const handler = makeStaticHandler({ root: ROOT });
  const index = await get(handler, '/');
  assert.equal(index.body.includes('<style'), false, 'no inline style block is left in the shell');
  assert.match(String(index.body), /<link rel="stylesheet" href="\/css\/app\.css" \/>/);

  const css = await get(handler, '/css/app.css');
  assert.equal(css.status, 200);
  assert.equal(css.headers['Content-Type'], 'text/css');
  assert.match(String(css.body), /\.picker/);

  const canvas = await get(handler, '/js/canvas.js');
  assert.equal(canvas.status, 200);
  assert.equal(canvas.headers['Content-Type'], 'text/javascript');
  assert.match(String(canvas.body), /export function setupCanvas/);

  // Nothing rolls the device-pixel sizing by hand any more: screens go through setupCanvas.
  for (const [file, needle] of [
    ['public/js/render.js', 'setupCanvas(this.c'],
    ['public/js/render.js', 'setupCanvas(canvas'],
    ['public/js/main.js', "setupCanvas($('#worldCanvas')"],
  ]) {
    assert.ok(fs.readFileSync(path.join(ROOT, file), 'utf8').includes(needle), `${file} uses ${needle}`);
  }
  for (const dir of ['public/js', 'shared', 'server']) {
    for (const f of fs.readdirSync(path.join(ROOT, dir)).filter(n => /\.m?js$/.test(n))) {
      const src = fs.readFileSync(path.join(ROOT, dir, f), 'utf8');
      const dprSizing = /\.(?:width|height)\s*=\s*[^;]*(?:this\.dpr|devicePixelRatio)/.test(src);
      assert.equal(dprSizing, false, `${dir}/${f} sizes its own canvas with the DPR`);
    }
  }
});

test('text is gzipped for clients that ask, and untouched for those that do not', async () => {
  const handler = makeStaticHandler({ root: ROOT });
  const plain = await get(handler, '/js/render.js');
  assert.equal(plain.headers['Content-Encoding'], undefined);
  assert.ok(plain.body.length > 1024, 'render.js is big enough to be worth compressing');

  const zipped = await get(handler, '/js/render.js', { 'accept-encoding': 'gzip, deflate, br' });
  assert.equal(zipped.status, 200);
  assert.equal(zipped.headers['Content-Encoding'], 'gzip');
  assert.equal(zipped.headers.Vary, 'Accept-Encoding');
  assert.ok(zipped.body.length < plain.body.length / 2, 'gz(gzip) must actually shrink a source file');
  assert.equal(zlib.gunzipSync(zipped.body).toString(), String(plain.body), 'the decompressed bytes are identical');

  // A png is already compressed and must go out as-is.
  if (fs.existsSync(path.join(ROOT, 'public/items/potion.png'))) {
    const png = await get(handler, '/items/potion.png', { 'accept-encoding': 'gzip' });
    assert.equal(png.headers['Content-Encoding'], undefined);
  }
});
