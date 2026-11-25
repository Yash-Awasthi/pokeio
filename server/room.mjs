import { tableLine } from '../shared/daily.js';

// One snapshot, serialised once. Every entity becomes a string a single time; a client's message is then just a
// filter over references plus a join, so a full room costs one serialisation per entity, not one per client.
export function encodeSnapshot(snap, view = VIEW) {
  const items = list => list.map(o => ({ o, s: JSON.stringify(o) }));
  const p = items(snap.p),
    pr = items(snap.pr),
    z = items(snap.z),
    fx = items(snap.fx);
  // Same keys and the same undefined-dropping as JSON.stringify of an object, so `br: undefined` never leaks as
  // the literal string "undefined".
  const meta = JSON.stringify({ t: snap.t, n: snap.n, br: snap.br, day: snap.day, sky: snap.sky }).slice(1, -1);
  const join = (list, keep) => {
    let out = '[';
    let first = true;
    for (const it of list) {
      if (!keep(it.o)) continue;
      out += first ? it.s : ',' + it.s;
      first = false;
    }
    return out + ']';
  };
  return {
    // `near` is the same rule the loop always used: world-wide feeds and bosses are always sent.
    for: (me, orbs, mine) => {
      // Interest rule: an entity is sent when it is inside the +/-view square around this client's camera (or its own
      // player, or always-sent: bosses, and anything with no position such as world feeds). Infinity sends all.
      const near = o => o.x === undefined || (Math.abs(o.x - me.x) < view && Math.abs(o.y - me.y) < view);
      return (
        `{"t":"s","c":{${meta},"p":${join(p, q => (!q.w && !q.np) || q.b || near(q))},"pr":${join(pr, near)},"z":${join(z, near)},"fx":${join(fx, f => f.k === 'feed' || near(f))}}` +
        orbs +
        `,"me":${JSON.stringify(mine)}}`
      );
    },
  };
}

// The union of a run of orb deltas: an id added and then removed in the window lands in `r`, the other way round
// in `a`, so a client that applies the result to its Map ends in the authoritative state.
export function unionDeltas(entries) {
  const add = new Map(),
    del = new Set();
  for (const e of entries) {
    for (const o of e.a) {
      add.set(o.id, o);
      del.delete(o.id);
    }
    for (const id of e.r) {
      add.delete(id);
      del.add(id);
    }
  }
  return { a: [...add.values()], r: [...del] };
}

// One room: the authoritative world plus the sockets attached to it. No http, no timers, no process exit —
// the caller decides when to tick, so a test can drive a room with fake sockets.

export const VIEW = 1800; // how far a client can see, in world units
export const RATE = 60; // messages per second a client may send
export const BURST = 90; // …and the burst allowed before it is cut off

// Client intent is untrusted: only finite numbers inside the ranges the simulation expects reach the world.
const num = (v, lo, hi, d = 0) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

export function cleanOpts(o) {
  return { mastery: Math.max(0, Math.min(5, o?.mastery | 0)), shiny: !!o?.shiny };
}

export function intent(m) {
  if (!Number.isFinite(m.ix) || !Number.isFinite(m.iy) || !Number.isFinite(m.aim)) return null;
  return {
    ix: num(m.ix, -1, 1),
    iy: num(m.iy, -1, 1),
    aim: num(m.aim, -7, 7),
    ad: num(m.ad, 0, 2000, 250),
    use: Number.isInteger(m.use) && m.use >= 0 && m.use < 4 ? m.use : -1,
    dodge: m.dodge === true,
    throw: m.throw === true,
  };
}

const REWARDS = new Set(['balls', 'candy', 'item', 'exp']);

export function createRoom({ world, mode = 'ffa', max = 30, bots = 20, view = VIEW, now = Date.now, log = console, daily = false }) {
  const clients = new Map(); // socket → player entity
  const viewers = new Map(); // socket → { name, x, y }: a spectator has no entity, only a camera
  const stats = { rejectedInput: 0, rejectedMessage: 0, handlerErrors: 0 };
  let tableAt = -Infinity; // the first tick posts the daily table, then at most every 30 s
  // Orb deltas are one-shot, so a client that misses a snapshot would lose those orbs for good. Two guards: every
  // snapshot repeats the union of the last ORB_SEND ticks (a single drop is repaired by the next message), and the
  // last ORB_KEEP ticks are kept so a client that lost a run of them can ask for the range it missed.
  const ORB_SEND = 2; // ticks of deltas repeated on every snapshot
  const ORB_KEEP = 40; // ticks kept for a catch-up request: 2 s at the 20 Hz tick
  const orbRing = [];
  let tickNo = 0;
  const world_towns = world.towns;

  // One schema per message type: anything that fails it is dropped and counted, never thrown.
  const SCHEMAS = {
    learn: m => Number.isInteger(m.slot) && m.slot >= 0 && m.slot < 4,
    up: m => Number.isInteger(m.i) && m.i >= 0 && m.i <= 5,
    swap: (m, p) => Number.isInteger(m.i) && m.i >= 0 && m.i < p.party.length,
    fly: m => Number.isInteger(m.town) && m.town >= 0 && m.town < world_towns.length,
    reward: m => REWARDS.has(m.kind),
    challenge: m => Number.isInteger(m.id) && m.id > 0 && Number.isInteger(m.badges) && m.badges >= 0 && m.badges <= 8,
    respawn: m => typeof m.sp === 'string' && m.sp.length > 0 && m.sp.length <= 40,
    chat: m => typeof m.s === 'string',
  };

  const rejectMessage = why => {
    const n = ++stats.rejectedMessage;
    if (n <= 3 || n % 100 === 0) log.warn(`dropped ${why} (${n} total)`);
  };

  const open = ws => ws.readyState === 1;

  // Answer a client that missed snapshots: the union of the ticks it names, or the whole orb set if they are older
  // than the ring. `n` tells the client how far the answer reaches.
  function orbReply(from) {
    const first = orbRing.length ? orbRing[0].n : 1;
    if (from < first) return { t: 'orbs', all: [...world.orbs.values()], n: tickNo };
    const d = unionDeltas(orbRing.filter(e => e.n >= from));
    return { t: 'orbs', a: d.a, r: d.r, n: tickNo };
  }
  // Chat, joins and leaves reach everyone, spectators included: they are watching the same room.
  const broadcast = msg => {
    const s = JSON.stringify(msg);
    for (const ws of [...clients.keys(), ...viewers.keys()]) if (open(ws)) ws.send(s);
  };

  const ACTIONS = {
    learn: (m, p) => world.learnMove(p, m.slot),
    up: (m, p) => world.upgrade(p, m.i),
    swap: (m, p) => world.swapTo(p, m.i),
    fly: (m, p) => world.fly(p, m.town),
    reward: (m, p) => world.reward(p, m.kind),
    challenge: (m, p) => world.challenge(p, m.id, m.badges),
    respawn: (m, p) => world.respawn(p, m.sp, cleanOpts(m.opts)),
    chat: (m, p) => {
      const s = m.s.trim().slice(0, 120),
        at = now();
      if (s && at - (p.chatAt || 0) > 700) {
        p.chatAt = at;
        broadcast({ t: 'chat', n: p.name, s });
      }
    },
  };

  // The leader a spectator watches: highest level, then most exp, then the lowest id so the camera never flickers.
  function leader() {
    let best = null;
    for (const q of world.players.values()) {
      if (q.wild || q.npc || q.dead) continue;
      if (!best || q.l > best.l || (q.l === best.l && (q.e || 0) > (best.e || 0)) || (q.l === best.l && (q.e || 0) === (best.e || 0) && q.id < best.id)) best = q;
    }
    return best;
  }

  // Keep the bot population at `bots`, never more than the room has seats for.
  function fillBots() {
    const list = [...world.players.values()].filter(p => p.bot && !p.wild && !p.npc);
    const want = Math.max(0, Math.min(bots, max - clients.size));
    if (list.length < want) world.addBots(want - list.length);
    for (const b of list.slice(want)) world.removePlayer(b.id);
  }

  function handleClose(ws) {
    const v = viewers.get(ws);
    if (v) {
      viewers.delete(ws);
      broadcast({ t: 'chat', s: `${v.name} stopped watching.` });
      log.log(`- ${v.name} (watching)`);
      return;
    }
    const p = clients.get(ws);
    if (!p) return;
    clients.delete(ws);
    world.removePlayer(p.id);
    // Final words for a socket the room is closing itself, then a clean close code.
    if (open(ws)) {
      ws.send(JSON.stringify({ t: 'bye', s: 'Disconnected.' }));
      ws.close(1000, 'Bye');
    }
    broadcast({ t: 'leave', id: p.id, name: p.name });
    broadcast({ t: 'chat', s: `${p.name} left.` });
    log.log(`- ${p.name} (${p.id})`);
    fillBots();
  }

  function handle(ws, raw) {
    let m;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    const p = clients.get(ws);
    const v = viewers.get(ws);
    if (m.t === 'join' && !p && !v) {
      const name =
        String(m.name || '')
          .replace(/[^\p{L}\p{N} _.'-]/gu, '')
          .trim()
          .slice(0, 16) || 'Trainer';
      // A spectator gets no entity: it watches the leader and never takes a seat in the world.
      if (m.spectate === true) {
        if (viewers.size >= max) return ws.close(1013, 'Server full');
        const at = leader() || { x: 0, y: 0 };
        viewers.set(ws, { name, x: at.x, y: at.y });
        ws.send(JSON.stringify({ t: 'init', id: 0, seed: world.seed, mode, orbs: [...world.orbs.values()], spectate: true }));
        broadcast({ t: 'chat', s: `${name} is watching.` });
        log.log(`+ ${name} (watching)`);
        return;
      }
      if (clients.size >= max) return ws.close(1013, 'Server full');
      const pl = world.addPlayer(name, String(m.sp), { opts: cleanOpts(m.opts) });
      clients.set(ws, pl);
      ws.send(JSON.stringify({ t: 'init', id: pl.id, seed: world.seed, mode, orbs: [...world.orbs.values()] }));
      broadcast({ t: 'chat', s: `${name} joined the battle!` });
      log.log(`+ ${name} (${pl.id})`);
      fillBots();
    } else if (v) {
      // A spectator may talk and nothing else: there is no entity to move, learn, upgrade or respawn.
      if (m.t === 'chat' && typeof m.s === 'string') ACTIONS.chat(m, v);
      return;
    } else if (!p) {
      return;
    } else if (m.t === 'orbs') {
      if (!Number.isInteger(m.from) || m.from < 0) rejectMessage('malformed orbs');
      else if (open(ws)) ws.send(JSON.stringify(orbReply(m.from)));
    } else if (m.t === 'in') {
      const i = intent(m);
      if (i) world.setInput(p, i);
      else {
        const n = ++stats.rejectedInput;
        if (n <= 3 || n % 100 === 0) log.warn(`dropped malformed input (${n} total)`);
      }
    } else if (typeof m.t !== 'string' || !Object.hasOwn(SCHEMAS, m.t)) {
      rejectMessage(`unknown message type ${String(m.t).slice(0, 20)}`);
    } else if (SCHEMAS[m.t](m, p)) {
      ACTIONS[m.t](m, p);
    } else {
      rejectMessage(`malformed ${m.t}`);
    }
  }

  // Wire one socket: seat check, a token bucket, then the handler. A handler bug must not kill the room.
  function attach(ws) {
    if (clients.size + viewers.size >= max * 2) return ws.close(1013, 'Server full');
    let tokens = BURST,
      last = now();
    const withinRate = () => {
      const at = now();
      tokens = Math.min(BURST, tokens + ((at - last) * RATE) / 1000);
      last = at;
      return --tokens >= 0;
    };
    ws.on('message', raw => {
      if (!withinRate()) return ws.close(1008, `Rate limit: ${RATE} messages/s`);
      try {
        handle(ws, raw);
      } catch (e) {
        const n = ++stats.handlerErrors;
        if (n <= 3 || n % 100 === 0) log.warn(`message handler threw ${String(e && e.message).slice(0, 120)} (${n} total)`);
      }
    });
    ws.on('close', () => handleClose(ws));
  }

  // One tick: advance, serialise each entity once, then hand every client the slice it can see.
  function tick(dt) {
    world.tick(dt);
    // A daily room posts the table into the game log every 30 s: that is the shared leaderboard, no extra protocol.
    if (daily && now() - tableAt > 30000) {
      tableAt = now();
      const rows = [...world.players.values()].filter(q => !q.wild && !q.npc).map(q => ({ id: q.id, name: q.name, l: q.l, e: q.e }));
      broadcast({ t: 'chat', s: tableLine(rows) });
    }
    orbRing.push({ n: ++tickNo, a: world.added, r: world.removed });
    if (orbRing.length > ORB_KEEP) orbRing.shift();
    const d = unionDeltas(orbRing.slice(-ORB_SEND));
    const snap = world.snapshot();
    snap.n = tickNo;
    const orbs = `,"oa":${JSON.stringify(d.a)},"or":${JSON.stringify(d.r)}`,
      enc = encodeSnapshot(snap, view);
    for (const [ws, me] of clients) {
      if (!open(ws)) continue;
      ws.send(enc.for(me, orbs, world.mine(me)));
    }
    if (viewers.size) {
      const at = leader();
      for (const [ws, v] of viewers) {
        if (!open(ws)) continue;
        if (at) {
          v.x = at.x;
          v.y = at.y;
        }
        ws.send(enc.for(v, orbs, null));
      }
    }
    world.flush();
  }

  return { world, clients, viewers, stats, max, attach, handle, handleClose, fillBots, broadcast, tick, leader };
}
