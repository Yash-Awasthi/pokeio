// The floor is a promise: package.json says which Node runs this, CI tests that Node, and the source avoids
// APIs that only exist above it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const FLOOR = 20;

test('package.json declares the Node floor', () => {
  assert.ok(pkg.engines?.node, 'engines.node is set');
  assert.equal(pkg.engines.node.replace(/\s/g, ''), `>=${FLOOR}`, 'engines.node is the floor this repo tests');
});

test('CI runs on the floor and on a current release', () => {
  const ci = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  assert.match(ci, new RegExp(`'${FLOOR}\\.x'`), `the matrix includes node ${FLOOR}.x`);
  assert.equal(/node-version: \$\{\{ matrix\.node \}\}/.test(ci), true, 'the setup-node step uses the matrix');
});

test('no source file uses an API newer than the floor', () => {
  // Node 22+ only, or never present at the floor.
  const banned = ['Object.groupBy', 'Map.groupBy', 'Array.fromAsync', 'toSorted(', 'toReversed(', 'Promise.withResolvers', 'AbortSignal.any'];
  const files = [];
  for (const dir of ['shared', 'server', 'tools', 'test']) {
    for (const f of fs.readdirSync(path.join(ROOT, dir), { recursive: true })) {
      const p = path.join(ROOT, dir, String(f));
      // The scanner's own source names every banned API, so it is not scanned.
      if (/\.(mjs|js)$/.test(p) && fs.statSync(p).isFile() && !p.endsWith('runtime.test.mjs')) files.push(p);
    }
  }
  files.push(path.join(ROOT, 'server.mjs'));
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    for (const api of banned) assert.equal(src.includes(api), false, `${path.relative(ROOT, f)} uses ${api}`);
  }
  assert.ok(files.length > 20, `scanned ${files.length} files`);
});
