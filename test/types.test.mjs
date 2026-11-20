// The types are the gate: `tsc --checkJs` over shared/ must stay clean, including the World mixin chain.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');

test('shared/ type-checks under tsc --checkJs', { skip: !fs.existsSync(tsc) && 'typescript is not installed' }, () => {
  const out = execFileSync(process.execPath, [tsc, '-p', path.join(ROOT, 'tsconfig.json')], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(out.trim(), '', 'tsc printed errors');
});

test('every World group is in the mixin chain and no method name is duplicated', async () => {
  const { World } = await import('../shared/sim.js');
  const seen = new Map();
  for (let proto = World.prototype; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === 'constructor') continue;
      assert.equal(seen.has(name), false, `${name} is defined twice (${seen.get(name)} and ${proto.constructor?.name})`);
      seen.set(name, proto.constructor?.name);
    }
  }
  const groups = ['core', 'movement', 'combat', 'ai', 'progression', 'snapshot'];
  const src = fs.readFileSync(path.join(ROOT, 'shared/sim.js'), 'utf8');
  for (const g of groups) assert.match(src, new RegExp(`World${g[0].toUpperCase()}${g.slice(1)}`), `${g} mixin is wired`);
  assert.ok(seen.size > 100, `saw ${seen.size} methods on World`);
  assert.ok(Object.hasOwn(World.prototype, 'step') || seen.has('step'), 'the prototype chain still holds the movement layer');
});
