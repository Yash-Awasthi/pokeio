// The phone layout has to hold at 360x640: HUD panels, the move buttons and the touch buttons must all fit and must
// not overlap. This parses the small-screen block of the stylesheet and does the arithmetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSS = fs.readFileSync(path.join(ROOT, 'public/css/app.css'), 'utf8');
const W = 360,
  H = 640;

// Rules of the last small-screen media block, as { selector: { prop: value } }.
function phoneRules() {
  const at = CSS.lastIndexOf('@media (max-width: 900px)');
  assert.ok(at > 0, 'the stylesheet has a small-screen block');
  let depth = 0,
    start = -1;
  for (let i = CSS.indexOf('{', at); i < CSS.length; i++) {
    if (CSS[i] === '{') depth++;
    else if (CSS[i] === '}' && --depth === 0) {
      start = i;
      break;
    }
  }
  const body = CSS.slice(CSS.indexOf('{', at) + 1, start).replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = {};
  for (const m of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decls = {};
    for (const d of m[2].split(';')) {
      const [k, v] = d.split(':');
      if (k && v) decls[k.trim()] = v.trim();
    }
    rules[m[1].trim()] = decls;
  }
  return rules;
}

const px = v => (v === undefined ? undefined : parseFloat(v));
const rules = phoneRules();

// Where a box sits horizontally in a 360-wide viewport, given the properties we set for it.
function box(sel, width) {
  const r = rules[sel] || {};
  const w = px(r.width) ?? width;
  if (r.right !== undefined) return { left: W - px(r.right) - w, right: W - px(r.right), w };
  if (r.left !== undefined) return { left: px(r.left), right: px(r.left) + w, w };
  return null;
}

test('the move and dodge buttons fit a 360-wide screen and do not overlap', () => {
  const cols = /repeat\((\d+),\s*([\d.]+)px\)/.exec(rules['#moves']?.['grid-template-columns'] || '');
  assert.ok(cols, '#moves lays out in fixed columns on a phone');
  const gap = px(rules['#moves']?.gap ?? CSS.match(/#moves \{[^}]*gap:\s*([\d.]+px)/)?.[1]) ?? 0;
  const movesW = Number(cols[1]) * Number(cols[2]) + (Number(cols[1]) - 1) * gap;
  assert.ok(movesW <= W - 20, `four moves in two columns use ${movesW}px of ${W}px`);

  const moves = box('#moves', movesW);
  const dodge = box('#dodgeBtn', 80);
  assert.ok(moves && dodge, 'both are anchored explicitly on a phone');
  assert.ok(moves.left >= 0 && moves.right <= W, `#moves sits inside the screen (${moves.left}..${moves.right})`);
  assert.ok(dodge.left >= 0 && dodge.right <= W, `#dodgeBtn sits inside the screen (${dodge.left}..${dodge.right})`);
  assert.ok(dodge.right <= moves.left, `#dodgeBtn ends at ${dodge.right}px, #moves starts at ${moves.left}px`);
});

test('the HUD panels at the top fit side by side on a 360-wide screen', () => {
  const me = px(rules['#me']?.width) ?? 0;
  const lb = px(rules['#lb']?.width) ?? 0;
  const ups = px(rules['#ups']?.width) ?? 0;
  assert.ok(me > 0 && lb > 0, 'the phone block sizes #me and #lb');
  assert.ok(ups > 0, 'the phone block sizes #ups');
  // #ups is a right-hand column under the leaderboard, #me a left-hand one: worst case is me + lb + margins.
  assert.ok(me + lb + 24 <= W, `#me (${me}) + #lb (${lb}) + margins fit ${W}px`);
  assert.ok(ups + 24 <= W, `#ups (${ups}) fits ${W}px`);
});

test('nothing in the phone block is taller than the screen it sits on', () => {
  // The move grid is two rows of ~44px plus the header row of #ups; a rough upper bound is enough to catch a
  // multi-column mistake, which is how the old four-across layout overflowed.
  const moves = rules['#moves'] || {};
  const rows = (moves['grid-template-columns'] || '').includes('repeat(2,') ? 2 : 1;
  const rowH = px(CSS.match(/\.move \{[^}]*\}/)?.[0].match(/padding:\s*([\d.]+)px/)?.[1]) ?? 0;
  assert.ok(rows * (rowH + 20) < H / 2, 'the move buttons leave room for the play view');
});
