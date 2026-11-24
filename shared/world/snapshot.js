// WorldSnapshot: snapshot methods, mixed into World by sim.js.
import { BUDGET, clamp } from './util.js';
import { teamScores } from '../rules.js';

/** @param {new (...args: any[]) => any} Base */
export function WorldSnapshot(Base) {
  return class extends Base {
    snapshot() {
      const P = [];
      for (const p of this.players.values()) {
        P.push({
          id: p.id,
          n: p.name,
          f: p.form,
          sp: p.sp,
          l: p.lvl,
          hp: Math.ceil(p.hp),
          mh: p.mh,
          x: Math.round(p.x),
          y: Math.round(p.y),
          a: +p.aim.toFixed(2),
          fa: +p.face.toFixed(2),
          mv: Math.hypot(p.vx, p.vy) > 25 || p.dash > 0 ? 1 : 0,
          r: Math.round(p.r),
          d: p.dead ? 1 : 0,
          s: p.status,
          tm: p.temp?.k || null,
          w: p.wild ? 1 : 0,
          b: p.boss ? 1 : 0,
          sh: p.shiny ? 1 : 0,
          k: p.kills,
          e: Math.round(p.exp),
          fl: p.flash > 0 ? 1 : 0,
          bt: p.bot && !p.wild ? 1 : 0,
          pt: p.prot > 0 ? 1 : 0,
          rl: p.roll > 0 ? 1 : 0,
          sd: p.shield > 0 ? 1 : 0,
          wx: p.wx?.t || null,
          ks: p.streak || 0,
          wt: p.wet > 0 ? 1 : 0,
          cb: p.catching > 0 ? 1 : 0,
          np: p.npc ? [p.npc.kind === 'gym' ? 1 : 2, p.npc.region, p.npc.idx, p.dormant ? 1 : 0, p.cool > 0 ? 1 : 0, p.npc.stage || 0] : undefined,
          pf: p.party?.length ? p.party.map(m => [m.form, m.shiny ? 1 : 0, m.fainted ? 1 : 0]) : undefined,
        });
      }
      const pr = this.proj.map(b => ({ id: b.id, x: Math.round(b.x), y: Math.round(b.y), r: Math.round(b.r), t: b.t, mv: b.mv, a: +Math.atan2(b.vy, b.vx).toFixed(2), ball: b.ball || 0 }));
      const z = this.zones.map(q => ({ id: q.id, x: q.x, y: q.y, r: q.r, t: q.ty, mv: q.mv }));
      const zn = this.zone;
      const br = zn && {
        x: Math.round(zn.x),
        y: Math.round(zn.y),
        r: Math.round(zn.r),
        tx: Math.round(zn.tx),
        ty: Math.round(zn.ty),
        tr: Math.round(zn.tr),
        ph: zn.ph,
        wait: Math.ceil(Math.max(0, zn.wait)),
        shrink: zn.shrink > 0 ? 1 : 0,
        alive: this.trainers().filter(p => !p.dead).length,
        over: Math.ceil(this.over),
        round: this.round,
      };
      return { t: this.time, p: P, pr, z, br, fx: this.fx.length > BUDGET.fx ? this.fx.slice(-BUDGET.fx) : this.fx, day: +this.daylight().toFixed(3), sky: this.sky.map(s => s.k) };
    }
    mine(p) {
      let spec = 0;
      if (p.dead) {
        const k = this.players.get(p.killerId);
        spec =
          k && !k.dead
            ? k.id
            : (this.trainers()
                .filter(q => !q.dead)
                .sort((a, b) => b.exp - a.exp)[0]?.id ?? 0);
      }
      return {
        id: p.id,
        moves: p.moves,
        cd: p.cd.map(c => Math.max(0, +c.toFixed(2))),
        pending: p.pending,
        exp: p.exp,
        lo: this.expAt(p.sp, p.lvl),
        hi: p.lvl < 100 ? this.expAt(p.sp, p.lvl + 1) : p.exp,
        killer: p.killer,
        dead: p.dead,
        deadT: p.deadT,
        st: p.st,
        temp: p.temp && { k: p.temp.k, t: Math.ceil(p.temp.t) },
        ab: p.ab,
        stat: p.stat,
        mh: p.mh,
        iv: p.iv,
        nat: p.nat,
        up: p.up,
        pts: p.pts,
        dcd: Math.max(0, +p.dodgeCd.toFixed(2)),
        dmax: clamp(1 + Math.sqrt(p.kg) / 8 + p.r / 60, 1.2, 4.5),
        wx: p.wx && { t: p.wx.t, s: Number.isFinite(p.wx.time) ? Math.ceil(p.wx.time) : 0 },
        item: p.item,
        balls: p.balls,
        streak: p.streak,
        swapCd: Math.max(0, +p.swapCd.toFixed(1)),
        place: p.place,
        spec,
        mode: this.mode,
        team: p.team || null,
        th: this.teamsOn ? teamScores(this.players.values()) : null,
        biome: this.biomeAt(p.x, p.y),
        region: this.regionOf(p.x, p.y),
        town: p.town,
        party: p.party.map(m => ({ sp: m.sp, form: m.form, lvl: m.lvl, hp: Math.ceil(m.hp), mh: m.mh, sh: m.shiny ? 1 : 0, fainted: m.fainted ? 1 : 0, item: m.item })),
      };
    }
  };
}
