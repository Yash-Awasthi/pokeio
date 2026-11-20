// WorldCombat: combat methods, mixed into World by sim.js.
import {
  ABSORB_STAT,
  AILMENT_TIME,
  BIOMES,
  BUDGET,
  CRIT,
  HELD_NAMES,
  KIND,
  PARTY_MAX,
  REGIONS,
  SKY_BOOST,
  SOLID,
  STAT_KEY,
  STREAK_TITLES,
  WEATHER,
  WORLD,
  angDiff,
  calcDamage,
  clamp,
  cooldown,
  stageMul,
  typeMul,
} from './util.js';
import { sameTeam } from '../rules.js';

/** @param {new (...args: any[]) => any} Base */
export function WorldCombat(Base) {
  return class extends Base {
    assist(p, kind, wildOnly = false) {
      const range = { melee: p.r + 110, beam: 430, proj: 500, multi: 460, ball: 480 }[kind];
      if (!range) return;
      let best = null,
        bs = 0.6;
      for (const q of this.players.values()) {
        if (q === p || q.dead || (wildOnly && !q.wild)) continue;
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d > range + q.r) continue;
        const da = angDiff(Math.atan2(q.y - p.y, q.x - p.x), p.aim) - Math.atan2(q.r, d) * 0.5;
        if (da < bs) {
          bs = da;
          best = q;
        }
      }
      if (best) p.aim = Math.atan2(best.y - p.y, best.x - p.x);
    }
    moveType(a, m) {
      return m.t === 'normal' && a.A.ate ? a.A.ate : m.t;
    }
    useMove(p, slot) {
      const name = p.moves[slot],
        m = this.d.moves[name];
      if (!m || p.cd[slot] > 0) return;
      let cd = cooldown(m.pp, m.p) * (p.boss ? 1.5 : 1) * (p.A.truant ? 1.5 : 1) * (this.held(p).cd || 1);
      if (m.c === 'status' && p.A.prankster) cd *= 0.5;
      if (this.pressured(p)) cd *= 1.25;
      p.cd[slot] = cd;
      p.prot = 0;
      p.faceT = 0.35;
      if (p.status === 'paralysis' && this.rand() < 0.25) return this.fx.push({ k: 'txt', id: p.id, s: 'Paralyzed!' });
      const kind = m.k;
      if (!p.bot) this.assist(p, kind);
      p.face = p.aim;
      const ax = Math.cos(p.aim),
        ay = Math.sin(p.aim),
        type = this.moveType(p, m);
      const f = { k: kind, mv: name, t: type, id: p.id, x: Math.round(p.x), y: Math.round(p.y), a: +p.aim.toFixed(2), r: Math.round(p.r) };
      const hitIn = (cx, cy, rad, o) => {
        for (const q of this.players.values()) if (q !== p && !q.dead && Math.hypot(q.x - cx, q.y - cy) < rad + q.r) this.hit(p, q, m, o);
      };
      const target = () => {
        const d = clamp(p.ad, 60, KIND[kind].range);
        return [p.x + ax * d, p.y + ay * d];
      };
      if (kind === 'self') {
        this.effects(p, p, m);
        if (m.hl > 0) p.hp = Math.min(p.mh, p.hp + (p.mh * m.hl) / 100);
      } else if (kind === 'shield') {
        p.shield = 1.2;
      } else if (kind === 'weather') {
        p.wx = { t: WEATHER[name], time: 20 };
        f.s = { water: 'Rain', fire: 'Harsh sun', rock: 'Sandstorm', ice: 'Snow' }[WEATHER[name]] || 'Terrain';
      } else if (kind === 'melee') {
        p.dash = 0.12;
        p.dx = ax;
        p.dy = ay;
        const cx = p.x + ax * (p.r + 40),
          cy = p.y + ay * (p.r + 40),
          rad = 45 + p.r * 0.6;
        Object.assign(f, { x: Math.round(cx), y: Math.round(cy), r: Math.round(rad), st: m.st });
        hitIn(cx, cy, rad, { contact: 1 });
      } else if (kind === 'aoe' || kind === 'quake') {
        f.r = Math.round(130 + p.r * 1.5);
        hitIn(p.x, p.y, f.r);
      } else if (kind === 'beam') {
        const len = 400 + p.r,
          w = (12 + p.r * 0.3 + (m.p || 40) / 12) * (p.A.bigShot ? 1.3 : 1);
        let L = len;
        for (let s = p.r; s < len; s += 12)
          if (SOLID.has(this.tile(p.x + ax * s, p.y + ay * s))) {
            L = s;
            break;
          }
        for (const q of this.players.values()) {
          if (q === p || q.dead) continue;
          const dx = q.x - p.x,
            dy = q.y - p.y,
            along = dx * ax + dy * ay;
          if (along > 0 && along < L + q.r && Math.abs(dx * ay - dy * ax) < w + q.r) this.hit(p, q, m);
        }
        Object.assign(f, { l: Math.round(L), w: Math.round(w) });
      } else if (kind === 'strike') {
        const [x, y] = target(),
          r = 70 + (m.p || 60) / 4;
        if (!this.overBudget('strike')) this.strikes.push({ x, y, r, t: 0.5, o: p.id, mv: name });
        Object.assign(f, { x: Math.round(x), y: Math.round(y), r: Math.round(r) });
      } else if (kind === 'zone') {
        const [x, y] = target();
        if (!this.overBudget('zone')) this.zones.push({ id: this.pid++, x: Math.round(x), y: Math.round(y), r: 90, t: 5, tick: 0, o: p.id, mv: name, ty: type });
        Object.assign(f, { x: Math.round(x), y: Math.round(y), r: 90 });
      } else if (kind === 'multi') {
        const [lo, hi] = m.mh,
          n = Math.min(5, p.A.skillLink ? hi : lo + ((this.rand() * (hi - lo + 1)) | 0));
        for (let i = 0; i < n; i++) this.shoot(p, name, type, p.aim + (i - (n - 1) / 2) * 0.13, 0.75, 0.15);
      } else {
        this.shoot(p, name, type, p.aim, 1, 0.35);
      }
      this.fx.push(f);
    }
    // Documented per-tick budget: a burst of inputs or a crowded room cannot exceed these counts.
    overBudget(kind) {
      return kind === 'proj' ? this.proj.length >= BUDGET.proj : kind === 'strike' ? this.strikes.length >= BUDGET.strike : this.zones.length >= BUDGET.zone;
    }
    shoot(p, name, type, ang, scale, cap, ox, oy) {
      if (this.overBudget('proj')) return null;
      const m = this.d.moves[name],
        pw = Math.min(m.p || 40, 150),
        spd = 560 - pw * 1.3,
        big = p.A.bigShot ? 1.3 : 1;
      const from = ox === undefined ? p.r : 10;
      const b = {
        id: this.pid++,
        o: p.id,
        mv: name,
        t: type,
        cap,
        ttl: 1.1 * big,
        x: (ox ?? p.x) + Math.cos(ang) * from,
        y: (oy ?? p.y) + Math.sin(ang) * from,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        r: (7 + pw / 12 + p.r * 0.12) * scale * big,
      };
      this.proj.push(b);
      return b;
    }
    throwBall(p) {
      if (this.overBudget('proj')) return;
      p.balls--;
      p.throwCd = 1;
      p.prot = 0;
      p.faceT = 0.35;
      if (!p.bot) this.assist(p, 'ball', true);
      const ax = Math.cos(p.aim),
        ay = Math.sin(p.aim);
      this.proj.push({ id: this.pid++, o: p.id, ball: 1, mv: 'poke-ball', t: 'normal', ttl: 1, r: 9, x: p.x + ax * p.r, y: p.y + ay * p.r, vx: ax * 520, vy: ay * 520 });
      this.fx.push({ k: 'throw', id: p.id, a: +p.aim.toFixed(2) });
    }
    catchChance(a, q) {
      const status = q.status === 'sleep' || q.status === 'freeze' ? 1.6 : q.status ? 1.3 : 1;
      return clamp((1 - (0.85 * q.hp) / q.mh) * status * Math.min(1, (a.lvl + 3) / q.lvl) * (q.boss ? 0.15 : 1) * (q.wild ? 1 : 0.6), 0.03, 0.95);
    }
    resolveCatch(q, a = this.players.get(q.catchBy), p = q.catchP) {
      const trainer = !q.wild;
      if (!a || a.dead || q.dead || this.rand() >= p) {
        if (!trainer) {
          q.stun = 0;
          q.aggro = q.catchBy;
          q.aggroT = 12;
        }
        return this.fx.push({ k: 'txt', id: q.id, s: trainer ? 'Dodged the ball!' : 'It broke free!' }, { k: 'free', id: q.id, x: Math.round(q.x), y: Math.round(q.y) });
      }
      if (!trainer) this.players.delete(q.id);
      const mh = Math.round(q.mh / (q.boss ? 3 : 1) / (q.temp?.k === 'gmax' ? 2 : 1));
      const mon = {
        rf: q.rf,
        sp: q.sp,
        form: this.formFor(q.sp, q.rf),
        lvl: q.lvl,
        exp: this.expAt(q.sp, q.lvl),
        hp: mh,
        mh,
        moves: [...q.moves],
        cd: [0, 0, 0, 0],
        iv: [...q.iv],
        nat: q.nat,
        up: [...q.up],
        pts: 0,
        status: null,
        statusT: 0,
        st: [0, 0, 0, 0, 0],
        shiny: q.shiny,
        item: null,
        pending: null,
        fainted: false,
      };
      const room = a.party.length < PARTY_MAX;
      if (room) a.party.push(mon);
      const whose = trainer ? `a copy of ${q.name}'s ${this.spName(q)}` : this.spName(q);
      this.fx.push({ k: 'catch', id: a.id, sp: q.sp, boss: q.boss ? 1 : 0, x: Math.round(q.x), y: Math.round(q.y), s: `Gotcha! ${whose} was caught!${room ? '' : ' Party full, sent to the PC.'}` });
      if (trainer) this.fx.push({ k: 'feed', s: `${a.name} caught a copy of ${q.name}'s ${this.spName(q)}!` });
    }
    stepProj(dt) {
      // Accuracy stat is ignored: aiming the projectile is the accuracy check.
      this.proj = this.proj.filter(b => {
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        if ((b.ttl -= dt) <= 0 || SOLID.has(this.tile(b.x, b.y))) return false;
        for (const q of this.players.values()) {
          if (q.id === b.o || q.dead || q.catching > 0 || (b.ball && q.npc)) continue;
          const rr = q.r + b.r;
          if ((q.x - b.x) ** 2 + (q.y - b.y) ** 2 >= rr * rr) continue;
          const a = this.players.get(b.o);
          if (b.ball) {
            if (!a || a.dead) return false;
            if (q.hp < q.mh * 0.05) {
              this.fx.push({ k: 'txt', id: q.id, s: 'Too weak to catch!' });
              return false;
            }
            const chance = this.catchChance(a, q);
            if (q.wild) {
              q.catching = 0.5;
              q.catchBy = a.id;
              q.catchP = chance;
              q.stun = 0.5;
            } else this.pending.push({ t: 0.3, a: a.id, q: q.id, p: chance });
            this.fx.push({ k: 'ball', id: q.id, x: Math.round(q.x), y: Math.round(q.y), tr: q.wild ? 0 : 1 });
            return false;
          }
          if (a && !a.dead) this.hit(a, q, this.d.moves[b.mv], { cap: b.cap, pw: b.sup ? (this.d.moves[b.mv].p || 50) * b.sup : 0 });
          this.fx.push({ k: 'pop', x: Math.round(b.x), y: Math.round(b.y), t: b.t, mv: b.mv });
          return false;
        }
        return true;
      });
    }
    stepAreas(dt) {
      this.strikes = this.strikes.filter(s => {
        if ((s.t -= dt) > 0) return true;
        const a = this.players.get(s.o),
          m = this.d.moves[s.mv];
        if (a && !a.dead) {
          for (const q of this.players.values()) if (q !== a && !q.dead && Math.hypot(q.x - s.x, q.y - s.y) < s.r + q.r) this.hit(a, q, m);
        }
        this.fx.push({ k: 'boom', x: Math.round(s.x), y: Math.round(s.y), r: Math.round(s.r), t: m.t, mv: s.mv });
        return false;
      });
      this.zones = this.zones.filter(z => {
        z.t -= dt;
        if ((z.tick -= dt) <= 0) {
          z.tick = 0.5;
          const a = this.players.get(z.o),
            m = this.d.moves[z.mv];
          if (a && !a.dead) {
            for (const q of this.players.values()) {
              if (q === a || q.dead || Math.hypot(q.x - z.x, q.y - z.y) > z.r + q.r * 0.5) continue;
              this.hit(a, q, m, { pw: m.p ? m.p * 0.35 : 20, cap: 0.08, zone: 1 });
              if (z.mv === 'toxic-spikes' || z.mv === 'toxic-debris') this.applyStatus(q, 'poison', a);
              if (z.mv === 'sticky-web' && q.st[4] > -2) this.stage(q, 4, -1, true);
            }
          }
        }
        return z.t > 0;
      });
    }
    // Battle Royale: the safe circle waits, then shrinks toward a random smaller circle inside it; outside hurts more each phase.
    initZone() {
      const [x, y] = this.world.regionCenter((this.rand() * REGIONS.length) | 0);
      this.zone = { x, y, r: 4200, ph: 0, wait: 40, shrink: 0 };
      this.nextZone();
    }
    nextZone() {
      const z = this.zone,
        tr = Math.max(160, z.r * 0.6),
        a = this.rand() * Math.PI * 2,
        d = this.rand() * (z.r - tr);
      z.tx = clamp(z.x + Math.cos(a) * d, tr, WORLD - tr);
      z.ty = clamp(z.y + Math.sin(a) * d, tr, WORLD - tr);
      z.tr = tr;
    }
    stepZone(dt) {
      const z = this.zone;
      if (this.over > 0) {
        if ((this.over -= dt) <= 0) this.newRound();
        return;
      }
      if (z.shrink > 0) {
        const k = Math.min(1, dt / z.shrink);
        z.x += (z.tx - z.x) * k;
        z.y += (z.ty - z.y) * k;
        z.r += (z.tr - z.r) * k;
        if ((z.shrink -= dt) <= 0) {
          z.ph++;
          z.wait = 30;
          if (z.r > 161) this.nextZone();
        }
      } else if ((z.wait -= dt) <= 0 && z.r > 161) {
        z.shrink = 18;
        this.fx.push({ k: 'feed', s: 'The zone is closing in!' });
      }
      const hurt = 0.02 + 0.015 * z.ph;
      for (const p of this.players.values()) if (!p.dead && Math.hypot(p.x - z.x, p.y - z.y) > z.r) this.damage(p, p.mh * hurt * dt, 0);
      const all = this.trainers(),
        alive = all.filter(p => !p.dead);
      if (all.length >= 2 && alive.length <= 1) {
        this.over = 8;
        const w = alive[0];
        if (w) w.place = 1;
        this.fx.push({ k: 'win', id: w?.id ?? 0, s: w ? `${w.name} wins the Battle Royale!` : 'Nobody survived!' });
      }
    }
    newRound() {
      this.round++;
      this.over = 0;
      for (const p of [...this.players.values()]) if (p.wild) this.players.delete(p.id);
      this.proj = [];
      this.zones = [];
      this.strikes = [];
      this.initZone();
      const ts = this.trainers();
      for (const p of ts) if (!p.bot) this.reset(p, p.pref);
      for (const p of ts) if (p.bot) this.spawnTiered(p);
      this.fx.push({ k: 'feed', s: `Round ${this.round} begins!` });
    }
    atkMul(a, phys) {
      const A = a.A,
        I = this.held(a);
      if (!phys) return (A.spa || 1) * (I.spa || 1) * (A.solar && a.wx?.t === 'fire' ? 1.5 : 1);
      return (A.atk || 1) * (I.atk || 1) * (A.guts && a.status ? 1.5 : 1);
    }
    defMul(q, phys) {
      const A = q.A,
        I = this.held(q),
        evio = I.evio && this.d.species[q.sp].evo?.length ? 1.5 : 1;
      return (A.def || 1) * evio * (phys ? (A.furCoat ? 2 : 1) * (A.marvel && q.status ? 1.5 : 1) : (A.iceScales ? 2 : 1) * (I.spd || 1));
    }
    powMul(a, m, type, o, eff) {
      const A = a.A,
        I = this.held(a),
        pw = o.pw || m.p || 50,
        low = a.hp / a.mh;
      let k = (A.power || 1) * (I.power || 1) * (a.wx?.t === type ? 1.5 : 1);
      if (BIOMES[this.biomeAt(a.x, a.y)].types.includes(type)) k *= 1.3;
      k *= SKY_BOOST[this.skyAt(a.x, a.y)]?.[type] || 1;
      if ((type === 'ghost' || type === 'dark') && this.isNight()) k *= 1.2;
      if (I.expert && eff > 1) k *= I.expert;
      if (A.pinch === type && low < 1 / 3) k *= 1.5;
      if (A.pinchAll && low < 0.5) k *= 1.3;
      if (A.defeatist && low < 0.5) k *= 0.6;
      if (A.boost?.[0] === type) k *= A.boost[1];
      if (A.technician && pw <= 60) k *= 1.5;
      if (A.sheerForce && (m.ail !== 'none' || m.sc.length || m.fl)) k *= 1.3;
      if (A.ironFist && m.st === 'punch' && m.k === 'melee') k *= 1.2;
      if (A.strongJaw && m.st === 'bite' && m.k === 'melee') k *= 1.5;
      if (A.sharpness && m.st === 'claw' && m.k === 'melee') k *= 1.5;
      if (A.toughClaws && o.contact) k *= 1.3;
      if (o.contact && o.q) k *= clamp((a.kg / o.q.kg) ** 0.08, 0.85, 1.25);
      if (A.megaLauncher && m.k === 'beam') k *= 1.5;
      if (A.reckless && m.dr < 0) k *= 1.2;
      if (A.ate && m.t === 'normal') k *= 1.2;
      if (A.tintedLens && eff < 1) k *= 2;
      if (a.ffire && type === 'fire') k *= 1.5;
      return k;
    }
    takeMul(q, a, type, eff, o) {
      const A = a.A.moldBreaker ? {} : q.A;
      let k = 1;
      if (A.resist?.includes(type)) k *= 0.5;
      if (A.multiscale && q.hp >= q.mh) k *= 0.5;
      if (A.filter && eff > 1) k *= 0.75;
      if (A.fluffy) k *= (o.contact ? 0.5 : 1) * (type === 'fire' ? 2 : 1);
      if (q.ab === 'dry-skin' && type === 'fire') k *= 1.25;
      return k;
    }
    // Combos reward setting up: soak then shock, exploit a disabled target, keep hitting the same foe.
    combo(a, q, type) {
      let k = 1,
        s = null;
      if (q.wet > 0 && type === 'electric') {
        k *= 1.5;
        s = 'Conducted!';
        q.wet = 0;
      } else if (q.wet > 0 && type === 'fire') {
        k *= 0.7;
        s = 'Steam!';
        q.wet = 0;
      } else if (q.status === 'leech-seed' && type === 'fire') {
        k *= 1.5;
        s = 'Ignite!';
      } else if (q.status === 'sleep' || q.status === 'freeze' || q.status === 'paralysis') {
        k *= 1.25;
        s = 'Exploit!';
      }
      const c = a.chain;
      if (c.id === q.id && this.time - c.t < 1.5) c.n++;
      else {
        c.id = q.id;
        c.n = 1;
      }
      c.t = this.time;
      k *= 1 + 0.05 * Math.min(c.n - 1, 5);
      if (s) this.fx.push({ k: 'txt', id: q.id, s });
      return k;
    }
    hit(a, q, m, o = {}) {
      if (q.dead || q.catching > 0) return;
      if (this.quiet && !q.wild && !q.npc) return this.fx.push({ k: 'txt', id: q.id, s: 'Explored!' });
      if (this.teamsOn && sameTeam(a, q)) return this.fx.push({ k: 'txt', id: q.id, s: 'Team!' });
      if (q.prot > 0) return;
      if (q.roll > 0) return this.fx.push({ k: 'txt', id: q.id, s: 'Dodged!' });
      if (q.shield > 0 && !a.A.infiltrator) return this.fx.push({ k: 'txt', id: q.id, s: 'Protected!' });
      if (q.wild) {
        q.aggro = a.id;
        q.aggroT = 12;
      }
      q.lastHit = a.id;
      q.calm = 0;
      const type = this.moveType(a, m),
        qA = a.A.moldBreaker ? {} : q.A,
        I = this.held(a);
      if (qA.immune?.includes(type)) return this.absorb(q, type);
      const aimed = !o.zone && m.k !== 'aoe' && m.k !== 'quake';
      if (this.rand() < (qA.dodge || 0) + (aimed ? this.sizeEvade(q) : 0)) return this.fx.push({ k: 'txt', id: q.id, s: 'Missed!' });
      if (m.c !== 'status' || o.pw) {
        const phys = m.c === 'physical',
          wasWet = q.wet > 0;
        let atk = a.stat[phys ? 0 : 2] * stageMul(a.st[phys ? 0 : 2]) * this.atkMul(a, phys);
        const def = q.stat[phys ? 1 : 3] * stageMul(q.st[phys ? 1 : 3]) * this.defMul(q, phys);
        if (phys && a.status === 'burn' && !a.A.guts) atk /= 2;
        let eff = typeMul(this.d.types, type, q.types);
        if (eff === 0 && a.A.scrappy && (type === 'normal' || type === 'fighting')) eff = 1;
        if (qA.wonderGuard && eff <= 1) return this.fx.push({ k: 'dmg', id: q.id, x: Math.round(q.x), y: Math.round(q.y - q.r), v: 0, e: 0 });
        const crit = !qA.noCrit && this.rand() < CRIT[Math.min(3, m.cr + (a.A.superLuck ? 1 : 0) + (I.crit || 0))];
        const stab = a.types.includes(type) || a.A.protean ? (a.A.adaptability ? 2 : 1.5) : 1;
        const mul =
          stab *
          eff *
          (crit ? (a.A.sniper ? 2.25 : 1.5) : 1) *
          (0.85 + this.rand() * 0.15) *
          (a.temp?.k === 'gmax' ? 1.3 : 1) *
          this.powMul(a, m, type, { ...o, q }, eff) *
          this.takeMul(q, a, type, eff, o) *
          this.combo(a, q, type);
        // Per-hit cap keeps big level gaps from one-shotting: every fight lasts at least three hits.
        let dmg = eff === 0 ? 0 : Math.min(calcDamage(a.lvl, o.pw || m.p || 50, atk, def, mul), Math.ceil(q.mh * (o.cap || 0.35)));
        if (dmg >= q.hp && q.hp >= q.mh) {
          if (qA.sturdy) {
            dmg = q.hp - 1;
            this.fx.push({ k: 'txt', id: q.id, s: `${this.abName(q)}!` });
          } else if (q.item === 'focus-sash') {
            dmg = q.hp - 1;
            q.item = null;
            this.fx.push({ k: 'txt', id: q.id, s: 'Focus Sash!' });
          }
        }
        this.fx.push({ k: 'dmg', id: q.id, by: a.id, x: Math.round(q.x), y: Math.round(q.y - q.r), v: dmg, e: eff, c: crit ? 1 : 0, cb: a.chain.n });
        q.flash = 0.15;
        if (!o.zone && !q.A.anchor && dmg > 0) {
          const ang = Math.atan2(q.y - a.y, q.x - a.x),
            kb = (120 + (o.pw || m.p || 40) * 2) * clamp(4 / Math.sqrt(q.kg), 0.15, 1.5) * (phys ? 1.3 : 1);
          q.kx += Math.cos(ang) * kb;
          q.ky += Math.sin(ang) * kb;
        }
        if (type === 'water' && dmg > 0) q.wet = 4;
        if (q.boss && !a.wild) (q.raid ??= {})[a.id] = (q.raid[a.id] || 0) + dmg;
        this.damage(q, dmg, a.id);
        if (wasWet && type === 'ice' && !q.dead && this.rand() < 0.35 && this.applyStatus(q, 'freeze', a)) this.fx.push({ k: 'txt', id: q.id, s: 'Frozen solid!' });
        if (m.dr > 0) a.hp = Math.min(a.mh, a.hp + (dmg * m.dr) / 100);
        if (I.bell) a.hp = Math.min(a.mh, a.hp + dmg * I.bell);
        if (m.dr < 0 && !a.A.rockHead && !a.A.magicGuard) this.damage(a, (-dmg * m.dr) / 100, q.id);
        if (I.recoil && !a.A.magicGuard && dmg > 0) this.damage(a, dmg * I.recoil, q.id);
        if (o.contact && !q.dead) this.contact(a, q);
        if (!q.dead && dmg > 0) this.reactHit(q, type, phys);
        if (a.A.stench && this.rand() < 0.1 && !q.A.noFlinch) q.stun = Math.max(q.stun, 0.4);
      }
      if (!q.dead && !a.dead && !o.zone) {
        if (m.c === 'status' && q.A.magicBounce && q !== a) {
          this.fx.push({ k: 'txt', id: q.id, s: 'Magic Bounce!' });
          this.effects(q, a, m);
        } else this.effects(a, q, m);
      }
    }
    absorb(q, type) {
      const how = q.A.absorb;
      if (how === 'heal') q.hp = Math.min(q.mh, q.hp + q.mh / 4);
      else if (how === 'fire') q.ffire = true;
      else if (ABSORB_STAT[how]) this.stage(q, ...ABSORB_STAT[how]);
      this.fx.push({ k: 'txt', id: q.id, s: `${this.abName(q)}!` });
    }
    contact(a, q) {
      const A = q.A,
        I = this.held(q);
      if (A.contact && this.rand() * 100 < A.contact[1]) {
        const ail = A.contact[0] === 'spore' ? this.pick(['sleep', 'paralysis', 'poison']) : A.contact[0];
        if (this.applyStatus(a, ail, q)) this.fx.push({ k: 'txt', id: q.id, s: `${this.abName(q)}!` });
      }
      if (A.spiky && !a.A.magicGuard) this.damage(a, a.mh / 8, q.id);
      if (I.helmet && !a.A.magicGuard) this.damage(a, a.mh * I.helmet, q.id);
      if (A.gooey) this.stage(a, 4, -1, true);
      if (a.A.poisonTouch && this.rand() < 0.3) this.applyStatus(q, 'poison', a);
    }
    reactHit(q, type, phys) {
      const A = q.A;
      if (A.justified && type === 'dark') this.stage(q, 0, 1);
      if (A.rattled && ['bug', 'ghost', 'dark'].includes(type)) this.stage(q, 4, 1);
      if (A.stamina && q.st[1] < 4) this.stage(q, 1, 1);
      if (A.weakArmor && phys) {
        this.stage(q, 1, -1);
        this.stage(q, 4, 2);
      }
    }
    stage(p, i, ch, byOther = false) {
      if (byOther && ch < 0 && p.A.clearBody) return;
      if (p.A.simple) ch *= 2;
      if (p.A.contrary) ch = -ch;
      p.st[i] = clamp(p.st[i] + ch, -6, 6);
      p.stT = 0;
      this.fx.push({ k: 'stat', id: p.id, up: ch > 0 ? 1 : 0 });
      if (byOther && ch < 0 && !p.A.contrary) {
        if (p.A.defiant) this.stage(p, 0, 2);
        if (p.A.competitive) this.stage(p, 2, 2);
      }
    }
    applyStatus(q, ail, by) {
      if (q.status || !AILMENT_TIME[ail] || q.A.noStatus?.includes(ail)) return false;
      q.status = ail;
      q.statusT = AILMENT_TIME[ail] * (q.A.shortStatus ? 0.5 : 1);
      q.statusBy = by?.id;
      if (q.A.synchronize && by && by !== q && ['burn', 'poison', 'paralysis'].includes(ail)) this.applyStatus(by, ail, q);
      return true;
    }
    effects(a, q, m) {
      const serene = a.A.serene ? 2 : 1,
        guarded = m.c !== 'status' && q.A.shieldDust;
      const roll = c => this.rand() * 100 < c * serene;
      if (m.sc.length && roll(m.sp || 100)) {
        // PokeAPI doesn't say who a damaging move's drop hits; guaranteed drops on 100+ power (Close Combat, Overheat) hit the user.
        const selfDrop = (m.sp || 100) >= 100 && (m.p || 0) >= 100;
        for (const [stat, ch] of m.sc) {
          const i = STAT_KEY[stat];
          if (i === undefined) continue;
          const tgt = m.c === 'status' ? q : ch > 0 || selfDrop ? a : q;
          if (tgt !== a && guarded) continue;
          this.stage(tgt, i, ch, tgt !== a);
        }
      }
      if (q !== a && !guarded && m.ail !== 'none' && roll(m.ac || (m.c === 'status' ? 100 : 0))) this.applyStatus(q, m.ail, a);
      if (q !== a && !guarded && m.fl && !q.A.noFlinch && roll(m.fl)) q.stun = Math.max(q.stun, 0.4);
    }
    damage(p, amt, byId) {
      if (p.dead) return;
      if (this.quiet && !p.wild && !p.npc) return; // explore mode: trainers do not lose HP at all
      const src = byId == null ? null : this.players.get(byId);
      if (this.teamsOn && src && src.id !== p.id && sameTeam(src, p)) return; // friendly fire, from any source
      p.hp -= amt;
      if (p.hp <= 0) this.ko(p, src);
    }
    raidReward(boss) {
      const crew = Object.entries(boss.raid)
        .filter(([, d]) => d >= boss.mh * 0.05)
        .map(([id]) => this.players.get(+id))
        .filter(q => q && !q.dead);
      for (const q of crew) {
        this.gain(q, (boss.exp * 0.4) / crew.length);
        this.spawnOrb('rare-candy', q.x + 40, q.y);
        this.spawnOrb(this.pick(HELD_NAMES), q.x - 40, q.y);
        this.fx.push({ k: 'raid', id: q.id, sp: boss.sp });
      }
      if (crew.length) this.fx.push({ k: 'feed', s: `Raid cleared! ${crew.map(q => q.name).join(', ')} defeated ${this.spName(boss)}!`, boss: 1 });
    }
    dropExp(p, frac) {
      const total = p.exp * frac * (p.shiny ? 2 : 1) * (1 + 0.15 * Math.min(p.streak, 10));
      const n = clamp(Math.round(Math.sqrt(total) / 6), 4, 40);
      for (let i = 0; i < n; i++) {
        const a = this.rand() * Math.PI * 2,
          d = this.rand() * (p.r * 2 + 30);
        this.spawnOrb('x', p.x + Math.cos(a) * d, p.y + Math.sin(a) * d, total / n);
      }
    }
    ko(p, k) {
      const killer = k && k !== p ? k : null;
      if (killer) {
        killer.kills++;
        if (!killer.wild) {
          killer.streak++;
          if (STREAK_TITLES[killer.streak]) this.fx.push({ k: 'feed', s: `${killer.name} is ${STREAK_TITLES[killer.streak]}! (${killer.streak} KOs)`, streak: killer.streak });
        }
        if (!killer.dead) {
          if (killer.A.moxie) this.stage(killer, 0, 1);
          if (killer.A.moxieSpa) this.stage(killer, 2, 1);
          if (killer.A.beastBoost) {
            const i = killer.stat.indexOf(Math.max(...killer.stat));
            this.stage(killer, i, 1);
          }
          if (p.A.aftermath && !killer.A.magicGuard && Math.hypot(killer.x - p.x, killer.y - p.y) < p.r + killer.r + 60) this.damage(killer, killer.mh / 4, p.id);
        }
      }
      if (p.boss && p.raid) this.raidReward(p);
      this.fx.push({ k: 'ko', id: p.id, x: Math.round(p.x), y: Math.round(p.y), by: killer?.id ?? 0, sp: p.sp, b: p.boss ? 1 : 0, w: p.wild ? 1 : 0 });
      const label = this.label(p);
      const next = p.wild ? -1 : p.party.findIndex(m => !m.fainted);
      if (next < 0 && p.npc) return this.leaderDefeated(p);
      if (next >= 0) {
        // A healthy teammate steps in: the fainted one goes to the bench and the trainer stays in the fight.
        this.dropExp(p, 0.3);
        p.streak = 0;
        const cur = this.pack(p);
        cur.hp = 0;
        cur.fainted = true;
        this.load(p, p.party[next]);
        p.party[next] = cur;
        p.prot = 1.5;
        p.swapCd = 1.5;
        p.status = null;
        this.fx.push({ k: 'feed', s: killer ? `${this.label(killer)} KO'd ${label}` : `${label} fainted` }, { k: 'swap', id: p.id, s: `Go! ${this.spName(p)}!` });
        return;
      }
      p.dead = true;
      p.deadT = 0;
      p.hp = 0;
      p.killer = killer ? this.label(killer) : null;
      p.killerId = killer?.id ?? 0;
      this.dropExp(p, p.boss ? 1.5 : p.wild ? 0.5 : 0.6);
      if (this.mode === 'br' && !p.wild) p.place = this.trainers().filter(q => !q.dead).length + 1;
      if (!p.wild || p.boss || (killer && !killer.bot)) {
        this.fx.push({ k: 'feed', s: p.killer ? `${p.killer} KO'd ${label}` : `${label} fainted` });
      }
    }
  };
}
