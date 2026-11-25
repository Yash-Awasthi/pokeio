// Publish a replay under public/replays and print the link a friend can open in the browser.
// Usage: node tools/publish-replay.mjs <replay.json> [baseUrl] [outDir]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { decodeReplay } from '../shared/replay-player.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_BASE = 'http://localhost:3000';
export const DEFAULT_OUT = path.join(ROOT, 'public', 'replays');

export function slug(file) {
  const base = path
    .basename(file)
    .replace(/\.json$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'replay';
}

export function link(baseUrl, name) {
  return `${baseUrl.replace(/\/+$/, '')}/replay.html?r=/replays/${name}.json`;
}

// The viewer can only play what the format accepts, so a bad file fails here instead of in a friend's tab.
export function publish(file, baseUrl = DEFAULT_BASE, outDir = DEFAULT_OUT) {
  const text = fs.readFileSync(file, 'utf8');
  decodeReplay(text);
  const name = slug(file);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, `${name}.json`), text);
  return link(baseUrl, name);
}

const invoked = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invoked) {
  const [file, baseUrl = DEFAULT_BASE, outDir = DEFAULT_OUT] = process.argv.slice(2);
  if (!file) {
    console.error('usage: node tools/publish-replay.mjs <replay.json> [baseUrl] [outDir]');
    process.exit(1);
  }
  try {
    console.log(publish(file, baseUrl, outDir));
  } catch (e) {
    console.error(`publish failed: ${e.message}`);
    process.exit(1);
  }
}
