// WorldAi: ai methods, mixed into World by sim.js.
import { BOT_TIERS } from '../rules.js';
import { BIOMES, BOSS_EVERY, HELD_NAMES, KIND, NEAR, REGIONS, T, TILE, clamp, typeMul } from './util.js';

/** @param {new (...args: any[]) => any} Base */
export function WorldAi(Base) {
  return class extends Base {
    depthOf(sp) {
      let d = 0;
      for (let s = this.d.species[sp]; s.from && this.d.species[s.from]; s = this.d.species[s.from]) d++;
      return d;
    }
    maxDepth(sp) {
      this.depths ??= new Map();
      if (!this.depths.has(sp)) {
        const e = this.d.species[sp].evo;
        this.depths.set(sp, e?.length ? 1 + Math.max(...e.map(x => this.maxDepth(x.to))) : 0);
      }
      return this.depths.get(sp);
    }
    // Level and evolution stage of a random living human: same stage, or one off 1 time in 25, never further.
    tier() {
      const ref = this.pick([...this.players.values()].filter(p => !p.bot && !p.dead));
      if (!ref) return { lvl: 5 + ((this.rand() * 6) | 0), stage: 0, region: (this.rand() * REGIONS.length) | 0 };
      let stage = this.depthOf(ref.sp);
      if (this.rand() < 1 / 25) stage = Math.max(0, stage + (this.rand() < 0.5 ? -1 : 1));
      return { lvl: clamp(ref.lvl + Math.round((this.rand() * 2 - 1) * 3), 3, 100), stage, region: this.regionOf(ref.x, ref.y) };
    }
    // Walk one random evolution branch from a stage-1 species whose line is long enough; `ok` narrows the base (e.g. biome type).
    lineAt(stage, ...filters) {
      for (let s = stage; s >= 0; s--) {
        for (const f of [...filters, () => true]) {
          const pool = this.starters.filter(b => f(b) && this.maxDepth(b) >= s);
          if (!pool.length) continue;
          let sp = this.pick(pool);
          const base = sp;
          for (let i = 0; i < s; i++) sp = this.pick(this.d.species[sp].evo.filter(e => this.maxDepth(e.to) >= s - i - 1)).to;
          return { base, sp };
        }
      }
    }
    inGen(base, region) {
      const id = this.d.pokemon[this.d.species[base].base].id;
      return REGIONS[region].gen.some(([lo, hi]) => id >= lo && id <= hi);
    }
    // Regional variants (Alolan Vulpix, Galarian Meowth, Hisuian Growlithe, Paldean Wooper) for wilds born in those regions.
    regionalSuffix(sp, region) {
      const ok = (REGIONS[region].forms || []).filter(x => this.d.pokemon[`${this.d.species[sp].base}-${x}`]);
      return ok.length ? this.pick(ok) : null;
    }
    formFor(sp, rf) {
      const f = rf && `${this.d.species[sp].base}-${rf}`;
      return f && this.d.pokemon[f] ? f : this.d.species[sp].base;
    }
    typed(base, types) {
      return this.d.pokemon[this.d.species[base].base].t.some(t => types.includes(t));
    }
    spawnTiered(p, lvlShift = 0) {
      const { lvl, stage } = this.tier(),
        L = clamp(lvl + lvlShift, 3, 100);
      const [x, y] = this.spotNearAnchor(p.wild ? null : p, p.wild ? 900 : 1600, p.wild ? NEAR : 4200),
        here = this.regionOf(x, y),
        types = BIOMES[this.biomeAt(x, y)].types;
      // Wilds are natives: their region's generation, matching the local biome's types when possible.
      const night = p.wild && this.isNight() && this.rand() < 0.4;
      const filters = night
        ? [b => this.typed(b, ['ghost', 'dark']) && this.inGen(b, here), b => this.typed(b, ['ghost', 'dark'])]
        : p.wild
          ? [
              b => (this.inGen(b, here) || this.regionalSuffix(b, here)) && (!types.length || this.typed(b, types)),
              b => this.inGen(b, here) || this.regionalSuffix(b, here),
              ...(types.length ? [b => this.typed(b, types)] : []),
            ]
          : [];
      const { base, sp } = this.lineAt(stage, ...filters);
      this.place(p, base, sp, L, x, y);
      if (p.wild) {
        const rf = this.regionalSuffix(base, here) || this.regionalSuffix(sp, here);
        if (rf) {
          p.rf = rf;
          p.form = this.formFor(sp, rf);
          p.moves = this.startMoves(p.form, L);
          p.mh = 0;
          this.recalc(p);
        }
      }
      return p;
    }
    ambush(p, types, how, x, y) {
      if ([...this.players.values()].filter(q => q.wild).length > this.wildTarget + 20) return;
      const region = this.regionOf(p.x, p.y),
        L = clamp(p.lvl - 2 - ((this.rand() * 4) | 0), 2, 100);
      const { base, sp } = this.lineAt(
        0,
        b => this.inGen(b, region) && this.typed(b, types),
        b => this.typed(b, types),
      );
      const w = this.place(this.addPlayer('', base, { wild: true }), base, sp, L, x, y);
      w.aggro = p.id;
      w.aggroT = 6;
      this.fx.push({ k: 'txt', id: w.id, s: `A wild ${this.spName(w)} ${how}!` });
      return w;
    }
    dropTreat(p, x, y) {
      const r = this.rand(),
        k = r < 0.5 ? 'oran-berry' : r < 0.75 ? 'sitrus-berry' : r < 0.87 ? 'lum-berry' : 'rare-candy';
      this.spawnOrb(k, x, y);
      this.fx.push({ k: 'txt', id: p.id, s: 'Something dropped!' });
    }
    // Running through tall grass, surfing, or bumping trees shakes things loose: rare treats and the odd ambush.
    forage(p, dt) {
      const bump = p.bump;
      p.bump = null;
      if ((p.rustT -= dt) > 0 || Math.hypot(p.vx, p.vy) < 80) return;
      p.rustT = 0.5;
      const t = this.tile(p.x, p.y),
        ahead = [p.x + Math.cos(p.face) * (p.r + 45), p.y + Math.sin(p.face) * (p.r + 45)];
      const side = p.face + (this.rand() < 0.5 ? 1.2 : -1.2),
        beside = [p.x + Math.cos(side) * (p.r + 70), p.y + Math.sin(side) * (p.r + 70)];
      if (t === T.TALL) {
        this.fx.push({ k: 'rustle', x: Math.round(p.x), y: Math.round(p.y + p.r * 0.6) });
        if (this.rand() < 0.015) this.dropTreat(p, ...ahead);
        else if (this.rand() < 0.03) this.ambush(p, ['bug', 'grass', 'normal'], 'jumped out of the grass', ...beside);
      } else if (t === T.WATER) {
        this.fx.push({ k: 'splash', x: Math.round(p.x), y: Math.round(p.y + p.r * 0.6) });
        if (this.rand() < 0.01) this.dropTreat(p, ...ahead);
        else if (this.rand() < 0.03) this.ambush(p, ['water'], 'surfaced', ...beside);
      }
      if (bump && (p.bumpCd ?? 0) <= this.time) {
        const [tx, ty] = bump,
          behind = [p.x - Math.cos(p.face) * 30, p.y - Math.sin(p.face) * 30];
        p.bumpCd = this.time + 1.2;
        this.fx.push({ k: 'shake', tx, ty, x: tx * TILE + 16, y: ty * TILE + 16 });
        if (this.rand() < 0.12) this.dropTreat(p, ...behind);
        else if (this.rand() < 0.05) this.ambush(p, ['bug', 'flying', 'grass'], 'fell out of the tree', ...beside);
      }
    }
    think(p, dt) {
      if ((p.think -= dt) > 0) return;
      const tier = BOT_TIERS[p.tier] || BOT_TIERS.normal;
      p.think = tier.react[0] + this.rand() * tier.react[1];
      if (p.npc) return this.thinkLeader(p);
      if (p.wander > 0) return;
      const moved = Math.hypot(p.x - (p.lx ?? 0), p.y - (p.ly ?? 0));
      p.lx = p.x;
      p.ly = p.y;
      if (moved < 3 && (p.ix || p.iy) && !p.wild) {
        this.steer(p, this.rand() - 0.5, this.rand() - 0.5);
        p.wander = 1;
        return;
      }
      if (p.wild) return this.thinkWild(p);
      const z = this.zone;
      if (z && Math.hypot(p.x - z.x, p.y - z.y) > z.r * 0.85) return this.steer(p, z.x - p.x, z.y - p.y);

      let foe = null,
        fd = 480;
      for (const q of this.players.values()) {
        if (q === p || q.dead || q.prot > 0 || q.catching > 0) continue;
        const provoked = p.lastHit === q.id || q.aggro === p.id;
        // Bots leave much weaker trainers alone unless provoked, so fresh spawns get room to grow.
        if (!provoked && (q.lvl < p.lvl - 8 || (q.wild && q.lvl > p.lvl + 3))) continue;
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d < fd) {
          foe = q;
          fd = d;
        }
      }
      const hpR = p.hp / p.mh;
      if (foe && hpR < 0.3 && foe.lvl >= p.lvl - 5) return this.steer(p, p.x - foe.x, p.y - foe.y);
      if (foe && (foe.lvl <= p.lvl + 4 || p.lastHit === foe.id)) return this.fight(p, foe, fd);
      let best = null,
        bd = Infinity;
      for (const o of this.orbsNear(p.x, p.y, 1200)) {
        if (z && !this.inZone(o.x, o.y, 40)) continue;
        let d = (o.x - p.x) ** 2 + (o.y - p.y) ** 2;
        if (o.k !== 'e') d *= hpR < 0.6 && o.k.endsWith('berry') ? 0.1 : 0.5;
        if (d < bd) {
          bd = d;
          best = o;
        }
      }
      if (best) this.steer(p, best.x - p.x, best.y - p.y);
    }
    thinkWild(p) {
      const f = p.aggro && this.players.get(p.aggro);
      // In quiet mode a wild only fights back: it never picks a trainer as a target on its own.
      if (f && !f.dead && p.aggroT > 0 && !(this.quiet && !f.wild)) return this.fight(p, f, Math.hypot(f.x - p.x, f.y - p.y));
      p.aggro = 0;
      if (p.boss && !this.quiet) {
        for (const q of this.players.values()) {
          if (!q.wild && !q.dead && q.prot <= 0 && Math.hypot(q.x - p.x, q.y - p.y) < 380) {
            p.aggro = q.id;
            p.aggroT = 8;
            return;
          }
        }
      }
      if (Math.hypot(p.x - p.hx, p.y - p.hy) > 220) return this.steer(p, p.hx - p.x, p.hy - p.y);
      if (this.rand() < 0.15) {
        if (this.rand() < 0.4) {
          p.ix = p.iy = 0;
        } else this.steer(p, this.rand() - 0.5, this.rand() - 0.5);
      }
    }
    fight(p, f, d) {
      const tier = BOT_TIERS[p.tier] || BOT_TIERS.normal;
      let aim = Math.atan2(f.y - p.y, f.x - p.x);
      // Aim error is the only aiming change: normal has none, so it does not consume a random draw.
      if (tier.aim) aim += (this.rand() - 0.5) * 2 * tier.aim;
      p.aim = aim;
      p.ad = d;
      let best = -1,
        score = 0;
      p.moves.forEach((mv, i) => {
        const m = this.d.moves[mv],
          k = m.k,
          range = k === 'melee' ? p.r + 85 + f.r : k === 'aoe' || k === 'quake' ? 130 + p.r * 1.5 + f.r : KIND[k].range;
        if (p.cd[i] > 0 || d > range) return;
        if (k === 'shield' && (d > 200 || this.rand() < 0.7)) return;
        const s = m.c === 'status' ? this.rand() * 30 : (m.p || 50) * typeMul(this.d.types, m.t, f.types) * (p.types.includes(m.t) ? 1.5 : 1);
        if (s > score) {
          score = s;
          best = i;
        }
      });
      p.use = best;
      const melee = p.moves.some(mv => this.d.moves[mv].p && this.d.moves[mv].k === 'melee');
      if (melee || d > 320) this.steer(p, f.x - p.x, f.y - p.y);
      else this.steer(p, -(f.y - p.y) + (d < 200 ? p.x - f.x : 0), f.x - p.x);
    }
    steer(p, dx, dy) {
      const L = Math.hypot(dx, dy) || 1;
      p.ix = dx / L;
      p.iy = dy / L;
    }
    upkeepWild(dt) {
      if (this.over) return;
      let n = 0,
        boss = false;
      for (const p of this.players.values())
        if (p.wild && !p.dead) {
          n++;
          boss ||= p.boss;
        }
      const target = Math.min(this.wildTarget, 45 * Math.max(1, this.anchors().length));
      if (n < target && this.rand() < dt * 4) this.spawnWild(false);
      if (!boss && this.legends.length && (this.bossT -= dt) <= 0) {
        this.bossT = BOSS_EVERY;
        this.spawnWild(true);
      }
    }
    spawnWild(boss) {
      if (!boss) return this.spawnTiered(this.addPlayer('', this.pick(this.starters), { wild: true }), -2);
      const p = this.addPlayer('', this.pick(this.legends), { wild: true, boss, lvl: 60 + ((this.rand() * 20) | 0), at: this.spotNearAnchor(null, 1500, NEAR) });
      this.fx.push({ k: 'feed', s: `A ${this.label(p)} appeared in ${REGIONS[this.regionOf(p.x, p.y)].n}!`, boss: 1, x: Math.round(p.x), y: Math.round(p.y) });
      return p;
    }
    // ---- Leagues: gym leaders, Elite Four and champions as real-time boss trainers ----
    rootOf(sp) {
      let s = sp;
      while (this.d.species[s].from && this.d.species[this.d.species[s].from]) s = this.d.species[s].from;
      return s;
    }
    leaderInfo(L) {
      const n = L.npc;
      if (n.kind === 'gym') return { name: n.name, type: n.type, ace: n.ace, title: n.badge };
      const [name, type, ace] = n.members[n.stage];
      return { name, type, ace, title: n.league };
    }
    spawnLeaders() {
      for (const t of this.towns) {
        const reg = REGIONS[t.region],
          spots = [...t.gyms.map(gi => ['gym', gi]), ...(t.league ? [['league', 0]] : [])];
        spots.forEach(([kind, gi], k) => {
          const g = reg.gyms[gi],
            npc =
              kind === 'gym'
                ? { kind, region: t.region, idx: gi, name: g[0], type: g[1], badge: g[2], ace: g[4] }
                : { kind, region: t.region, idx: 0, stage: 0, members: reg.league.members, league: reg.league.n };
          const L = this.addPlayer(kind === 'gym' ? g[0] : reg.league.n, this.starters[0], { npc });
          L.home = [t.x + (k - (spots.length - 1) / 2) * 90, t.y + TILE * 2.5];
          this.idle(L, 0);
        });
      }
    }
    idle(L, cool) {
      L.npc.stage = 0;
      const { name, ace } = this.leaderInfo(L),
        sp = this.d.species[ace] ? ace : this.starters[0];
      this.place(L, this.rootOf(sp), sp, 30, ...L.home);
      Object.assign(L, { name: L.npc.kind === 'gym' ? name : L.npc.league, dormant: true, cool, prot: 1e9, challenger: 0, party: [], dead: false, face: Math.PI / 2 });
    }
    challenge(p, id, badges) {
      const L = this.players.get(id);
      if (!L?.npc || !L.dormant || L.cool > 0 || p.dead || p.wild || Math.hypot(L.x - p.x, L.y - p.y) > 340) return;
      const need = Math.min(8, REGIONS[L.npc.region].gyms.length);
      if (L.npc.kind === 'league' && (badges | 0) < need) return this.fx.push({ k: 'txt', id: L.id, s: `Come back with ${need} ${REGIONS[L.npc.region].n} badges!` });
      L.npc.stage = 0;
      this.wake(L, p);
    }
    wake(L, ch) {
      const { name, type, ace } = this.leaderInfo(L),
        league = L.npc.kind === 'league';
      const lvl = clamp(ch.lvl + 2 + (league ? 3 + L.npc.stage : L.npc.idx >> 1), 5, 100);
      const stage = clamp(this.depthOf(ch.sp) + (league || L.npc.idx >= 5 ? 1 : 0), 0, 2);
      const picks = [0, 1].map(
        () =>
          this.lineAt(
            stage,
            b => this.typed(b, [type]) && this.inGen(b, L.npc.region),
            b => this.typed(b, [type]),
          ).sp,
      );
      const team = [...picks, this.d.species[ace] ? ace : picks[0]].map((sp, i) => {
        this.place(L, this.rootOf(sp), sp, lvl + (i === 2 ? 2 : 0), ...L.home);
        return this.pack(L);
      });
      this.load(L, team[0]);
      Object.assign(L, { party: team.slice(1), name, dormant: false, prot: 0, challenger: ch.id, aggro: ch.id, aggroT: 1e9, chT: 150, dead: false });
      L.hp = L.mh;
      this.fx.push({ k: 'challenge', id: ch.id, s: `${name} wants to battle! (${type.toUpperCase()})` }, { k: 'feed', s: `${ch.name} challenged ${name}!` });
    }
    stepLeader(L, dt) {
      if (L.dormant) {
        L.cool -= dt;
        L.vx = L.vy = 0;
        L.hp = L.mh;
        [L.x, L.y] = L.home;
        return true;
      }
      const ch = this.players.get(L.challenger);
      if (!ch || ch.dead || (L.chT -= dt) <= 0 || Math.hypot(ch.x - L.home[0], ch.y - L.home[1]) > 1400) {
        this.fx.push({ k: 'feed', s: `${L.name} won! ${ch?.name || 'The challenger'} must train harder.` });
        this.idle(L, 5);
        return true;
      }
      return false;
    }
    thinkLeader(L) {
      const ch = this.players.get(L.challenger);
      if (!ch) return;
      if (Math.hypot(L.x - L.home[0], L.y - L.home[1]) > 600) return this.steer(L, L.home[0] - L.x, L.home[1] - L.y);
      if (L.party.length && L.hp < L.mh * 0.25 && L.swapCd <= 0) {
        const i = L.party.findIndex(m => !m.fainted);
        if (i >= 0) return this.swapTo(L, i);
      }
      this.fight(L, ch, Math.hypot(ch.x - L.x, ch.y - L.y));
    }
    leaderDefeated(L) {
      const ch = this.players.get(L.challenger),
        n = L.npc,
        reg = REGIONS[n.region],
        info = this.leaderInfo(L);
      const reward = big => {
        if (!ch || ch.dead) return;
        this.gain(ch, this.lvlChunk(ch) * (big ? 40 : 16));
        this.spawnOrb('rare-candy', ch.x + 40, ch.y);
        this.spawnOrb(this.pick(HELD_NAMES), ch.x - 40, ch.y);
        ch.hp = Math.min(ch.mh, ch.hp + ch.mh * 0.4);
      };
      this.fx.push({ k: 'ko', id: L.id, x: Math.round(L.x), y: Math.round(L.y), by: ch?.id ?? 0, sp: L.sp, b: 0, w: 0 });
      if (n.kind === 'gym') {
        reward(false);
        if (ch)
          this.fx.push(
            { k: 'badge', id: ch.id, region: n.region, idx: n.idx, kind: 'gym', s: `You defeated ${info.name} and earned the ${n.badge}!` },
            { k: 'feed', s: `${ch.name} earned the ${n.badge} from ${info.name}!`, boss: 1 },
          );
        return this.idle(L, 20);
      }
      if (++n.stage < n.members.length && ch && !ch.dead) {
        reward(false);
        this.fx.push({ k: 'feed', s: `${ch.name} defeated ${info.name}! ${n.members[n.stage][0]} steps up!`, boss: 1 });
        return this.wake(L, ch);
      }
      reward(true);
      if (ch)
        this.fx.push(
          { k: 'badge', id: ch.id, region: n.region, kind: 'champion', s: `${ch.name} conquered the ${reg.league.n}!` },
          { k: 'win', id: ch.id, s: `${ch.name} is the ${reg.league.n} Champion!` },
        );
      this.idle(L, 30);
    }
  };
}
