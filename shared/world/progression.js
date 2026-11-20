// WorldProgression: progression methods, mixed into World by sim.js.
import { ABIL, BALLS_MAX, HELD, HELD_NAMES, MON_KEYS, SPAWN_PROT, UPGRADE_MAX, UPGRADE_STEP, WEATHER, bodySize, calcStat, clamp, cooldown, natureMul, pickAbility } from './util.js';

/** @param {new (...args: any[]) => any} Base */
export function WorldProgression(Base) {
  return class extends Base {
    reset(p, sp, lvl = 5, at = null) {
      // Legends are only offered by the client once unlocked; LAN friends are trusted not to spoof that.
      const ok = p.wild || p.npc || this.starterSet.has(sp) || (!p.bot && this.legendSet.has(sp));
      if (!ok) sp = this.pick(this.starters);
      Object.assign(p, {
        sp,
        form: this.d.species[sp].base,
        lvl,
        shiny: this.rand() < 1 / 512,
        cd: [0, 0, 0, 0],
        st: [0, 0, 0, 0, 0],
        stT: 0,
        status: null,
        statusT: 0,
        temp: null,
        dead: false,
        deadT: 0,
        pending: null,
        stun: 0,
        flash: 0,
        dash: 0,
        mh: 0,
        aggro: 0,
        aggroT: 0,
        ix: 0,
        iy: 0,
        aim: 0,
        ad: 250,
        use: -1,
        think: 0,
        killer: null,
        killerId: 0,
        wander: 0,
        vx: 0,
        vy: 0,
        kx: 0,
        ky: 0,
        face: Math.PI / 2,
        faceT: 0,
        prot: p.wild ? 0 : SPAWN_PROT,
        shield: 0,
        wx: null,
        calm: 0,
        sbT: 0,
        intT: 1,
        ffire: false,
        lastHit: 0,
        roll: 0,
        dodgeCd: 0,
        wantDodge: false,
        iv: Array.from({ length: 6 }, () => (this.rand() * 32) | 0),
        nat: (this.rand() * 25) | 0,
        up: [0, 0, 0, 0, 0, 0],
        pts: 0,
        rf: null,
        item: null,
        balls: p.bot ? 0 : 3,
        party: [],
        swapCd: 0,
        streak: 0,
        wet: 0,
        chain: { id: 0, n: 0, t: 0 },
        throwCd: 0,
        wantThrow: false,
        catching: 0,
        place: 0,
        lavaT: 0,
        rustT: 0.5,
        bump: null,
        townT: 0,
        town: null,
      });
      p.exp = this.expAt(sp, lvl);
      // Mastery (from catching this line) pre-unlocks moves from later in the learnset.
      const mastery = p.bot ? 0 : clamp(p.opts?.mastery | 0, 0, 5);
      p.moves = this.startMoves(p.form, lvl + mastery * 8);
      if (!p.bot && p.opts?.shiny) p.shiny = true;
      this.recalc(p);
      p.trail = [];
      // Humans start in their partner's home region: Charmander in Kanto, Sprigatito in Paldea.
      [p.x, p.y] = at || this.freeSpot(p, undefined, this.speciesRegion(sp));
      p.hx = p.x;
      p.hy = p.y;
    }
    // How useful a move is for this Pokémon in real-time play: damage per second shaped by STAB, its attacking stat and quirks.
    moveScore(pk, mv) {
      const m = this.d.moves[mv];
      if (!m) return 0;
      if (m.c === 'status') {
        if (m.hl > 0) return 55;
        if (m.k === 'shield') return 40;
        if (m.k === 'weather') return pk.t.includes(WEATHER[mv]) ? 45 : 15;
        const selfBoost = m.k === 'self' && m.sc.some(([, ch]) => ch > 0);
        if (selfBoost) return 35 + 8 * m.sc.reduce((s, [, ch]) => s + Math.max(0, ch), 0);
        if (['sleep', 'paralysis'].includes(m.ail)) return 40;
        if (m.ail !== 'none' || m.k === 'zone') return 30;
        return 12;
      }
      const hits = m.mh[1] > 1 ? ((m.mh[0] + m.mh[1]) / 2) * 0.75 : 1,
        phys = m.c === 'physical';
      const fit = Math.sqrt(pk.s[phys ? 1 : 3] / Math.max(1, pk.s[phys ? 3 : 1]));
      let s = (m.p || 50) * hits * (pk.t.includes(m.t) ? 1.5 : 1) * Math.min(1.4, Math.max(0.6, fit));
      if (m.dr < 0) s *= 0.9;
      if (m.dr > 0 || m.ail !== 'none' || m.fl) s *= 1.08;
      return s / cooldown(m.pp, m.p) ** 0.35;
    }
    // Score a whole moveset: needs real damage, rewards type coverage, allows at most one status move.
    setScore(pk, moves) {
      let total = 0,
        status = 0,
        dmg = 0;
      const seen = {};
      for (const mv of moves) {
        const m = this.d.moves[mv];
        let s = this.moveScore(pk, mv);
        if (m.c === 'status') {
          if (status++) s *= 0.3;
        } else {
          dmg++;
          s *= 0.85 ** (seen[m.t] || 0);
          seen[m.t] = (seen[m.t] || 0) + 1;
        }
        total += s;
      }
      return dmg ? total : total * 0.2;
    }
    bestSet(pk, pool) {
      const set = [];
      for (let k = 0; k < 4 && pool.length; k++) {
        let best = null,
          bs = -1;
        for (const mv of pool) {
          if (set.includes(mv)) continue;
          const s = this.setScore(pk, [...set, mv]);
          if (s > bs) {
            bs = s;
            best = mv;
          }
        }
        if (!best) break;
        set.push(best);
      }
      return set;
    }
    startMoves(form, lvl) {
      const pk = this.d.pokemon[form];
      const pool = [...new Set(pk.m.filter(([l]) => l <= lvl).map(([, m]) => m))].filter(m => this.d.moves[m]);
      const ms = this.bestSet(pk, pool);
      if (!ms.some(m => this.d.moves[m].c !== 'status')) {
        if (ms.length >= 4) ms.pop();
        ms.unshift('tackle');
      }
      return ms;
    }
    recalc(p) {
      const pk = this.d.pokemon[p.form],
        s = pk.s,
        old = p.mh,
        gmax = p.temp?.k === 'gmax';
      p.types = pk.t;
      p.base = s;
      p.kg = (pk.w || 100) / 10;
      p.ab = pickAbility(pk.ab);
      p.A = ABIL[p.ab] || {};
      p.kg *= p.A.heavy || 1;
      const upMul = i => 1 + p.up[i] * UPGRADE_STEP;
      p.mh = Math.round(calcStat(s[0], p.lvl, true, p.iv[0]) * upMul(0) * (p.npc ? 1.6 : 1)) * (gmax ? 2 : 1) * (p.boss ? 3 : 1);
      p.stat = [1, 2, 3, 4, 5].map(i => Math.round(calcStat(s[i], p.lvl, false, p.iv[i]) * natureMul(p.nat, i - 1) * upMul(i)));
      p.hp = old ? clamp(p.hp + p.mh - old, 1, p.mh) : p.mh;
      let r = bodySize(pk.h, p.lvl);
      if (gmax) r = Math.min(Math.max(r, bodySize(this.d.pokemon[this.d.species[p.sp].base].h, p.lvl) * 1.8) * 1.2, 130);
      p.r = r * (p.boss ? 1.3 : 1);
      p.swim = gmax || !!p.A.hover || p.types.includes('water') || p.types.includes('flying');
      if (p.A.weather) p.wx = { t: p.A.weather, time: Infinity };
      else if (p.wx?.time === Infinity) p.wx = null;
    }
    upgrade(p, i) {
      if (!(p.pts > 0) || !Number.isInteger(i) || i < 0 || i > 5 || p.up[i] >= UPGRADE_MAX) return;
      p.pts--;
      p.up[i]++;
      this.recalc(p);
      if (i === 0) p.hp = Math.min(p.mh, p.hp + p.mh * UPGRADE_STEP);
    }
    learnMove(p, slot) {
      if (!p.pending) return;
      if (Number.isInteger(slot) && slot >= 0 && slot < p.moves.length) {
        p.moves[slot] = p.pending;
        p.cd[slot] = 0;
      }
      p.pending = null;
    }
    reward(p, kind) {
      if (p.dead || p.wild) return;
      if (kind === 'balls') p.balls = Math.min(BALLS_MAX, p.balls + 4);
      else if (kind === 'candy') this.spawnOrb('rare-candy', p.x + 30, p.y);
      else if (kind === 'item') this.spawnOrb(this.pick(HELD_NAMES), p.x - 30, p.y);
      else if (kind === 'exp') this.gain(p, this.lvlChunk(p) * 12);
      else return;
      this.fx.push({ k: 'txt', id: p.id, s: 'Quest reward!' });
    }
    respawn(p, sp, opts) {
      if (!p.dead || p.deadT <= 1.5 || (this.mode === 'br' && !this.over)) return;
      p.pref = sp;
      if (opts) p.opts = opts;
      this.reset(p, sp);
    }
    // Party: the active Pokémon lives on the player object; benched ones are plain snapshots of MON_KEYS.
    pack(p) {
      if (p.temp) {
        p.temp = null;
        p.form = this.formFor(p.sp, p.rf);
        this.recalc(p);
      }
      const m = {};
      for (const k of MON_KEYS) m[k] = p[k];
      m.fainted = p.hp <= 0;
      return m;
    }
    load(p, m) {
      for (const k of MON_KEYS) p[k] = m[k];
      p.temp = null;
      p.wet = 0;
      p.chain = { id: 0, n: 0, t: 0 };
      const hp = m.hp;
      p.mh = 0;
      this.recalc(p);
      p.hp = clamp(hp, 1, p.mh);
    }
    swapTo(p, i) {
      const m = p.party[i];
      if (p.dead || p.swapCd > 0 || !m || m.fainted || p.catching > 0) return false;
      const cur = this.pack(p);
      this.load(p, m);
      p.party[i] = cur;
      p.swapCd = 1.5;
      this.fx.push({ k: 'swap', id: p.id, s: `Go! ${this.spName(p)}!` });
      return true;
    }
    pickup(p, o) {
      const k = o.k,
        S = this.d.species[p.sp],
        chunk = this.lvlChunk(p),
        I = this.held(p);
      if (HELD[k] && p.bot && p.item) return;
      this.removeOrb(o);
      if (!p.bot) this.fx.push({ k: 'pick', id: p.id, it: k });
      const boost = (p.A.pickup ? 1.2 : 1) * (I.exp || 1) * (1 + 0.1 * Math.min(p.streak, 10));
      if (k === 'e') return this.gain(p, chunk * o.v * boost);
      if (k === 'x') return this.gain(p, o.v * (I.exp || 1) * (1 + 0.1 * Math.min(p.streak, 10)));
      if (k === 'poke-ball') {
        p.balls = Math.min(BALLS_MAX, p.balls + 2);
        return;
      }
      if (HELD[k]) {
        if (p.item) {
          const a = p.face + Math.PI;
          this.spawnOrb(p.item, p.x + Math.cos(a) * (p.r + 50), p.y + Math.sin(a) * (p.r + 50));
        }
        p.item = k;
        return this.fx.push({ k: 'txt', id: p.id, s: HELD[k].n });
      }
      if (k === 'oran-berry' || k === 'sitrus-berry') {
        p.hp = Math.min(p.mh, p.hp + p.mh * (k === 'oran-berry' ? 0.25 : 0.5));
        return;
      }
      if (k === 'lum-berry') {
        p.status = null;
        p.st = p.st.map(s => Math.max(0, s));
        return;
      }
      if (k === 'rare-candy') return p.lvl < 100 && this.gain(p, this.expAt(p.sp, p.lvl + 1) - p.exp);
      if (k === 'mega' || k === 'dmax') {
        const forms = k === 'mega' ? S.mega : [S.gmax || p.form];
        if (!p.temp && forms.length) {
          p.temp = { k: k === 'mega' ? 'mega' : 'gmax', t: k === 'mega' ? 30 : 20 };
          p.form = this.pick(forms);
          this.recalc(p);
          this.fx.push({ k: 'form', id: p.id, s: `${this.label(p)} ${k === 'mega' ? 'Mega Evolved' : 'Dynamaxed'}!` });
          return;
        }
        return this.gain(p, chunk * 3);
      }
      const evo = !p.temp && S.evo?.find(e => e.item === k);
      if (evo) return this.evolve(p, evo.to);
      this.gain(p, chunk * 2);
    }
    // Orbs are worth a fixed slice of the Medium Fast curve, so Fast growers out-level Slow ones on the same food.
    lvlChunk(p) {
      const ref = this.d.growth.medium;
      return p.lvl >= 100 ? 0 : (ref[p.lvl + 1] - ref[p.lvl]) / 8;
    }
    autoUpgrade(p) {
      while (p.pts > 0) {
        const open = [0, 1, 2, 3, 4, 5].filter(i => p.up[i] < UPGRADE_MAX);
        if (!open.length) return;
        const w = open.map(i => p.base[i] ** 2),
          r = this.rand() * w.reduce((a, b) => a + b, 0);
        let acc = 0;
        this.upgrade(p, open.find((i, k) => (acc += w[k]) >= r) ?? open[0]);
      }
    }
    gain(p, amt) {
      if (p.dead || p.wild || !(amt > 0)) return;
      p.exp += amt;
      while (p.lvl < 100 && p.exp >= this.expAt(p.sp, p.lvl + 1)) {
        p.lvl++;
        this.levelUp(p);
      }
    }
    levelUp(p) {
      p.pts++;
      if (p.bot) this.autoUpgrade(p);
      this.learn(p, p.lvl);
      const evo = !p.temp && this.d.species[p.sp].evo?.find(e => e.lvl && p.lvl >= e.lvl);
      if (evo) this.evolve(p, evo.to);
      else this.recalc(p);
      this.fx.push({ k: 'lvl', id: p.id });
    }
    evolve(p, to) {
      const from = this.label(p);
      p.sp = to;
      p.form = this.formFor(to, p.rf);
      this.recalc(p);
      this.learn(p, p.lvl);
      p.exp = Math.max(p.exp, this.expAt(to, p.lvl));
      this.fx.push({ k: 'evo', id: p.id, sp: to, s: `${from} evolved into ${this.d.species[to].n}!` });
    }
    // A new move only gets in if the whole set gets stronger, so movesets never get worse as you level.
    learn(p, lvl) {
      const pk = this.d.pokemon[p.form];
      for (const [l, mv] of pk.m) {
        if (l !== lvl || p.moves.includes(mv) || !this.d.moves[mv]) continue;
        if (p.moves.length < 4) {
          if (this.setScore(pk, [...p.moves, mv]) > this.setScore(pk, p.moves)) {
            p.moves.push(mv);
            this.learned(p, mv, null);
          }
          continue;
        }
        let best = -1,
          bs = this.setScore(pk, p.moves);
        p.moves.forEach((_, i) => {
          const s = this.setScore(
            pk,
            p.moves.map((x, j) => (j === i ? mv : x)),
          );
          if (s > bs) {
            bs = s;
            best = i;
          }
        });
        if (best < 0) continue;
        const old = p.moves[best];
        p.moves[best] = mv;
        p.cd[best] = 0;
        this.learned(p, mv, old);
      }
    }
    learned(p, mv, old) {
      if (p.bot) return;
      const n = this.d.moves[mv].n;
      this.fx.push({ k: 'learn', id: p.id, s: old ? `${this.spName(p)} forgot ${this.d.moves[old].n} and learned ${n}!` : `${this.spName(p)} learned ${n}!` });
    }
  };
}
