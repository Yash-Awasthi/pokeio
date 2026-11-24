// Syntax gate: parses every source file in the tree with `node --check`, portable to Windows and Linux.
// Run with `npm run lint:syntax`. Prettier handles formatting; this handles "does it even parse".
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', '.git', '.cache', 'data', 'sprites', 'items', 'cries', 'fixtures']);

const walk = dir =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    if (SKIP.has(e.name)) return [];
    const full = path.join(dir, e.name);
    return e.isDirectory() ? walk(full) : /\.(m?js)$/.test(e.name) ? [full] : [];
  });

const files = ['server.mjs', ...walk(ROOT).map(f => path.relative(ROOT, f))].map(f => path.resolve(ROOT, f));
const failures = [];
for (const file of new Set(files)) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (e) {
    failures.push(`${path.relative(ROOT, file)}: ${String(e.stderr || e.message).split('\n')[0]}`);
  }
}

if (failures.length) {
  console.error(`syntax: ${failures.length} file(s) failed to parse`);
  for (const f of failures) console.error('  ' + f);
  process.exit(1);
}
console.log(`syntax: ${new Set(files).size} files parse`);
