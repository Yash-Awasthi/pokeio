# Input latency

## Why

Click-to-turn had no measured number. The client turns from the pointer events that `public/js/input.js` binds, and the aim is computed in `input.read()`. At HEAD the loop that consumes that aim dies on its first in-game frame, so this note measures the input path itself and says exactly what that excludes.

## The game loop is dead at HEAD

`public/js/main.js:718` (HEAD) does:

```js
$('#dodgeBtn').lastChild.style.height = `${Math.min(1, me.dcd / me.dmax) * 100}%`;
```

The last child of `#dodgeBtn` in `public/index.html` is a text node, so the assignment throws `Uncaught TypeError: Cannot set properties of undefined (setting 'height')` inside `hud()`. That aborts `loop()` before its `requestAnimationFrame(loop)` call, and `window.__pokeio.frames` stays 1. No frame reads the input, so a "next frame" figure cannot be measured today. `main.js` is the owner's file and was not edited.

## Method

Command: `node tools/latency.mjs`

- Real static server: `node server.mjs`, `PORT=0` (the OS picks a free port), default `DATA`, `BOTS=0`. The tool waits for the `READY` line.
- Headless Chrome from `$CHROME_BIN` via `tools/browser.mjs`, viewport 1280x800 CSS px, dpr 1.
- Real page: the tool opens `/`, so `public/js/main.js` boots. It then imports `/js/input.js` and `/js/render.js` and constructs `new Input($('#game'), [])` and `new Renderer($('#game'), $('#mini'), data)` on the same canvas, with the camera fixed on a player at (5000, 5000). The player list is empty, so no soft lock-on can take the aim.
- 30 trials, each with a fresh world target 12 degrees apart at radius 200. Each trial moves the pointer to the opposite side, reads the baseline aim, dispatches a full mouse click sequence at the target (pointermove, mousemove, pointerdown, mousedown, pointerup, mouseup), and reads the aim again immediately, in the same task.
- One click sequence takes less than Chrome's 0.1 ms clock resolution, so each trial times 200 sequences for the handler and 200 `input.read()` calls for the aim, then divides. The figures are per-operation means.
- `handler` is `performance.now()` around the dispatches; `read` is `performance.now()` around `input.read()`; `resolve` is their sum.
- Control: 5 trials dispatch pointerdown/mousedown at a new point with no pointermove, and check that the aim does not change.

## Results

| Metric        | p50    | p95    | max    |
| ------------- | ------ | ------ | ------ |
| handler (ms)  | 0.0363 | 0.0538 | 0.1020 |
| aim read (ms) | 0.0055 | 0.0126 | 0.0305 |
| resolve (ms)  | 0.0420 | 0.0657 | 0.1135 |

- Aim changed on the event in 30 of 30 trials.
- Worst aim error against the requested angle: 5.03e-3 rad, about one pixel at radius 200 because client coordinates are rounded.
- Pointerdown with no pointermove: aim unchanged in 5 of 5 control trials.

## What the number includes and excludes

Includes: the synchronous DOM dispatch through the canvas listeners bound by `main.js` and by the tool's own `Input`, the state update in `input.js`, and, in `resolve`, the aim computation in `input.read()` (screen-to-world through the camera, `atan2`, and the soft lock-on scan over an empty list).

Excludes:

- The render frame. No game-loop frame reads the input at HEAD, so this number does not include the wait for a frame.
- Server RTT and the network; this is a client-side number only.
- The server's 50 ms tick, so the room-visible turn is later than this.
- The browser compositor and display scanout, so it is not time to photons.
- The OS pointer stack, drivers, and the time from a physical click to the JavaScript event. The events are synthetic DOM events.

## Caveats

- Synthetic DOM events, not real mouse hardware.
- The handler figure is a batch mean; single-event jitter below the 0.1 ms clock is not resolved.
- A bare press does not turn; `input.js` reads pointer position on `mousemove` only. A click at a new point turns because a real mouse also sends the move, and the control confirms the press on its own changes nothing.
- This tool does not replace a frame-based measurement once the loop is fixed; it deliberately measures the event path only.

## Conclusion

The input handler applies the new aim synchronously, p50 0.042 ms end to end and p95 0.066 ms (handler alone p50 0.036 ms), in all 30 trials; the in-game loop is dead at HEAD (main.js:718, `Uncaught TypeError: Cannot set properties of undefined (setting 'height')`), so "next frame" cannot be measured today and what was measured is the input handler's own latency.
