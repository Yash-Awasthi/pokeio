# Runbook

Operator notes for a PokeIO LAN server on Windows. Each symptom lists what the console or browser shows, what the code is actually doing, and the first thing to try. Most entries need only a command or a Windows setting; the seat cap in section 6 is a constant in server.mjs.

## 1. Server will not start

**Symptom**
`npm start` prints one or two lines and returns to the prompt. The server never listens.

**What you see**
No `PokeIO running (Free-for-all):` or `(Battle Royale)` banner, no `LAN:` line and no `READY <port>` line. On an old runtime the only output is:

```
PokeIO needs Node 20 or newer (this is <version>).
```

and the exit code is 1.

**What it means**
server.mjs reads the Node major version first and stops there if it is under 20, before any data, sprites or socket work. The port is never opened, so a browser on any machine gets a connection refused page and the server log stays empty. A current Node that still exits this early is failing on the data load instead - see section 2.

**First action**
Confirm the Node version is 20 or newer; install a newer Node if not. If the version is fine, go to section 2 and read the `PokeIO cannot start:` line.

## 2. Data missing

**Symptom**
`npm start` exits 1 before the port opens, naming the data file in the first line.

**What you see**

```
PokeIO cannot start: C:\GITHUB\yash-awasthi\pokeio\data\game.json is missing.
Run `npm run fetch` to download the game data from PokeAPI (one time, a few minutes), then start again.
```

Two variants name the same file with a different reason:

```
PokeIO cannot start: <ABS DATA path> is not valid JSON (<e.message>).
PokeIO cannot start: <ABS DATA path> cannot be read (<e.message>).
```

The default path is `data/game.json`; the `DATA` environment variable overrides it.

**What it means**
loadData() reads and parses the data set before `server.listen()`. A missing file (`ENOENT`) reports `is missing`, a `SyntaxError` reports `is not valid JSON`, anything else reports `cannot be read`. The exit happens in all three cases, so the process never reaches the tick interval. `data/game.json` is git-ignored and downloaded, not shipped, so a fresh clone has no data until the fetch has run.

**First action**
Run `npm run fetch` once (a few minutes), then `npm start`. If `DATA` points somewhere else, check that path holds valid JSON from the same fetch.

## 3. Sprites 404

**Symptom**
Pokemon appear as placeholders, and the browser network panel shows 404 for `/sprites/<id>.png`.

**What you see**
One warning at boot, never an error:

```
PokeIO: <have>/<want> sprites in <SPRITES> - run `npm run fetch` to complete the set (the game still runs, with placeholders).
```

The console text uses an em dash there; it is shown as a hyphen here.

In the browser, a request for `/sprites/<id>.png` (served from `public/sprites/`) returns HTTP 404.

**What it means**
checkSprites() counts `.png` files in the sprite directory and compares them with the number of distinct species ids. It is a `console.warn` only: boot continues, the port opens, and the client draws a placeholder wherever a sprite file is absent. A partial sprite set is a cosmetic gap, not an outage; the game is still playable.

**First action**
Run `npm run fetch` to complete the set, then reload the page. Treat the boot warning as the count to aim for: `have` should reach `want`.

## 4. Players cannot join on LAN

**Symptom**
Other devices on the same Wi-Fi cannot open the game, or a connected player is dropped straight after the start screen.

**What you see**
The boot banner lists one `LAN:` line per non-internal IPv4 address:

```
PokeIO running (Free-for-all):
  this PC:  http://localhost:<port>
  LAN:      http://<ip>:<port>
READY <port>
```

`/join` returns the same list as JSON, `{ urls: [...] }`. A dropped socket closes with code 1008 and reason `Rate limit: 60 messages/s`.

**What it means**
The `LAN:` lines and the `/join` body are built from the same `os.networkInterfaces()` list, filtered to non-internal IPv4. Only devices on the same Wi-Fi can reach those addresses, and a VPN or a hypervisor adapter adds an address that other machines cannot route to, so one printed line can be the wrong one. The 1008 close is a different cause entirely: server/room.mjs allows `RATE = 60` messages per second with `BURST = 90`, and a client that exceeds that is cut off regardless of free seats.

**First action**
On the other device, open the `LAN:` address that belongs to the physical Wi-Fi adapter. List them with `curl http://localhost:3000/join` and try each. If the socket dies with 1008 instead, the cause is the client's send rate, not room capacity.

## 5. Firewall blocked

**Symptom**
`http://localhost:<port>` works on the host, but the same page will not load from another device.

**What you see**
The browser on the other device waits and then reports a timeout or an unreachable host. The server console shows no connection attempt, no join line and no chat line.

**What it means**
Windows Defender Firewall is dropping inbound TCP to node.exe on the private network profile, so the request never reaches the server and nothing is logged. The README states the expected answer: allow Node.js on private networks.

**First action**
In Windows Defender Firewall, allow Node.js on Private networks. No code change and no restart of anything else.

## 6. Server full

**Symptom**
A new player is disconnected immediately after picking a starter, while everyone already in the room keeps playing.

**What you see**
The socket closes with code 1013 and reason `Server full`. The server console prints no join line for that player.

**What it means**
server/room.mjs refuses the join when the room has no seats left, with `MAX = 30` set in server.mjs. The README puts it plainly: the 31st player is refused with code `1013` and reason `Server full`. Spectator joins are refused the same way with 1013 `Server full`: viewers are capped at `max`, and the combined client plus viewer count is capped at `max * 2`. Bots are not the cause - fillBots trims them as humans join.

**First action**
Free a seat by having a player leave. A spectator refused with 1013 means the viewer cap is full even when player seats remain.

## 7. Tick falls behind

**Symptom**
Movement stutters, snapshots arrive late, and the host machine is busy while the room is full.

**What you see**
Run `node tools/bench-tick.mjs 30 600`. It prints:

```
clients 30  ticks 600  total <n> ms
CPU per tick <x> ms (<p>% of the 50 ms server tick)
wire per tick <x> KiB (<x> KiB/client)
players <n> orbs <n> view 1800
deflate level 1: <x> KiB -> <x> KiB per tick, <x> KiB/client, <x> ms of extra CPU
```

One measurement from this machine:

```
clients 30  ticks 600  total 3092 ms
CPU per tick 5.153 ms (10.3% of the 50 ms server tick)
wire per tick 268.0 KiB (8.93 KiB/client)
players 326 orbs 6038 view 1800
deflate level 1: 277.0 KiB -> 50.8 KiB per tick, 1.69 KiB/client, 3.70 ms of extra CPU
```

Timings vary with machine load: watch the shape of the CPU number, and treat the wire number as the stable one.

**What it means**
server.mjs sets `TICK = 50` and drives the room with `setInterval(..., TICK)`, so the real tick interval on the server is 50 ms; the bench uses that same tick. Measured CPU per tick has to be compared with that 50 ms: work above 50 ms per tick cannot keep up with the loop. Snapshots and compression are the two costs that move the number. The room sends what one client can see inside `VIEW = 1800` world units either way, so at 30 players the raw wire is about 8.9 KiB per client per tick and the shipped `perMessageDeflate` level 1 payload is about 1.7 KiB; the compression costs ~3.7 ms of the tick.

**First action**
Record the `CPU per tick` line before and after any change, and treat 50 ms as the ceiling. `npm test` covers the per-tick budgets declared in shared/sim.js.

## Environment variables

| Variable  | Effect                                                     |
| --------- | ---------------------------------------------------------- |
| `MODE`    | `br` runs Battle Royale; anything else is free-for-all.    |
| `TEAMS`   | `1` splits the room into two sides with friendly fire off. |
| `BOTS`    | Bot population target; bots yield seats as humans join.    |
| `DAILY`   | `1` runs today's daily challenge from the UTC date.        |
| `QUIET`   | `1` runs the room in explore mode.                         |
| `PORT`    | Listen port; default 3000.                                 |
| `DATA`    | Path to the data set; default `data/game.json`.            |
| `SPRITES` | Path to the sprite directory; default `public/sprites`.    |

## Commands used here

| Command                            | Purpose                                             |
| ---------------------------------- | --------------------------------------------------- |
| `npm start`                        | Start the LAN server.                               |
| `npm run fetch`                    | Download data, sprites and cries from PokeAPI.      |
| `npm test`                         | Run the suite, including the limit tests.           |
| `node tools/bench-tick.mjs 30 600` | Measure CPU and wire cost of one full room tick.    |
| `curl http://localhost:3000/join`  | Print the join URLs derived from the LAN addresses. |
