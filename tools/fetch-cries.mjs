// Downloads each species' latest cry (OGG) from the PokeAPI cries repo into public/cries/{dex id}.ogg.
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public/cries');
const MANIFEST = path.join(ROOT, 'data/MANIFEST.json');
const URLS = 'https://raw.githubusercontent.com/PokeAPI/cries/main/cries/pokemon/latest/';
const ids = Array.from({ length: 1025 }, (_, i) => i + 1);

// Write through a temp file and rename: a killed run never leaves a half-written cry behind.
async function atomic(file, buf) {
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, buf);
  await fs.rename(tmp, file);
}

await fs.mkdir(OUT, { recursive: true });
let i = 0,
  ok = 0,
  calls = 0;
await Promise.all(
  Array.from({ length: 10 }, async () => {
    while (i < ids.length) {
      const id = ids[i++],
        file = path.join(OUT, `${id}.ogg`);
      try {
        if ((await fs.stat(file)).size > 0) {
          ok++;
          continue;
        }
      } catch {}
      calls++;
      const r = await fetch(URLS + `${id}.ogg`).catch(() => null);
      if (r?.ok) {
        await atomic(file, Buffer.from(await r.arrayBuffer()));
        ok++;
      }
    }
  }),
);

// Record the cry set in the manifest fetch-data.mjs wrote, so one file names every source and checksum.
const h = crypto.createHash('sha256');
let count = 0;
for (const name of (await fs.readdir(OUT)).filter(n => n.endsWith('.ogg')).sort()) {
  const st = await fs.stat(path.join(OUT, name));
  h.update(`${name}\t${st.size}\n`);
  count++;
}
const manifest = JSON.parse(await fs.readFile(MANIFEST, 'utf8').catch(() => '{}'));
manifest.generated = new Date().toISOString();
manifest.sources ??= { cries: URLS + '{id}.ogg' };
manifest.sources.cries = URLS + '{id}.ogg';
manifest.cries = { dir: 'public/cries', count, sha256: h.digest('hex') };
await atomic(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
console.log(`cries: ${ok}/${ids.length}`);
console.log(`network: ${calls} calls`);
