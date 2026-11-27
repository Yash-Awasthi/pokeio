# Frame budget

`tools/frame-budget.mjs` answers one question: on this machine, in this browser, does one frame with 30 entities in view, their sprites, a stream of attack effects and the world HUD fit in 16 ms?

It boots the real static server, opens the real page in headless Chrome, and then drives the shipped `Renderer` from `public/js/render.js` on the real `#game` canvas, against the real `World` from `shared/sim.js` and the real `data/game.json` and `public/sprites`. Nothing is mocked except the scene layout and the effect stream, which are described below.

## Run

```
node tools/frame-budget.mjs          # printed summary
node tools/frame-budget.mjs --json   # same numbers as JSON
```

The last line of the printed summary is stable enough to quote:

```
FRAME-BUDGET entities=<n> p50_ms=<x> p95_ms=<y> max_ms=<z> target_ms=16 verdict=<PASS|FAIL> margin_ms=<m> sprites=<s> frames=<f>
```

`p50_ms`, `p95_ms` and `max_ms` are per-frame main-thread CPU for the renderer's per-frame work (`addFx` stream plus `Renderer.draw`), not the rAF interval. The tool also prints draw-only percentiles and the observed rAF interval.

## Scene

- 30 players: the player at the centre of the viewport and 29 bots on a 6x5 grid around it, with a small walk cycle so the sprite bob, dust and feet interpolation run. All 30 are inside the visible rectangle, and the tool refuses to print a verdict if the scene does not cover all 30.
- 24 orbs inside the same viewport.
- Two attack effects per frame (120 per second), cycling the kinds the server really sends: melee, beam, aoe, quake, self, boom, dmg, ko, catch, pop, roll, splash, rustle, lvl, evo. Each goes through `renderer.addFx(...)` with the same fields `shared/world/combat.js` sends, so particle bursts, hurt flashes, attack animations and shake all fire.
- Sprites: the tool waits for every unique sprite (front, back, shiny, plus the party tail forms) to load before timing, and reports how many are cached and loaded. The 147 count is that preloaded set, not 147 entities.
- The world map, towns, biome tiles, day/night sky and minimap are the real ones from the seeded `World`.

## Result

Scope of the measurement: **draw+fx cost of 30 entities in the real Renderer on a harness loop, HUD excluded, no live game loop.**

Measured on this machine, 2026-11-26, headless Chrome for Testing 159, 1280x800 CSS px at dpr 1, 360 timed frames:

| what                        | p50     | p95     | max     |
| --------------------------- | ------- | ------- | ------- |
| `Renderer.draw` only        | 4.7 ms  | 6.31 ms | 11.3 ms |
| `addFx` stream + `draw`     | 4.75 ms | 6.4 ms  | 11.4 ms |
| one `addFx` call            | 0.1 ms  | 0.2 ms  | -       |
| rAF interval, frame drawn   | 33.3 ms | 50 ms   | 66.7 ms |
| rAF interval, nothing drawn | 16.7 ms | 16.7 ms | -       |

Scene: 30/30 players inside the viewport, 24 orbs inside the viewport, 147 distinct sprites cached and loaded, 726 particles live at the last frame.

Stable summary line from that run:

```
FRAME-BUDGET entities=30 p50_ms=4.75 p95_ms=6.4 max_ms=11.4 target_ms=16 verdict=PASS margin_ms=9.6 sprites=147 frames=360
```

Verdict on that scope: PASS. The renderer's per-frame main-thread work at p95 is 6.4 ms, 9.6 ms under the 16 ms target, and even the slowest of 360 frames (11.4 ms) stayed under target. This is not a claim that the game's frame holds 16 ms: the DOM HUD is not in the number and the game's own loop does not run on this worktree (see the HUD note). Percentiles move a little between runs: an earlier run of the same tool measured draw p50 4.6, p95 7.4, max 12.7 (frame p95 7.5). Read the p95 as roughly 6 to 8 ms, not a fixed number.

The rAF interval needs its own sentence, because it does not agree with the draw number. With nothing drawn the same tab ticks at 16.7 ms, so the frame clock is 60 Hz; with this scene drawn it delivers one frame every 33.3 ms. That gap is not main-thread JavaScript (4.7 ms): headless Chrome runs with `--disable-gpu`, so a 1.0 MP canvas is software-rastered and the compositor misses every other vsync. These interval rows describe this harness tab, not a live game frame. Whether a real GPU-backed browser holds 60 Hz for this scene is not measured here.

## What the number includes and excludes

Includes: the per-frame JavaScript of `Renderer.draw` plus the `addFx` work for the effect stream, on the main thread, with the real canvas 2D context, the real tile map, the real sprite blits, the real particle system, the real attack animations and the real minimap draw inside `Renderer.draw`. It also includes the walk-cycle bookkeeping and the snapshot-to-viewport transform that `draw` performs every frame.

Excludes, and this is the honest gap:

- **The DOM HUD.** `#hud` is updated by `main.js`, not by the renderer, and the tool does not run that code. This number therefore is not a full frame on the real page; it is the renderer's share of it. See the HUD note below.
- **The simulation tick.** `World.tick` and snapshot creation are not timed; the snapshot is built once and the entity positions are nudged per frame.
- **Chrome raster, compositing and the display scanout.** Headless Chrome with `--disable-gpu` records canvas commands on the main thread; the actual pixel work happens off the timed section. The measured number is the main-thread cost that competes with input, simulation and HUD, which is the cost a 16 ms budget is about.
- **The network.** All data, sprites and modules come from a local server and are already loaded before timing.
- **Timer resolution.** `performance.now()` in a non-isolated page is clamped to 0.1 ms, so small percentiles carry that granularity.

## HUD note

The DOM HUD is not in the number, and on this worktree it cannot be: there is no live game loop to time.

`public/js/main.js:718` at HEAD (worktree line 735, inside `hud()`) does

```
$('#dodgeBtn').lastChild.style.height = `${Math.min(1, me.dcd / me.dmax) * 100}%`;
```

The last child of `#dodgeBtn` in `public/index.html` is a text node, so `.style` is undefined and the call throws

```
Uncaught TypeError: Cannot set properties of undefined (setting 'height')
```

`loop()` throws after its first draw, before `requestAnimationFrame(loop)` reschedules, so `window.__pokeio.frames` stays 1: the real page renders exactly one in-game frame and stops. The tool drives `#offlineBtn` anyway and prints the observed frame count and this error, because that is the only path that would include the HUD. It does not convert that single frame into a frame time.

`main.js` is the owner's file and is not edited by this unit. Consequence for the plan row: the row asks for frame time "with sprites, effects and HUD"; this measurement covers the real renderer's draw plus effects with sprites, HUD excluded, on a harness loop. The HUD share of the frame is unmeasured, so the row's HUD clause is not proven by this evidence, and no number here should be quoted as "the game holds 16 ms".

## Method details

- Frames: 24 warm-up frames (sprite crop boxes, image decode, camera settle), then 360 timed frames, one per `requestAnimationFrame`.
- Percentiles use linear interpolation between the two closest samples, `p = (n - 1) * q`.
- The start screen's attract loop is stopped before measuring (its next `requestAnimationFrame` call is stubbed once, which ends its chain) so two full-scene draws do not share the tab.
- The camera is the real one: it lerps to the player on the first frames and then stays put, as it would in a fight where the player stands still.
- The scene is deterministic (fixed world seed, fixed entity grid, cyclic effect kinds), so reruns compare like with like. Absolute numbers still depend on the machine and on Chrome's scheduling; quote the p95, not the fastest frame.
