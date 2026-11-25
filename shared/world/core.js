// WorldCore: core methods, mixed into World by sim.js.
import {
  BIOMES,
  BOSS_EVERY,
  BOT_NAMES,
  CELL,
  DAY,
  FAR,
  HELD,
  HELD_NAMES,
  MAP,
  NEAR,
  ORBS,
  REGIONS,
  RS,
  SKIES,
  SOLID,
  STONES,
  T,
  TILE,
  WILDS,
  WORLD,
  clamp,
  genMap,
  prep,
  randomSeed,
  rng,
  starterList,
} from './util.js';
import { BOT_TIERS, pickTeam } from '../rules.js';

/**
 * The base layer of the World chain: state, ticking and lookups. `Base` is left loose on purpose, so
 * this layer can call the methods that later layers add (step, spawnTiered, …) without a cycle.
 * @param {new (...args: any[]) => any} [Base]
 */
export function WorldCore(Base = class {}) {
  return class extends Base {
    /**
     * @param {any} data the fetched game data (`data/game.json` or a fixture)
     * @param {{seed?: number, wilds?: number, mode?: string, quiet?: boolean, teams?: boolean, tier?: string}} [opts]
     */
    constructor(data, { seed = randomSeed(), wilds = WILDS, mode = 'ffa', quiet = false, teams = false, tier = 'normal' } = {}) {
      super();
      this.d = prep(data);
      this.seed = seed;
      // Every random choice below draws from this stream, so a seed plus an input log is a replay.
      this.rand = rng(seed);
      this.mode = mode;
      // Quiet (explore) mode: a trainer cannot be knocked out and wilds ignore them until they strike first.
      this.quiet = !!quiet;
      // Team mode: trainers are split into two sides with friendly fire off. The rules live in shared/rules.js.
      this.teamsOn = !!teams;
      // Bot difficulty for every bot this world adds; per-player opts.tier still wins. See BOT_TIERS.
      this.botTier = BOT_TIERS[tier] ? tier : 'normal';
      // Lazily generated chunk world; everything that lives in it spawns around players.
      this.world = genMap(seed);
      this.map = this.world;
      this.towns = this.world.towns;
      this.players = new Map();
      this.proj = [];
      this.zones = [];
      this.strikes = [];
      this.orbs = new Map();
      this.pending = [];
      this.og = new Map();
      this.fx = [];
      this.added = [];
      this.removed = [];
      this.nid = 1;
      this.oid = 1;
      this.pid = 1;
      this.time = 0;
      this.ambient = 0;
      this.round = 1;
      this.over = 0;
      this.wildTarget = wilds;
      this.bossT = BOSS_EVERY / 2;
      this.starters = starterList(data);
      this.starterSet = new Set(this.starters);
      this.legends = Object.keys(data.species).filter(n => data.species[n].leg && data.pokemon[data.species[n].base]);
      this.legendSet = new Set(this.legends);
      if (mode === 'br') this.initZone();
      this.sky = REGIONS.map(() => ({ k: 'clear', t: 20 + this.rand() * 60 }));
      if (mode !== 'br') this.spawnLeaders();
    }
    // Seeded helpers: the sim never touches host randomness.
    pick(a) {
      return a[(this.rand() * a.length) | 0];
    }
    rollItem() {
      const r = this.rand();
      if (r < 0.88) return 'e';
      if (r < 0.92) return r < 0.905 ? 'oran-berry' : r < 0.915 ? 'sitrus-berry' : 'lum-berry';
      if (r < 0.926) return 'rare-candy';
      if (r < 0.946) return this.pick(STONES);
      if (r < 0.955) return 'mega';
      if (r < 0.964) return 'dmax';
      if (r < 0.98) return 'poke-ball';
      return this.pick(HELD_NAMES);
    }
    tile(x, y) {
      return this.world.tile(Math.floor(x / TILE), Math.floor(y / TILE));
    }
    biomeAt(x, y) {
      return this.world.biome((x / TILE) | 0, (y / TILE) | 0);
    }
    regionOf(x, y) {
      return this.world.regionAt(clamp((x / TILE) | 0, 0, MAP - 1), clamp((y / TILE) | 0, 0, MAP - 1));
    }
    // Living things cluster around anchors (humans, or bots when nobody is playing) so the huge world stays lively where it matters.
    anchors() {
      const t = this.time;
      if (this.anchorT !== t) {
        this.anchorT = t;
        const humans = [...this.players.values()].filter(p => !p.bot && !p.dead);
        this.anchorList = humans.length ? humans : [...this.players.values()].filter(p => p.bot && !p.wild && !p.npc && !p.dead).slice(0, 3);
      }
      return this.anchorList;
    }
    nearAnchor(x, y, d) {
      return this.anchors().some(a => Math.abs(a.x - x) < d && Math.abs(a.y - y) < d);
    }
    nearSpot(p, x, y, r0, r1) {
      for (let i = 0; i < 60; i++) {
        const a = this.rand() * Math.PI * 2,
          d = r0 + this.rand() * (r1 - r0),
          sx = clamp(x + Math.cos(a) * d, TILE * 4, WORLD - TILE * 4),
          sy = clamp(y + Math.sin(a) * d, TILE * 4, WORLD - TILE * 4);
        if (!this.solid(p, sx, sy) && this.tile(sx, sy) !== T.LAVA && this.inZone(sx, sy, 60)) return [sx, sy];
      }
      return null;
    }
    spotNearAnchor(p, r0 = 900, r1 = NEAR) {
      const a = this.pick(this.anchors());
      return (a && this.nearSpot(p, a.x, a.y, r0, r1)) || this.freeSpot(p);
    }
    // Home region of a species = the region of the generation that introduced it.
    speciesRegion(sp) {
      const id = this.d.pokemon[this.d.species[sp].base].id;
      return Math.max(
        0,
        REGIONS.findIndex(r => r.gen.some(([lo, hi]) => id >= lo && id <= hi)),
      );
    }
    nearTown(x, y, d = 170) {
      return this.towns.find(t => Math.hypot(t.x - x, t.y - y) < d);
    }
    lavaSafe(p) {
      return p.types.includes('fire') || p.types.includes('flying') || !!p.A.hover;
    }
    solid(p, x, y) {
      const t = this.tile(x, y);
      return SOLID.has(t) || (t === T.WATER && !p?.swim) || (t === T.LAVA && (!p || (p.bot && !this.lavaSafe(p))));
    }
    expAt(sp, lvl) {
      return this.d.growth[this.d.species[sp].g][lvl];
    }
    spName(p) {
      return this.d.species[p.sp].n;
    }
    label(p) {
      return p.boss ? `Legendary ${this.spName(p)}` : p.wild ? `Wild ${this.spName(p)}` : `${p.name}'s ${this.spName(p)}`;
    }
    abName(p) {
      return this.d.abilities?.[p.ab]?.n || p.ab;
    }
    held(p) {
      return HELD[p.item] || {};
    }
    trainers() {
      return [...this.players.values()].filter(p => !p.wild && !p.npc);
    }
    crowded(p, x, y, d) {
      for (const q of this.players.values()) if (q !== p && !q.dead && !q.wild && Math.hypot(q.x - x, q.y - y) < d) return true;
      return false;
    }
    inZone(x, y, margin = 0) {
      const z = this.zone;
      return !z || Math.hypot(x - z.x, y - z.y) < z.r - margin;
    }
    freeSpot(p, prefer, region) {
      if (this.zone) return this.nearSpot(p, this.zone.x, this.zone.y, 0, this.zone.r - 100) || [this.zone.x, this.zone.y];
      if (region === undefined) region = (this.rand() * REGIONS.length) | 0;
      const [ox, oy] = this.world.regionBox(region),
        span = RS;
      for (let i = 0; i < 200; i++) {
        const x = TILE * (ox + 8 + this.rand() * (span - 16)),
          y = TILE * (oy + 8 + this.rand() * (span - 16));
        if (this.solid(p, x, y) || this.tile(x, y) === T.LAVA) continue;
        if (i < 160 && !this.inZone(x, y, 60)) continue;
        if (prefer !== undefined && i < 80 && this.tile(x, y) !== prefer) continue;
        if (p && !p.wild && i < 120 && this.crowded(p, x, y, 700)) continue;
        return [x, y];
      }
      return this.zone ? [this.zone.x, this.zone.y] : [WORLD / 2, WORLD / 2];
    }
    spawnOrb(k, x, y, v = 1) {
      const o = { id: this.oid++, k, x, y, v };
      if (!k) {
        o.k = this.rollItem();
        [o.x, o.y] = this.spotNearAnchor(null, 150, NEAR);
        o.a = 1;
        this.ambient++;
      }
      o.x = Math.round(clamp(o.x, TILE * 3, WORLD - TILE * 3));
      o.y = Math.round(clamp(o.y, TILE * 3, WORLD - TILE * 3));
      o.ck = ((o.x / CELL) | 0) * 1000 + ((o.y / CELL) | 0);
      if (!this.og.has(o.ck)) this.og.set(o.ck, new Set());
      this.og.get(o.ck).add(o);
      this.orbs.set(o.id, o);
      this.added.push(o);
    }
    removeOrb(o) {
      this.orbs.delete(o.id);
      this.og.get(o.ck)?.delete(o);
      this.removed.push(o.id);
      if (o.a) this.ambient--;
    }
    // Orbs live in a coarse grid so pickups and bot foraging only look at nearby cells.
    *orbsNear(x, y, rad) {
      const x0 = ((x - rad) / CELL) | 0,
        x1 = ((x + rad) / CELL) | 0,
        y0 = ((y - rad) / CELL) | 0,
        y1 = ((y + rad) / CELL) | 0;
      for (let cx = Math.max(0, x0); cx <= x1; cx++)
        for (let cy = Math.max(0, y0); cy <= y1; cy++) {
          const b = this.og.get(cx * 1000 + cy);
          if (b) yield* b;
        }
    }
    addPlayer(name, sp, o = {}) {
      const p = { id: this.nid++, name, bot: !!(o.bot || o.wild || o.npc), wild: !!o.wild, boss: !!o.boss, kills: 0, pref: sp, opts: o.opts || {}, npc: o.npc || null };
      if (this.teamsOn && !o.wild && !o.npc) p.team = o.team || pickTeam(this.players.values());
      p.tier = p.bot && !p.wild && !p.npc ? (BOT_TIERS[o.tier] ? o.tier : this.botTier) : null;
      this.players.set(p.id, p);
      this.reset(p, sp, o.lvl || 5, o.at || (p.bot ? [0, 0] : null));
      return p;
    }
    addBots(n) {
      for (let i = 0; i < n; i++) this.spawnTiered(this.addPlayer(this.pick(BOT_NAMES), this.pick(this.starters), { bot: true }));
    }
    removePlayer(id) {
      this.players.delete(id);
    }
    setInput(p, i) {
      const n = (v, lo, hi) => (Number.isFinite(v) ? clamp(v, lo, hi) : 0);
      p.ix = n(i.ix, -1, 1);
      p.iy = n(i.iy, -1, 1);
      const L = Math.hypot(p.ix, p.iy);
      if (L > 1) {
        p.ix /= L;
        p.iy /= L;
      }
      p.aim = n(i.aim, -7, 7);
      p.ad = n(i.ad, 0, 2000) || 250;
      p.use = Number.isInteger(i.use) && i.use >= 0 && i.use < 4 ? i.use : -1;
      p.wantDodge = !!i.dodge;
      p.wantThrow = !!i.throw;
    }
    tick(dt) {
      this.time += dt;
      for (const p of this.players.values()) this.step(p, dt);
      this.stepProj(dt);
      this.stepAreas(dt);
      this.pending = this.pending.filter(c => {
        if ((c.t -= dt) > 0) return true;
        const q = this.players.get(c.q);
        if (q) this.resolveCatch(q, this.players.get(c.a), c.p);
        return false;
      });
      if (this.zone) this.stepZone(dt);
      this.stepSky(dt);
      const want = Math.min(ORBS, 1000 * Math.max(1, this.anchors().length));
      for (let i = 0; i < 40 && this.ambient < want; i++) this.spawnOrb();
      this.recycle();
      this.upkeepWild(dt);
    }
    // A few far-away ambient orbs and idle wilds are recycled each tick so population follows the players.
    recycle() {
      if (!this.orbIt) this.orbIt = this.orbs.values();
      for (let i = 0; i < 40; i++) {
        let n = this.orbIt.next();
        if (n.done) {
          this.orbIt = this.orbs.values();
          n = this.orbIt.next();
          if (n.done) break;
        }
        if (n.value.a && !this.nearAnchor(n.value.x, n.value.y, FAR)) this.removeOrb(n.value);
      }
      if (this.rand() < 0.2) for (const p of this.players.values()) if (p.wild && !p.boss && !p.aggro && !this.nearAnchor(p.x, p.y, FAR)) this.players.delete(p.id);
    }
    daylight() {
      return 0.5 - 0.5 * Math.cos((this.time / DAY) * Math.PI * 2 + Math.PI * 0.6);
    }
    isNight() {
      return this.daylight() < 0.3;
    }
    stepSky(dt) {
      this.sky.forEach((s, i) => {
        if ((s.t -= dt) > 0) return;
        const mix = REGIONS[i].mix.map(b => BIOMES[b].n),
          own = [];
        if (mix.includes('Snowfield')) own.push('snow');
        if (mix.includes('Desert')) own.push('sand');
        if (mix.filter(n => n === 'Islands' || n === 'Beach').length) own.push('rain');
        if (mix.includes('Volcano')) own.push('sun');
        const k = this.pick([...SKIES, ...own, ...own]);
        if (k !== s.k && k !== 'clear')
          this.fx.push({
            k: 'feed',
            s: `${REGIONS[i].n}: ${{ rain: 'It started to rain', sun: 'The sunlight turned harsh', sand: 'A sandstorm kicked up', snow: 'It started to snow', fog: 'A thick fog rolled in' }[k]}!`,
            sky: 1,
          });
        s.k = k;
        s.t = 70 + this.rand() * 80;
      });
    }
    skyAt(x, y) {
      return this.sky[this.regionOf(x, y)].k;
    }
    flush() {
      this.fx = [];
      this.added = [];
      this.removed = [];
    }
  };
}
