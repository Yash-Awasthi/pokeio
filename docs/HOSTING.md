# Hosting

PokeIO is supported as a LAN server. This note records what that mode assumes, what the server does not provide, and the two things the plan requires before a copy is put on the public internet. It is an operator note, not legal advice, and it does not change NOTICE or LICENSE.

## Supported mode: one private LAN

`npm start` on one machine, with players on the same Wi-Fi opening the printed `LAN:` address. That is the only configuration the project tests and supports.

- The server reads `data/game.json` and the sprites, items and cries from the host's disk and sends them to the browsers that join. On a LAN those browsers are people in the same room. On the internet they would be anonymous visitors, which is the distinction the NOTICE depends on.
- `server.listen(PORT)` uses Node's default bind, so the port is open on every interface the machine has, not only loopback. Keep the firewall rule on the private profile (see README, LAN battle) and do not forward the port from a router.
- There is no account, no password, no TLS and no per-IP limit. A seat is a display name, and the same browser can rejoin after a disconnect with a new seat.
- The limits in README ("Limits") are per socket: 30 seats, 60 messages/s with a burst of 90, and 120-character chat at 700 ms. They stop a bored client from flooding one room; they are not a defence against a determined attacker.
- The console logs joins and leaves by display name and player id, warns on dropped input, and prints the boot banner. Chat is broadcast to the room and is not written to disk. There is no other request log.

## Before a public host

The plan treats public hosting as a separate decision, not a flag (M6.2.2). Two gates come first.

### 1. Re-check the IP notice

`NOTICE` says the project is a private, non-commercial fan project, unaffiliated with Nintendo, Game Freak, Creatures Inc. and The Pokemon Company, and that no game assets are redistributed here. `LICENSE` covers the original code only and excludes the names, sprites and cries. The fetch step downloads assets to the operator's own machine, and the README describes nothing as hosted.

A public server changes that picture: it would send third-party assets to anyone who opens the page, which is redistribution rather than play among people who each fetched their own copy. Before exposing it, re-read `NOTICE` and `LICENSE`, decide whether to serve code only and let every player run `npm run fetch` locally, and take advice if the answer is not plainly private and non-commercial. `CONTRIBUTING.md` also forbids paid hosting, ads and donations, so a public instance cannot be funded that way.

### 2. Write an abuse plan

None of the following exists in this repository today. At minimum a public host needs:

- a named operator and an abuse contact, published next to the join page;
- chat and conduct rules, and moderation that can mute, kick and ban across a reconnect;
- per-IP connection and message limits in front of the server, since the built-in cap resets with each socket;
- TLS terminated at a reverse proxy, because the server itself speaks plain HTTP;
- a logging and retention decision, including what player names and addresses are kept and for how long;
- a takedown step for a rights-holder complaint.

Until both gates are done, the supported deployment is a LAN.
