# PokéIO

A slither.io-style Pokémon battle game in the browser. It includes every Pokémon form (megas, Gigantamax and regional forms) and every move. Sprites use the FireRed/LeafGreen style.

This is a private, non-commercial fan project. It is not affiliated with Nintendo, Game Freak or The Pokémon Company. Pokémon names, sprites and cries belong to them.

**No game assets are redistributed in this repository.** `data/game.json`, `public/sprites`, `public/items` and `public/cries` are git-ignored; `npm run fetch` downloads them from [PokéAPI](https://pokeapi.co) (BSD 3-Clause) to your own machine, and `data/MANIFEST.json` records the source URLs and checksums. The code is MIT-licensed (see `LICENSE`), the fan-project and trademark statement is in `NOTICE`, and nothing here is sold, hosted for profit or monetised.

---

## 📸 Screenshots

<a href="docs/screenshots/showcase.jpg"><img src="docs/screenshots/showcase.jpg" width="100%" alt="PokeIO starter selection, journey log, battle gameplay and world map"></a>

---

## Setup

Node 20 or newer (declared in `package.json` `engines`; the server refuses to boot on anything older and CI runs the floor).

```
npm install
npm run fetch   # downloads data + sprites from PokeAPI (one time, a few minutes)
npm start
```

Open `http://localhost:3000`. Step-by-step Windows instructions, the measured fresh-clone timings and the known state of this build are in [`docs/SETUP.md`](docs/SETUP.md).

## LAN battle

Run `npm start` on one PC. The server prints a `LAN:` address. Other players on the same Wi-Fi open that address and pick **LAN Battle**.

**Watch** on the start screen joins the same room as a spectator: no Pokémon, no input, and the camera follows the current leader (highest level, then most exp) until another player takes the lead. Spectators do not use a player slot and get the same chat and snapshots; they can talk but cannot move, upgrade, learn a move or respawn anything.

If Windows Firewall asks, allow Node.js on private networks.

This is a LAN-only deployment; `docs/HOSTING.md` states what a public host would have to re-check first.

Bots fill empty slots, and the server holds up to 30 players. Environment variables:
- `MODE=br npm start` runs Battle Royale instead of free-for-all.
- `TEAMS=1 npm start` splits a room into two sides with friendly fire off.
- `BOTS=0 npm start` turns bots off.
- `DAILY=1 npm start` runs today's daily challenge: the world seed and the starter set come from the UTC date, so every server on a given day is the same world, and the room posts the live table into the game log every 30 s.
- `QUIET=1 npm start` runs the room in explore mode: no trainer can be knocked out and wilds ignore players until they strike first (the same toggle is in **Options → Explore mode** for offline play).
- `PORT` changes the port.

Limits the server enforces on every connection:
- A client may send at most 60 messages per second (bursts of 90 are allowed). Further messages
  close the socket with code `1008` and reason `Rate limit: 60 messages/s`.
- Chat lines are cut to 120 characters and throttled to one per 700 ms.
- A malformed or out-of-range message is dropped and counted, never applied; the 31st player is
  refused with code `1013` and reason `Server full`.

## Daily challenge

**Daily challenge** on the start screen plays the same world as everyone else today. The seed is an FNV-1a hash of `pokeio:YYYY-MM-DD` over the UTC date, and the starter pick is limited to the three species that seed draws from the regional starters. `DAILY=1 npm start` serves that same world to a LAN room and prints the table — `Daily 2026-11-24: 1. Red Lv12 · 2. Green Lv9` — into the game log every 30 s. Two people on two machines therefore play the same map with the same starters and can compare level and exp directly.

## Controls

| Action | Key |
| --- | --- |
| Move | Your Pokémon steers toward the mouse in any direction. WASD/arrows override. `F` toggles mouse steering. |
| Aim | Mouse. The foe nearest your cursor is soft-locked (red ring) and gets every attack. |
| Moves | `1`-`4`, left click (move 1), right click (move 2), Space (move 3), `E` (move 4) |
| Gamepad | Left stick moves (analog, 0.2 dead zone), right stick aims, A/B/X/Y fire moves 1-4, RT/LT fire moves 1-2, RB dodges, LB throws. Release the right stick and the aim falls back to the nearest foe. |
| Touch | Drag anywhere to steer (a stick ring appears under your thumb). A quick tap picks the target nearest the tapped spot and locks the attacks on it; tap again to change targets. The four move buttons, DODGE and THROW work as buttons. Laid out for a 360×640 phone. |
| Dodge roll | `Q` (gamepad RB, or the DODGE button). Brief invulnerability. |
| Stat upgrades | `5`-`0` = HP/Atk/Def/SpA/SpD/Spe, or click the panel |
| Throw Poké Ball | `C` (gamepad LB) |
| Swap party Pokémon | `R`, or click a party slot |
| World map | `O` |
| Info | `I` or Tab shows stats, ability, size and evolutions |
| Learn a new move | `Shift+1-4` to replace a move, `X` to skip |
| Mute | `M` |
| Chat (LAN) | `Enter` |

On phones, drag anywhere to move and tap the move buttons. Aiming is automatic.

## Mechanics

- **Sizes** come from each Pokémon's real height (compressed so giants stay playable). Weight sets how far hits knock you back.
- **Abilities**: each Pokémon gets its real ability, 192 abilities have game effects, covering 94% of forms (Blaze, Levitate, Static, Intimidate, Huge Power, Drought...).
- **Move types**: every move plays as one of these archetypes:
  - Melee: claw, punch, bite, kick, horn or tackle
  - Shot or volley
  - Beam
  - Sky strike
  - Hazard zone
  - Burst or quake
  - Shield
  - Weather aura
  - Self-buff
- **Stats**:
  - Every level gives 1 upgrade point (15 ranks per stat, +4% each).
  - Each spawn rolls random IVs and one of the 25 natures.
  - Growth rate matters: Fast growers level quicker than Slow ones from the same orbs.
- **Body**:
  - Light Pokémon accelerate and turn faster and recharge their dodge sooner.
  - Heavy Pokémon resist knockback and hit harder with contact moves.
  - Tiny Pokémon evade up to 15% of aimed attacks.
- **Cooldowns** scale with power and PP: Tackle is about 1 s, Hyper Beam about 3.5 s.
- **Spawns**: bots and wild Pokémon start from stage-1 species. They match a human's level (±3) and evolution stage, and 1 in 25 is one stage up or down, never more.
- **Fairness**: a single hit deals at most 35% of max HP. You get 3 s of spawn protection, and bots ignore much weaker trainers unless provoked.

## World and progression

- **World:** a new random world every game, Minecraft-style.
  - 6000×6000 tiles (192,000 px across), generated in 64×64 chunks as you explore.
  - 25 regions on a shuffled 5×5 grid, linked by bridges over sea channels.
  - Each region has its real towns plus about 22 procedural villages, connected by roads.
  - Orbs, wild Pokémon and bots spawn around players and recycle when far away.
  - Fly: click any town you have visited on the world map (`O`).
  - The main series: Kanto, Johto, Hoenn, Sinnoh, Unova, Kalos, Alola, Galar and Paldea.
  - Side games and DLC: Hisui, Orange Islands, Sevii Islands, Orre, Fiore, Almia, Oblivia, Ransei, Isle of Armor, Crown Tundra, Kitakami, Blueberry Academy, Pasio, Lental, Ferrum and Decolore Islands.
  - Each region has its own mix of biomes: route, forest, hills, city, beach, islands, volcano, snowfield with slippery ice, marsh, cave and haunted grounds.
  - Towns have Pokémon Centers that heal your party.
  - Wild Pokémon are natives of their region and biome, including regional forms in Alola, Galar and Paldea. Legendary raid bosses reward everyone who fought them.
- **Foraging:** running through grass, surfing, or bumping into trees can drop berries and Rare Candy, or ambush you with a low-level wild Pokémon.
- **Catching:**
  - Throw balls at wild Pokémon, or at other trainers' Pokémon (you get a copy; they keep theirs). The target needs at least 5% HP.
  - Your party of 3 trails behind you and fires support shots. Swapping is instant, and a teammate steps in when your active Pokémon faints.
- **Profile:**
  - You start with 29 starters. Catching a Pokémon unlocks its line.
  - More catches of a line raise its mastery, which means stronger starting moves. 10 catches unlock its shiny.
  - The Pokédex tracks species seen and caught, by region.
- **Modes:**
  - Free-for-all.
  - Battle Royale: a shrinking zone, no respawns, spectate after death, and automatic new rounds.
  - Team battle: two sides, RED and BLUE. You join the side with fewer members (ties to RED), friendly fire is off for every source of damage, and the side score is the sum of its members — level, knockouts and players still standing — shown under your ability line. `TEAMS=1 npm start` puts a LAN room in the same mode; the rules live in `shared/rules.js`.
- **Combat extras:**
  - Combos: wet + Electric, wet + Ice freezes, exploiting a disabled target, and chain hits.
  - Kill streaks give an EXP bonus and put a bounty on you.
  - Held items: 14 to find on the map.

## Leagues

- **Gyms:** every region has its real gym leaders, or its boss challenges for side regions: Orange League, Orre colosseums, Hisui Nobles, Ransei warlords and so on.
  - Walk up to a leader and press `G`. The battle is real time against their type-themed team of 3, scaled to your level and ending with their ace. Other players can crash the fight.
- **Leagues:** each region's league (Elite Four, then the Champion, fought back to back) opens once you hold that region's badges.
- **Journey screen (`J`):** every region's anime arc or game, its badges and its league titles.

## Atmosphere and extras

- **Day/night:** a 6-minute day. Nights are dark with light around Pokémon and towns, Ghost and Dark moves get 1.2x, and more Ghost and Dark types spawn.
- **Regional weather:** rain, harsh sun, sandstorm, snow and fog. Each changes per region every 1-2.5 minutes, boosts matching types, and has on-screen effects.
- **Cries:** real Pokémon cries (`npm run fetch` downloads them) on spawn, swap, evolution and catch.
- **Quests:** 3 rotating objectives that pay out Poké Balls, Rare Candy, held items or EXP.
- **Area signs:** FireRed-style popups for each region, town and biome.
- **Title screen:** a live world with bots fighting behind the menu.
- **Pause and options:** `Esc` pauses offline play. You can set music and SFX volume, particle quality, screen shake and name tags.
- **Death screen:** a summary of the run.

## Tests

```
npm test
```

The suite is deterministic: the simulation draws every random choice from a seed (`shared/rng.js`), so a replay is just `{seed, players, input log, tick length}` and `test/determinism.test.mjs` proves that a JSON round trip replays to the same snapshot hash.

Alongside it: `npm run typecheck` (`tsc` with `checkJs` over `shared/`), `npm run lint:syntax`, `npm run format:check`, and a longer message fuzz with `FUZZ_MS=10000 npm test`.

## Code layout

- `shared/sim.js` — the `World` class (state, tick loop) plus the module boundaries.
- `shared/world/` — `util.js` (constants and helpers), then `core`, `movement`, `combat`, `ai`, `progression`, `snapshot`. Each exports a mixin class (`WorldCore`, `WorldMovement`, …) and `sim.js` extends one chain of them, so a method can be read on its own without hunting a 2,000-line file and `tsc` sees every method.
- `shared/rng.js` — the seeded PRNG; `shared/replay.js` — the replay format.
- `server.mjs` — wiring only: data load, sprites check, the room, the tick interval, graceful stop.
- `server/static.mjs` — the file handler (serves `public/`, `shared/`, `data/`; refuses anything else).
- `server/room.mjs` — one room: sockets, the message gate, snapshots. No http and no timers, so a test drives it with fake sockets.
- `public/index.html` — the shell: markup and a script tag, no style and no script body. `public/css/app.css` holds the styles, `public/js/` the client modules.
- `public/js/canvas.js` — the one place a canvas is sized for the device and given a context; the game view and the world map both go through it.
- `tools/bench-tick.mjs` — CPU and bytes for one room tick. `tools/load-report.mjs` — what the first screen costs to download.

## Limits

The server is meant to run on a volunteer LAN machine, so every budget below is enforced in code and covered by a test.

| Limit | Value | Where |
| --- | --- | --- |
| Players per room | 30, then close code 1013 `Server full` | `server.mjs` (`MAX`) |
| Messages per client | 60/s, burst 90, then close code 1008 | `server.mjs` (token bucket) |
| Chat line | 120 characters, 700 ms between lines | `server.mjs` |
| Projectiles | 1200 per tick (further shots are dropped) | `shared/sim.js` (`BUDGET.proj`) |
| Strikes / zones | 200 / 120 | `shared/sim.js` (`BUDGET.strike`, `BUDGET.zone`) |
| Effects per snapshot | 600 (oldest dropped) | `shared/sim.js` (`BUDGET.fx`) |

Entity budget: `BUDGET` in `shared/sim.js` is the per-tick ceiling for projectiles, strikes, zones and snapshot effects. A burst of inputs cannot exceed it, and `test/limits.test.mjs` fires 5000 shots and 30 players' worth of volleys to prove the caps hold.

## Performance

`node tools/bench-tick.mjs [clients] [ticks]` measures one full room tick (30 fake clients, real world, real encoding) and prints CPU per tick, bytes on the wire, the `VIEW` distance and what compression costs. Measured on this repo's machine with 30 clients, 326 players, ~6,000 orbs and `VIEW = 1800`:

| | CPU per tick | Wire per tick |
| --- | --- | --- |
| one room tick, entities serialised once | 5.15 ms | 268 KiB |
| plus `perMessageDeflate` level 1 (shipped) | 8.9 ms | 51 KiB |

Ticks are every 50 ms (20 Hz); a full 30-player room measured p50 6.43 ms per tick, about 13% of the budget, and 9.7 KiB/s per client (about 292 KiB/s total) over ten minutes. See `docs/LOAD.md` for the method, the wire totals and the measured degradation point. Interest: a client is sent the wilds, projectiles, zones and effects inside the 1800-unit square around its camera (`createRoom({ view })` sets the radius, `Infinity` sends the world); trainers, bosses, its own player, anything without a position and the orb add/remove deltas are always sent, the deltas being world-wide. `node tools/bench-tick.mjs 30 600` prints the trade on one client: 12 of 328 entities kept, 10.33 KiB with the view against 83.60 KiB with no radius (-88%), so the room average is 8.93 KiB per client per tick before compression and 1.69 KiB after; the ~3.7 ms of extra CPU per tick is the deflate, not the filter. Orbs survive a dropped snapshot: every snapshot repeats the last two ticks of orb deltas and a client whose tick numbers jump asks for the range it missed (`{t:"orbs", from}`), which the room replays from a 2 s ring or answers with the whole set. That costs 0.18 KiB per client in the same bench (273.3 KiB per tick against 268.0 before). Compression is worth it because Wi-Fi, not the CPU, is what chokes first in a room.

`node tools/load-report.mjs` follows the shell's stylesheet and module graph and prints the first screen: **26 requests, 274 KiB raw, 89 KiB gzipped**. Nothing else is on that path — no sprite, cry or data file is fetched until a player joins, and sprites are requested one at a time as Pokémon are drawn. Text files are gzipped by `server/static.mjs` (cached per file version), so those 89 KiB are what actually crosses the wire.

Time to playable is measured in the browser: the client marks `performance.measure('pokeio:playable')` when the first frame with a live player is drawn and logs `[pokeio] playable in N ms with M sprites loaded`; the same numbers are on `window.__pokeio` (`playableMs`, `frames`, `sprites`).
