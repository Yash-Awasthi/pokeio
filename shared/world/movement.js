// WorldMovement: movement methods, mixed into World by sim.js.
import { DAY, DOT, FLY_COST, T, TILE, TREES, WORLD, clamp, natureMul, stageMul } from './util.js';

/** @param {new (...args: any[]) => any} Base */
export function WorldMovement(Base) {
  return class extends Base {
    place(p, base, sp, L, x, y) {
      this.reset(p, base, L, [x, y]);
      p.sp = sp;
      p.form = this.d.species[sp].base;
      p.exp = this.expAt(sp, L);
      p.moves = this.startMoves(p.form, L);
      p.mh = 0;
      this.recalc(p);
      p.pts = Math.max(0, L - 5);
      this.autoUpgrade(p);
      p.x = p.hx = x;
      p.y = p.hy = y;
      return p;
    }
    followerPos(p, i) {
      const t = p.trail,
        k = Math.min(t.length - 1, (i + 1) * 3);
      return k >= 0 ? t[t.length - 1 - k] : [p.x, p.y];
    }
    followers(p, dt) {
      const last = p.trail[p.trail.length - 1];
      if (!last || Math.hypot(last[0] - p.x, last[1] - p.y) > 14) {
        p.trail.push([p.x, p.y]);
        if (p.trail.length > 30) p.trail.shift();
      }
      if ((p.supT = (p.supT ?? 2) - dt) > 0) return;
      p.supT = 2.5;
      p.party.forEach((m, i) => {
        if (m.fainted) return;
        const [fx, fy] = this.followerPos(p, i);
        let foe = null,
          fd = 320;
        for (const q of this.players.values()) {
          if (q === p || q.dead || q.prot > 0 || q.catching > 0) continue;
          const d = Math.hypot(q.x - fx, q.y - fy);
          if (d < fd) {
            fd = d;
            foe = q;
          }
        }
        const mv = m.moves.filter(n => this.d.moves[n].p).sort((a, b) => this.d.moves[b].p - this.d.moves[a].p)[0];
        if (!foe || !mv) return;
        const ang = Math.atan2(foe.y - fy, foe.x - fx),
          b = this.shoot(p, mv, this.d.moves[mv].t, ang, 0.6, 0.12, fx, fy);
        b.sup = 0.5;
      });
    }
    // Low-level native that bursts out of grass, water or a shaken tree and goes for the trainer who disturbed it.
    fly(p, townId) {
      const t = this.towns[townId];
      if (!t || p.dead || p.wild || this.zone || p.calm < 4 || (p.flyCd ?? 0) > this.time) return this.fx.push({ k: 'txt', id: p.id, s: p.calm < 4 ? "Can't fly mid-battle!" : 'Fly is recharging' });
      if (!((p.pts ?? 0) >= FLY_COST)) return this.fx.push({ k: 'txt', id: p.id, s: `Fly costs ${FLY_COST} upgrade point${FLY_COST === 1 ? '' : 's'}` });
      p.pts -= FLY_COST;
      p.x = t.x;
      p.y = t.y + TILE * 6;
      p.vx = p.vy = p.kx = p.ky = 0;
      p.prot = 2;
      p.flyCd = this.time + 30;
      p.trail = [];
      this.fx.push({ k: 'fly', id: p.id, s: `Flew to ${t.n}!` });
    }
    // 0 = midnight, 1 = noon. A full day lasts DAY seconds.
    speedMul(p) {
      const A = p.A,
        t = this.tile(p.x, p.y);
      let k = p.status === 'paralysis' || p.status === 'trap' ? 0.5 : 1;
      if (A.wSpeed && p.wx?.t === A.wSpeed) k *= 1.5;
      if (A.quickFeet && p.status) k *= 1.5 / (p.status === 'paralysis' ? 0.5 : 1);
      if (t === T.SWAMP && !p.A.hover && !['poison', 'water', 'flying'].some(x => p.types.includes(x))) k *= 0.65;
      if (t === T.SNOW && !p.types.includes('ice')) k *= 0.9;
      if (t === T.PAVE) k *= 1.15;
      if (t === T.ICE && !p.types.includes('ice')) k *= 1.25;
      return k * (A.speed || 1) * (this.held(p).speed || 1);
    }
    step(p, dt) {
      if (p.dead) {
        p.deadT += dt;
        if (p.wild) this.players.delete(p.id);
        else if (p.bot && p.deadT > 3 && this.mode !== 'br') this.spawnTiered(p);
        return;
      }
      if (p.npc && this.stepLeader(p, dt)) return;
      if (p.catching > 0) {
        p.vx = p.vy = 0;
        if ((p.catching -= dt) <= 0) this.resolveCatch(p);
        return;
      }
      const A = p.A,
        I = this.held(p);
      for (let i = 0; i < 4; i++) p.cd[i] -= dt;
      p.stun -= dt;
      p.flash -= dt;
      p.dash -= dt;
      p.aggroT -= dt;
      p.wander -= dt;
      p.prot -= dt;
      p.shield -= dt;
      p.faceT -= dt;
      p.calm += dt;
      p.roll -= dt;
      p.dodgeCd -= dt;
      p.swapCd -= dt;
      p.throwCd -= dt;
      p.wet -= dt;
      if ((p.stT += dt) > 8) {
        p.stT = 0;
        p.st = p.st.map(s => s - Math.sign(s));
      }
      if (p.wx && (p.wx.time -= dt) <= 0) p.wx = null;
      if (A.speedBoost && (p.sbT += dt) > 6 && p.st[4] < 3) {
        p.sbT = 0;
        this.stage(p, 4, 1);
      }
      if (A.regen && p.calm > 3) p.hp = Math.min(p.mh, p.hp + p.mh * A.regen * dt);
      if (I.regen) p.hp = Math.min(p.mh, p.hp + p.mh * I.regen * dt);
      for (const m of p.party) {
        m.hp = Math.min(m.mh, m.hp + m.mh * 0.01 * dt);
        if (m.fainted && m.hp >= m.mh * 0.5) m.fainted = false;
      }
      if (A.intimidate && (p.intT -= dt) <= 0) {
        p.intT = 12;
        let any = false;
        for (const q of this.players.values()) {
          if (q !== p && !q.dead && !q.wild && Math.hypot(q.x - p.x, q.y - p.y) < 260) {
            this.stage(q, 0, -1, true);
            any = true;
          }
        }
        if (any) this.fx.push({ k: 'txt', id: p.id, s: 'Intimidate!' });
      }
      if (p.status) {
        if ((p.statusT -= dt) <= 0) p.status = null;
        else if (DOT[p.status] && !A.magicGuard) {
          if (A.poisonHeal && p.status === 'poison') p.hp = Math.min(p.mh, p.hp + (p.mh / 10) * dt);
          else this.damage(p, p.mh * DOT[p.status] * dt, p.statusBy);
        }
        if (p.dead) return;
      }
      if (this.tile(p.x, p.y) === T.LAVA && !this.lavaSafe(p)) {
        this.damage(p, p.mh * 0.06 * dt, 0);
        if (this.rand() < dt * 0.3) this.applyStatus(p, 'burn', null);
        if ((p.lavaT -= dt) <= 0) {
          p.lavaT = 1;
          this.fx.push({ k: 'txt', id: p.id, s: 'Hot!' });
        }
        if (p.dead) return;
      }
      if (p.temp && (p.temp.t -= dt) <= 0) {
        p.temp = null;
        p.form = this.formFor(p.sp, p.rf);
        this.recalc(p);
      }
      if (p.bot) this.think(p, dt);

      const busy = p.stun > 0 || p.status === 'sleep' || p.status === 'freeze';
      let ix = p.ix,
        iy = p.iy;
      if (p.status === 'confusion') {
        ix = -ix;
        iy = -iy;
      }
      let spd = (100 + p.base[5] * 0.55) * (1 + p.up[5] * 0.03) * natureMul(p.nat, 4) * stageMul(p.st[4]) * this.speedMul(p);
      if (p.wild && !p.aggro) spd *= 0.4;
      if (busy) spd = 0;
      // Velocity eases toward the input direction so analog input gives smooth 360° turns.
      // Heavy bodies take longer to get going and to turn; light ones are twitchy.
      // Ice is slippery: anyone but an Ice type keeps sliding and turns slowly.
      const slip = this.tile(p.x, p.y) === T.ICE && !p.types.includes('ice') ? 0.12 : 1;
      const acc = Math.min(1, dt * 12 * slip * clamp(Math.sqrt(30 / p.kg), 0.35, 1.3)),
        decay = Math.max(0, 1 - dt * 7);
      if (p.wantDodge && p.dodgeCd <= 0 && !busy) this.dodge(p, ix, iy);
      p.vx += (ix * spd - p.vx) * acc;
      p.vy += (iy * spd - p.vy) * acc;
      let mx = p.vx + p.kx,
        my = p.vy + p.ky;
      if (p.dash > 0) {
        const ds = p.roll > 0 ? p.rollSpd : 420;
        mx = p.dx * ds + p.kx;
        my = p.dy * ds + p.ky;
      }
      p.kx *= decay;
      p.ky *= decay;
      this.moveBy(p, mx * dt, my * dt);
      if (p.faceT > 0) p.face = p.aim;
      else if (Math.hypot(p.vx, p.vy) > 25) p.face = Math.atan2(p.vy, p.vx);
      if (!busy && p.use >= 0) {
        this.useMove(p, p.use);
        if (p.bot) p.use = -1;
      }
      if (!busy && p.wantThrow && p.throwCd <= 0 && p.balls > 0) this.throwBall(p);
      if (!p.bot) this.forage(p, dt);
      if (p.party.length) this.followers(p, dt);
      if (!p.wild && (p.townT -= dt) <= 0) {
        p.townT = 0.5;
        p.town = this.nearTown(p.x, p.y)?.n || null;
      }
      // Pokémon Centers: standing in town slowly heals the whole party (not in Battle Royale).
      if (p.town && !this.zone) {
        p.hp = Math.min(p.mh, p.hp + p.mh * 0.04 * dt);
        for (const m of p.party) m.hp = Math.min(m.mh, m.hp + m.mh * 0.04 * dt);
      }

      if (p.wild) return;
      for (const o of [...this.orbsNear(p.x, p.y, p.r + 10)]) {
        const dx = o.x - p.x,
          dy = o.y - p.y,
          rr = p.r + 10;
        if (dx * dx + dy * dy < rr * rr) this.pickup(p, o);
        if (p.dead) return;
      }
    }
    moveBy(p, mx, my) {
      const stuck = this.solid(p, p.x, p.y),
        e = Math.min(p.r * 0.5, 20);
      const nx = p.x + mx + Math.sign(mx) * e,
        ny = p.y + my + Math.sign(my) * e;
      if (stuck || !this.solid(p, nx, p.y)) p.x = clamp(p.x + mx, TILE * 3, WORLD - TILE * 3);
      else if (mx && TREES.has(this.tile(nx, p.y))) p.bump = [(nx / TILE) | 0, (p.y / TILE) | 0];
      if (stuck || !this.solid(p, p.x, ny)) p.y = clamp(p.y + my, TILE * 3, WORLD - TILE * 3);
      else if (my && TREES.has(this.tile(p.x, ny))) p.bump = [(p.x / TILE) | 0, (ny / TILE) | 0];
    }
    // Dodge roll: brief invulnerability. Light, small, fast Pokémon roll farther and recharge sooner.
    dodge(p, ix, iy) {
      const L = Math.hypot(ix, iy),
        a = L > 0.1 ? Math.atan2(iy, ix) : p.face;
      p.dx = Math.cos(a);
      p.dy = Math.sin(a);
      p.dash = 0.22;
      p.roll = 0.3;
      p.prot = 0;
      p.rollSpd = 380 + p.base[5] * 1.4;
      p.dodgeCd = clamp(1 + Math.sqrt(p.kg) / 8 + p.r / 60, 1.2, 4.5);
      this.fx.push({ k: 'roll', id: p.id, a: +a.toFixed(2) });
    }
    // Passive evasion vs aimed attacks: tiny bodies slip through, big ones never do.
    sizeEvade(q) {
      return clamp((24 - q.r) / 60, 0, 0.15);
    }
    pressured(p) {
      for (const q of this.players.values()) if (q !== p && !q.dead && q.A.pressure && Math.hypot(q.x - p.x, q.y - p.y) < 260) return true;
      return false;
    }
    // Snap a human's aim onto the closest target inside a narrow cone, so near-misses still connect.
  };
}
