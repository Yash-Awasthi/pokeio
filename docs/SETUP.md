# Setup on Windows

A fresh clone to a served page on Windows, using Git Bash. Node 20 or newer is
required (`package.json` `engines`, and CI runs that floor).

Tested on 2026-11-26: Windows 11 Home Single Language 10.0.26300, Git for Windows
2.55.0, Node v26.8.1, npm 11.19.0, 98 GB free on C:.

## Steps

Open Git Bash in the folder where the clone should live, then run:

```
git clone https://github.com/Yash-Awasthi/pokeio.git pokeio
cd pokeio
node -v          # must print v20 or newer
npm i
npm run fetch
npm start
```

`npm run fetch` is the long step. It downloads the PokeAPI data, sprites, items
and cries into `data/`, `public/sprites`, `public/items`, `public/cries` and a
`.cache/` folder, and writes `data/MANIFEST.json` with the source URLs and
checksums. It is safe to rerun: cached responses are reused.

`npm start` prints the addresses and then `READY <port>`:

```
PokeIO running (Free-for-all):
  this PC:  http://localhost:3000
  LAN:      http://192.168.1.2:3000
READY 3000
```

Open the `this PC` address in a browser. `PORT=0 npm start` picks a free port;
`PORT=8080 npm start` pins one. On Windows, allow Node.js on private networks if
the firewall asks, or the LAN address will not accept other machines.

## Measured timings

Same machine, same day, fresh clone at `1a27ce7`, wall clock in seconds:

| Step             | Command                      | Seconds              |
| ---------------- | ---------------------------- | -------------------- |
| Clone            | `git clone ... pokeio`       | 6                    |
| Install          | `npm i`                      | 13                   |
| Fetch            | `npm run fetch`              | 545                  |
| Start to `READY` | `PORT=0 npm start`           | 7                    |
| Page served      | `curl` of `/`                | under 1              |
| **Total**        | clone, install, fetch, start | **571 (9 min 31 s)** |

Sizes after the run: clone 9.0 MB, `node_modules` 45 MB, `data/` 872 KB,
`public/sprites` 19 MB, `public/cries` 17 MB, `public/items` 42 KB, `.cache/`
12 MB, whole directory 101 MB. Start to `READY` was 7 s on the clean run and
10 s and 19 s on two reruns, the 19 s one with a browser starting alongside. The
first start warns `1342/1351 sprites`: nine
forms have no downloaded sprite and the game shows placeholders for them. Fetch
still exits 0.

Served page, measured with `curl -o /dev/null -w '%{http_code} %{size_download}'`:

```
GET /            -> 200 8682 bytes
GET /js/main.js  -> 200 43001 bytes
GET /css/app.css -> 200 19757 bytes
```

The client files are served under `/js/` and `/css/`, not `/public/js/`;
`/public/js/main.js` answers 404.

## Verdict

**Met, narrowly.** A fresh clone plus `npm i`, `npm run fetch` and `npm start`
served the page in 571 s (9 min 31 s), under the 10 minute target. Fetch is 545 s
of that, 95% of the total, and its time depends on PokeAPI and GitHub raw speeds;
a slow network can push the step past the target on its own.

This says install, fetch and start served the page. It does not say the game
runs; see below.

## Known state of this build

The page loads and the server serves it, but the game loop stops on the first
in-game frame. `public/js/main.js:718`, inside `hud()`, runs
`$('#dodgeBtn').lastChild.style.height = ...`, and the last child of
`#dodgeBtn` is a whitespace text node, so the browser throws
`TypeError: Cannot set properties of undefined (setting 'height')`, `loop()`
never reschedules, and `window.__pokeio.frames` stays at 1. Reproduced in
headless Chrome against this fresh clone: clicking Free-for-all gave
`{"frames":1,"sprites":33}` and that exception at `main.js:718`.
