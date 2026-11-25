# Screenshots

Baseline captures for the M5.4 interface-craft pass: the client as it renders today, before any UI change. The
"after" set will be shot with the same tool and the same viewports so the two sets compare pixel for pixel.

## Reproduce

```
source /c/GITHUB/.fleet/env.sh
/c/GITHUB/.fleet/lock.sh pokeio 1200 /c/GITHUB/.fleet/slot.sh cpu 12 1200 node tools/shots.mjs
```

`tools/shots.mjs` boots the real `server.mjs` on `PORT=0`, reads its `READY <port>` line, drives the page with
headless Chrome (Playwright's cached Chrome for Testing, `$CHROME_BIN`) over raw CDP, starts an offline
free-for-all by clicking `#offlineBtn`, waits for `window.__pokeio.playableMs` and a non-zero sprite count (30 s
cap), and writes the PNGs with `Page.captureScreenshot`. Each in-game shot reloads at its own viewport so the
canvas is never resized under an existing frame. The capture code sits in `tools/shots.mjs` because
`tools/browser.mjs` exposes only `goto`/`evaluate`/`close` and no `Page.captureScreenshot`, and that file is
read-only for this unit.

## Shots

| File                          | Viewport | dpr | Bytes   | What it is for                                                                    |
| ----------------------------- | -------- | --- | ------- | --------------------------------------------------------------------------------- |
| `before/start.png`            | 1280x800 | 1   | 437,359 | Start screen: logo, menu panel, partner picker, mode buttons.                     |
| `before/game.png`             | 1280x800 | 1   | 67,950  | Offline free-for-all in play: world, sprites, HUD, quests, minimap.               |
| `before/game-360.png`         | 360x640  | 1   | 99,721  | The same run at phone portrait width, where the HUD covers most of the play area. |
| `before/mobile-landscape.png` | 844x390  | 1   | 45,113  | The same run at phone landscape, the tightest vertical room for the HUD.          |

## Check

The tool verifies every file after writing it and fails the run on a mismatch:

- PNG signature `89504e47 0d0a1a0a` is present and the IHDR width/height equal the requested viewport.
- The file is at least 20 KB, so it is not a failed or empty capture.
- The inflated IDAT stream holds more than 8 distinct byte values; a single-colour frame leaves one or two.

Current run, all four `ok`: 1280x800 / 1280x800 / 360x640 / 844x390, colour type 2 (RGB), 8-bit, 256 distinct
byte values each.

## State of the build these were taken from

Captured on `b7fbf9c` plus the owner's uncommitted work in `public/`. One defect shows up in every in-game shot:
`hud()` in `public/js/main.js` writes `$('#dodgeBtn').lastChild.style.height`, but that element's last child is
the whitespace text node after `<div class="cd">`, so the first in-game frame throws
`TypeError: Cannot set properties of undefined (setting 'height')` and `requestAnimationFrame(loop)` never runs
again (`window.__pokeio.frames` stays at 1). The same line is in `HEAD:public/js/main.js` at line 718, so this is
not new. `public/js/main.js` is outside this unit, so the shots are what the build really draws: one frame, taken
at each viewport. Re-shoot this set once the loop survives its first frame, and keep both sets.
