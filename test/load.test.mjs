// What a player downloads before the menu is usable: the shell, the stylesheet and the module graph.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pageWeight } from '../tools/load-report.mjs';

test('the first screen is the shell plus one module graph, and nothing else', () => {
  const w = pageWeight();
  assert.deepEqual(w.missing, [], 'every import of the menu path resolves');
  assert.ok(w.count >= 15, `expected the whole module graph, got ${w.count} files`);
  assert.ok(w.bytes > 150 * 1024, 'sanity: the client is not tiny');
  assert.ok(w.wire < w.bytes / 2, `gzip must roughly halve the transfer (${w.wire} of ${w.bytes} bytes)`);
  assert.ok(w.files.has('/css/app.css'), 'the stylesheet is a file of its own');
  assert.ok(w.files.has('/js/main.js') && w.files.has('/shared/sim.js'), 'client and shared code are both on the path');
});

test('sprites, cries and the data set are not on the menu path — they load lazily', () => {
  const w = pageWeight();
  const eager = [...w.files.keys()].filter(u => /^\/(sprites|cries|items)\/|^\/data\//.test(u));
  assert.deepEqual(eager, [], 'no sprite, cry calculation or game data is fetched before a player joins');
});
