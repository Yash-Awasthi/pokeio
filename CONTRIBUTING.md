# Contributing

PokeIO is a small private fan project, so contributions stay small too. This file lists the four rules that every patch has to follow, and the commands to run before sending one.

## No asset commits

`data/game.json`, `public/sprites/`, `public/items/` and `public/cries/` are git-ignored and are downloaded by `npm run fetch`; never commit them. The one committed data file is `test/fixtures/game.fixture.json`, produced by `node tools/make-fixture.mjs`. Regenerate it with that command; never hand-edit it.

## No paid services

No paid API, hosting, CI, asset store or licence may be introduced. The project runs on `npm test`, `npm run typecheck`, `npm run lint:syntax` and PokeAPI, all free. The NOTICE constraint holds: game assets are never redistributed and nothing is hosted for profit.

## Determinism

The same seed and the same input log must produce identical snapshots. Simulation code draws from the seeded RNG in `shared/`, never from `Math.random`. `test/determinism.test.mjs` is the guard: any change to `shared/sim.js` or to the snapshot format must keep it green. The wire protocol is additive - new `t` values only, never renumbered.

## One subtask, one PR

One plan checklist item is one commit and one PR. That same commit ticks the item from `- [ ]` to `- [x]` and adds exactly one `verified-here: <command> -> <result>` line. Done items are never removed.

## Before you send a patch

Run the four real commands:

    npm test
    npm run typecheck
    npm run lint:syntax
    npm run format:check

The failure in `test/quiet.test.mjs` ("a trainer cannot be knocked out in quiet mode") is pre-existing on HEAD and is not caused by your patch.
