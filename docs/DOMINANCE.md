# Dominant strategies

Measured with `node tools/dominance.mjs` on 2026-11-26, seed 20261126, level 20,
100 seeded repetitions per pair, each played from both sides (600 games, 453
mirrored starters). The source is `data/game.json`; draws are excluded from n.

## Method

Three scripted play styles drive the real `World` only through the public client
surface: `addPlayer`/`place`, then `setInput` every tick. The built-in `think` is
parked, so each policy owns movement, aim and move choice. Both sides use the same
species in a match; only the policy differs. Each pair plays both orientations at
the same seed. Matches cap at 1800 ticks (60 s), below the 75 s legendary spawn.
Rates are wins / decided with a Wilson 95% interval (z = 1.96).

- `melee-chase`: close to contact and use the strongest short-range move.
- `ranged-kite`: hold 240-420 px, strafe, use the strongest long-range move.
- `orb-farm`: race levels on orbs; retreat and shoot only when the foe is close.

Position A is the left slot. It won 223/451 decided games, rate 0.494, 95% CI
[0.449, 0.540], so the position check passes.

## Result

| strategy    | wins |   n | win rate | 95% CI         | median ticks | median final level |
| ----------- | ---: | --: | -------: | -------------- | -----------: | -----------------: |
| orb-farm    |  193 | 264 |    0.731 | [0.675, 0.781] |          407 |                 23 |
| ranged-kite |  166 | 275 |    0.604 | [0.545, 0.660] |        332.5 |                 22 |
| melee-chase |   92 | 363 |    0.253 | [0.211, 0.301] |          186 |                 20 |

Median ticks cover all of a strategy's games, draws included.

Pair outcomes (a wins / b wins / draws): melee vs ranged 54/133/13, melee vs farm
38/138/24, ranged vs farm 33/55/112. The two kiting styles draw 56% of their games,
so that head-to-head rests on 88 decided games. Every strategy clears the 200
decided-game minimum overall.

## Verdict

Orb-farm and ranged-kite are dominant: both intervals exclude 0.5, and the position
check passes. Melee-chase is dominated. No change was made to `shared/rules.js`.

Why they stay: this is bot-level play, and none of the three policies uses the dodge
roll, the game's main anti-projectile tool. Orb-farm's edge is its level lead (median
23 vs 20), which comes from orb XP in `shared/world/progression.js` (`lvlChunk`) and
the growth table in `data/game.json`. Ranged-kite's edge is projectile speed and
1.1 s lifetime in `shared/world/combat.js` (`shoot`) against equal move speed; KIND
in `shared/rules.js` is an AI engagement hint, not the hit range. Melee's only gap
closer is the 0.12 s dash in `shared/world/movement.js`. `shared/rules.js` has no
XP, orb, range or speed lever; its only lever that reaches the level lead is
`calcStat` level scaling, which would rebalance every species and invalidate
`docs/BALANCE.md`. The targeted fixes are an owner decision: lower duel orb XP,
add a melee gap closer, or teach bots to dodge.

Reproduce with the command above; the sweep is deterministic for this seed.
