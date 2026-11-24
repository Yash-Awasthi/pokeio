// How much has a player downloaded before the menu is usable? Follows the shell's stylesheet and module graph,
// resolving every import the browser would fetch, and prints bytes and request counts per tree.
// Sprites are deliberately not part of this: they are requested lazily, one per Pokémon that is actually drawn.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function pageWeight(root = ROOT) {
  const seen = new Map(),
    missing = [];
  const read = url => {
    // Same mapping as the static handler: "/" and "/js/…" live under public/, /shared/ and /data/ at the root.
    const rel = url === '/' ? 'public/index.html' : /^\/(shared|data)\//.test(url) ? url.slice(1) : `public${url}`;
    const file = path.join(root, rel);
    return fs.existsSync(file) && fs.statSync(file).isFile() ? fs.readFileSync(file, 'utf8') : null;
  };
  const visit = url => {
    if (seen.has(url)) return;
    const here = url.slice(0, url.lastIndexOf('/') + 1);
    const src = read(url);
    if (src === null) {
      missing.push(url);
      return;
    }
    seen.set(url, Buffer.byteLength(src));
    // import ... from '...', export ... from '...', and dynamic import('...')
    for (const m of src.matchAll(/(?:^|\n)\s*(?:import|export)[^'"]*from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      const spec = m[1] || m[2];
      if (!spec || (!spec.startsWith('.') && !spec.startsWith('/'))) continue; // no bare specifiers in this client
      visit(path.posix.normalize(spec.startsWith('/') ? spec : here + spec));
    }
  };

  visit('/');
  visit('/css/app.css');
  visit('/js/main.js');
  const total = [...seen.values()].reduce((a, b) => a + b, 0);
  // What actually crosses the wire: the handler gzips text on the way out.
  let wire = 0;
  for (const url of seen.keys()) {
    const src = read(url);
    wire += /^(?:\/|\.css$|\.js$|\.html$)/.test(url) ? zlib.gzipSync(src ?? '', { level: 6 }).length : Buffer.byteLength(src ?? '');
  }
  return {
    files: seen,
    missing,
    bytes: total,
    wire,
    count: seen.size,
    // The menu is playable from the shell plus the module graph; no sprite, cry or data fetch is on that path.
    biggest: [...seen.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5),
  };
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  const w = pageWeight();
  console.log(`first screen: ${w.count} requests, ${(w.bytes / 1024).toFixed(1)} KiB raw, ${(w.wire / 1024).toFixed(1)} KiB gzipped`);
  for (const [f, n] of w.biggest) console.log(`  ${(n / 1024).toFixed(1).padStart(7)} KiB  ${f}`);
  if (w.missing.length) {
    console.error('missing:', w.missing);
    process.exit(1);
  }
}
