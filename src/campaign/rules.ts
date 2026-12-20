// Pelin säännöt. Ei tiedä kartasta, selaimesta eikä GPS:stä: syötteenä komentajan sijainti ja käskyt.
// Tila (state) on pelkkää JSONia, joten sen voi tallentaa ja myöhemmin jakaa moninpelissä.
import type { GeoCoordinate, Vec2 } from '../core/geo';
import { Grid } from './terrain';

export type BuildingType = 'castle' | 'barracks' | 'tower' | 'fortress';
export type UnitType = 'sword' | 'archer' | 'orc' | 'troll';
/** 0 = pelaaja, 1 = örkit */
export type Side = 0 | 1;
interface BuildingDef { name: string; icon: string; cost: number; hp: number; time: number; range?: number; dps?: number }
interface UnitDef { name: string; icon: string; hp: number; dps: number; range: number; speed: number; cost?: number; time?: number; reward?: number }
export interface Commander extends Vec2 { hp: number; down: boolean }
export interface Building extends Vec2 { id: number; type: BuildingType; side: Side; hp: number; left: number; queue: UnitType[]; train: number }
export interface Unit extends Vec2 { id: number; type: UnitType; side: Side; hp: number }
export type Order = { type: 'guard' } | ({ type: 'move' } & Vec2);
/** Kasvaa, kun maaston luku paranee: vanhempien tallennusten maasto luetaan uudelleen. */
export const TERRAIN_VERSION = 2;
export interface CampaignState {
  terrain?: number;
  v: 1; center: GeoCoordinate; size: number; cells: string; time: number; phase: 'setup' | 'play' | 'won' | 'lost';
  gold: number; rangeLevel: number; commander: Commander; buildings: Building[]; units: Unit[]; order: Order;
  wave: number; nextWave: number; nextId: number; kills: number;
}
type Attacker = Vec2 & { side: Side };
type Target = Unit | Building | Commander;

export const BUILDINGS: Record<BuildingType, BuildingDef> = {
  castle: { name: 'Linna', icon: '🏰', cost: 0, hp: 800, time: 10, range: 60, dps: 8 },
  barracks: { name: 'Kasarmi', icon: '⛺', cost: 100, hp: 300, time: 20 },
  tower: { name: 'Torni', icon: '🗼', cost: 80, hp: 250, time: 15, range: 90, dps: 14 },
  fortress: { name: 'Örkkilinnake', icon: '🌋', cost: 0, hp: 900, time: 0, range: 50, dps: 10 },
};
export const UNITS: Record<UnitType, UnitDef> = {
  sword: { name: 'Miekkamies', icon: '🗡️', cost: 40, hp: 70, dps: 10, range: 9, speed: 2.6, time: 6 },
  archer: { name: 'Jousimies', icon: '🏹', cost: 55, hp: 40, dps: 8, range: 45, speed: 2.6, time: 8 },
  orc: { name: 'Örkki', icon: '👹', hp: 55, dps: 8, range: 9, speed: 2.2, reward: 10 },
  troll: { name: 'Peikko', icon: '🐗', hp: 220, dps: 18, range: 11, speed: 1.6, reward: 40 },
};
export const RULES = {
  startGold: 150, income: 2, commanderHp: 100, commanderRegen: 1, spacing: 25, maxUnits: 30, sight: 55,
  buildRange: [60, 100, 150, 220], rangeCost: [120, 220, 350], firstWave: 100, waveEvery: 80, reviveRange: 35,
};

const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

const isBuilding = (t: Target): t is Building => 'type' in t && t.type in BUILDINGS;

export function newGame(center: GeoCoordinate, size: number, cells: Uint8Array): CampaignState {
  return {
    v: 1, terrain: TERRAIN_VERSION, center, size, cells: cells.join(''), time: 0, phase: 'setup', gold: RULES.startGold, rangeLevel: 0,
    commander: { x: 0, y: 0, hp: RULES.commanderHp, down: false }, buildings: [], units: [],
    order: { type: 'guard' }, wave: 0, nextWave: 0, nextId: 1, kills: 0,
  };
}

export class Game {
  readonly grid: Grid;
  /** Viestit käyttöliittymälle. */
  events: string[] = [];
  /** Laukaukset viime askeleelta, vain piirtoa varten. */
  shots: { a: Vec2; b: Vec2; side: Side }[] = [];
  private fields = new Map<number, Float32Array>();

  constructor(readonly s: CampaignState, private readonly random: () => number = Math.random) {
    this.grid = new Grid(s.size, Uint8Array.from(s.cells, Number));
  }

  get buildRange() { return RULES.buildRange[this.s.rangeLevel]; }
  get castle() { return this.s.buildings.find(b => b.type === 'castle'); }
  get fortress() { return this.s.buildings.find(b => b.type === 'fortress'); }
  get over() { return this.s.phase === 'won' || this.s.phase === 'lost'; }
  army() { return this.s.units.filter(u => u.side === 0); }

  moveCommander(p: Vec2): void {
    const h = this.grid.size / 2, c = this.s.commander;
    c.x = Math.max(-h, Math.min(h, p.x));
    c.y = Math.max(-h, Math.min(h, p.y));
  }

  /** Palauttaa syyn, miksi ei voi rakentaa, tai null. */
  whyNotBuild(type: BuildingType, p: Vec2): string | null {
    const s = this.s, d = BUILDINGS[type];
    if (this.over) return 'Peli on päättynyt';
    if (s.commander.down) return 'Komentaja on kaatunut. Kävele linnaan toipumaan.';
    if (type === 'castle' && this.castle) return 'Sinulla on jo linna';
    if (type !== 'castle' && !this.castle) return 'Rakenna ensin linna';
    if (!this.grid.inside(p)) return 'Paikka on pelialueen ulkopuolella';
    const away = dist(s.commander, p);
    if (away > this.buildRange) return `Liian kaukana: ${Math.round(away)} m, käskysi kantaa ${this.buildRange} m`;
    if (!this.grid.passable(this.grid.index(p))) return `Tähän ei voi rakentaa (${this.grid.info(p).name})`;
    if (s.buildings.some(b => dist(b, p) < RULES.spacing)) return 'Liian lähellä toista rakennusta';
    if (s.gold < d.cost) return `Kulta ei riitä (${d.cost})`;
    return null;
  }

  build(type: BuildingType, p: Vec2): string | null {
    const why = this.whyNotBuild(type, p);
    if (why) return why;
    this.s.gold -= BUILDINGS[type].cost;
    this.addBuilding(type, 0, p);
    if (type === 'castle') this.start(p);
    return null;
  }

  addBuilding(type: BuildingType, side: Side, p: Vec2): Building {
    const d = BUILDINGS[type];
    const b: Building = { id: this.s.nextId++, type, side, x: p.x, y: p.y, hp: d.time ? d.hp * 0.2 : d.hp, left: d.time, queue: [], train: 0 };
    this.s.buildings.push(b);
    return b;
  }

  /** Linnan paikka ratkaisee, minne vihollinen asettuu: kauas, mutta niin että sieltä pääsee perille. */
  private start(castle: Vec2): void {
    const g = this.grid, field = g.distanceField(g.index(castle)), want = g.size * 0.42, spots: number[] = [];
    let far = g.index(castle), farD = 0;
    for (let i = 0; i < field.length; i++) {
      if (!isFinite(field[i])) continue;
      const d = dist(g.center(i), castle);
      if (d > farD) { farD = d; far = i; }
      if (d > want && d < want * 1.35) spots.push(i);
    }
    const at = spots.length ? spots[Math.floor(this.random() * spots.length)] : far;
    this.addBuilding('fortress', 1, g.center(at));
    this.s.phase = 'play';
    this.s.nextWave = this.s.time + RULES.firstWave;
    this.events.push('Örkit ovat pystyttäneet linnakkeen alueelle!');
  }

  whyNotTrain(type: UnitType): string | null {
    if (this.over) return 'Peli on päättynyt';
    if (this.s.commander.down) return 'Komentaja on kaatunut. Kävele linnaan toipumaan.';
    if (!this.freeBarracks()) return this.s.buildings.some((b) => b.side === 0 && b.type === 'barracks') ? 'Kasarmi ei ole vielä valmis' : 'Rakenna ensin kasarmi';
    const queued = this.s.buildings.reduce((n, b) => n + b.queue.length, 0);
    if (this.army().length + queued >= RULES.maxUnits) return `Joukkoja voi olla enintään ${RULES.maxUnits}`;
    if (this.s.gold < UNITS[type].cost!) return `Kulta ei riitä (${UNITS[type].cost})`;
    return null;
  }
  private freeBarracks(): Building | undefined {
    return this.s.buildings.filter(b => b.type === 'barracks' && b.left <= 0).sort((a, b) => a.queue.length - b.queue.length)[0];
  }
  train(type: UnitType): string | null {
    const why = this.whyNotTrain(type);
    if (why) return why;
    this.s.gold -= UNITS[type].cost!;
    this.freeBarracks()!.queue.push(type);
    return null;
  }

  whyNotUpgrade(): string | null {
    const cost = RULES.rangeCost[this.s.rangeLevel];
    if (this.over) return 'Peli on päättynyt';
    if (cost === undefined) return 'Käskyn kantama on jo suurin mahdollinen';
    if (!this.castle || this.castle.left > 0) return 'Rakenna ensin linna';
    if (this.s.gold < cost) return `Kulta ei riitä (${cost})`;
    return null;
  }
  upgradeRange(): string | null {
    const why = this.whyNotUpgrade();
    if (why) return why;
    this.s.gold -= RULES.rangeCost[this.s.rangeLevel++];
    return null;
  }

  command(order: Order): void { this.s.order = order; }

  spawn(type: UnitType, side: Side, near: Vec2): Unit {
    const g = this.grid, nb = g.neighbours(g.nearestPassable(g.index(near)), []);
    const c = nb.length ? g.center(nb[Math.floor(this.random() * nb.length)]) : near;
    const u: Unit = { id: this.s.nextId++, type, side, x: c.x + (this.random() - 0.5) * 6, y: c.y + (this.random() - 0.5) * 6, hp: UNITS[type].hp };
    this.s.units.push(u);
    return u;
  }

  private field(p: Vec2): Float32Array {
    const t = this.grid.nearestPassable(this.grid.index(p));
    let f = this.fields.get(t);
    if (!f) {
      f = this.grid.distanceField(t);
      if (this.fields.size > 24) this.fields.delete(this.fields.keys().next().value!);
      this.fields.set(t, f);
    }
    return f;
  }

  tick(dt: number): void {
    const s = this.s;
    this.shots = [];
    if (s.phase !== 'play') return;
    s.time += dt;
    this.economy(dt);
    this.commanderTick(dt);
    this.waves();
    for (const b of s.buildings) this.buildingTick(b, dt);
    for (const u of s.units) if (u.hp > 0) this.unitTick(u, dt);
    this.cleanup();
  }

  private economy(dt: number): void {
    const s = this.s;
    if (this.castle && this.castle.left <= 0) s.gold += RULES.income * dt;
    for (const b of s.buildings) {
      const d = BUILDINGS[b.type];
      if (b.left > 0) {
        b.left -= dt;
        b.hp = Math.min(d.hp, b.hp + d.hp * 0.8 * dt / d.time);
        if (b.left <= 0) this.events.push(`${d.name} on valmis`);
      } else if (b.queue.length) {
        b.train += dt;
        if (b.train >= UNITS[b.queue[0]].time!) { b.train = 0; this.spawn(b.queue.shift()!, 0, b); }
      }
    }
  }

  private commanderTick(dt: number): void {
    const c = this.s.commander, castle = this.castle;
    const home = castle && castle.left <= 0 && dist(c, castle) < RULES.reviveRange;
    if (!c.down) c.hp = Math.min(RULES.commanderHp, c.hp + RULES.commanderRegen * (home ? 5 : 1) * dt);
    else if (home) {
      c.down = false;
      c.hp = RULES.commanderHp / 2;
      this.events.push('Komentaja on taas jaloillaan');
    }
  }

  private waves(): void {
    const s = this.s, f = this.fortress;
    if (!f || s.time < s.nextWave) return;
    s.wave++;
    s.nextWave = s.time + RULES.waveEvery;
    const n = Math.min(14, 1 + s.wave);
    for (let i = 0; i < n; i++) this.spawn('orc', 1, f);
    if (s.wave % 4 === 0) for (let i = 0; i < s.wave / 4; i++) this.spawn('troll', 1, f);
    this.events.push(`Hyökkäysaalto ${s.wave} lähestyy!`);
  }

  /** Lähin vihollinen kantaman sisällä: joukot ja komentaja ensin, sitten rakennukset. */
  private targetFor(me: Attacker, range: number): Target | null {
    let best = null as Target | null, bd = range;
    const consider = (t: Target, extra: number) => { const d = dist(me, t) - extra; if (d < bd) { bd = d; best = t; } };
    for (const u of this.s.units) if (u.side !== me.side && u.hp > 0) consider(u, 0);
    if (me.side === 1 && !this.s.commander.down) consider(this.s.commander, 0);
    if (best) return best;
    for (const b of this.s.buildings) if (b.side !== me.side && b.hp > 0) consider(b, 8);
    return best;
  }

  private hit(from: Attacker, to: Target, amount: number): void {
    to.hp -= amount * (isBuilding(to) ? 1 : this.grid.info(to).cover);
    this.shots.push({ a: { x: from.x, y: from.y }, b: { x: to.x, y: to.y }, side: from.side });
    const c = this.s.commander;
    if (to === c && c.hp <= 0 && !c.down) {
      c.hp = 0;
      c.down = true;
      this.events.push('Komentaja kaatui! Kävele linnaan toipumaan.');
    }
  }

  private buildingTick(b: Building, dt: number): void {
    const d = BUILDINGS[b.type];
    if (!d.dps || !d.range || b.left > 0 || b.hp <= 0) return;
    const t = this.targetFor(b, d.range);
    if (t && !isBuilding(t)) this.hit(b, t, d.dps * dt);
  }

  private unitTick(u: Unit, dt: number): void {
    const d = UNITS[u.type], t = this.targetFor(u, d.range);
    if (t) { this.hit(u, t, d.dps * dt); return; }
    const goal = this.goalFor(u);
    if (goal && dist(u, goal.p) > goal.stop) this.stepTowards(u, goal.p, d.speed * dt);
  }

  private goalFor(u: Unit): { p: Vec2; stop: number } | null {
    const s = this.s, here = this.grid.index(u);
    // Kohteen luo lähdetään vain, jos sinne pääsee (ei esimerkiksi lahden yli).
    const near = this.targetFor(u, RULES.sight), seen = near && isFinite(this.field(near)[here]) ? near : null;
    if (u.side === 1) {
      if (seen) return { p: seen, stop: 5 };
      let best: Building | null = null, bd = Infinity;
      for (const b of s.buildings) if (b.side === 0) { const v = this.field(b)[here]; if (v < bd) { bd = v; best = b; } }
      return best && { p: best, stop: 5 };
    }
    // Omat joukot eivät lähde kauas käskypaikasta vihollisen perään.
    const leader = s.commander.down && this.castle ? this.castle : s.commander;
    const post = s.order.type === 'guard' ? leader : s.order;
    if (seen && dist(seen, post) < RULES.sight * 1.3) return { p: seen, stop: 5 };
    return { p: post, stop: 8 + (u.id % 5) * 4 };
  }

  stepTowards(u: Unit, p: Vec2, move: number): void {
    const g = this.grid, f = this.field(p);
    let left = move;
    for (let guard = 0; guard < 6 && left > 0.01; guard++) {
      const i = g.index(u);
      if (!isFinite(f[i])) return;
      let best = i;
      for (const j of g.neighbours(i, [])) if (f[j] < f[best]) best = j;
      const aim = best === i ? (g.passable(g.index(p)) ? p : g.center(i)) : g.center(best);
      const d = dist(u, aim), speed = g.info(u).speed || 0.3;
      if (d < 0.01) return;
      const step = Math.min(d, left * speed);
      const q = { x: u.x + (aim.x - u.x) / d * step, y: u.y + (aim.y - u.y) / d * step };
      if (!g.passable(g.index(q))) {   // ruudun reunalta viistoon: ensin oman ruudun keskelle
        const c = g.center(i);
        u.x += (c.x - u.x) * 0.5;
        u.y += (c.y - u.y) * 0.5;
        return;
      }
      u.x = q.x;
      u.y = q.y;
      left -= step / speed;
    }
  }

  private cleanup(): void {
    const s = this.s;
    for (const u of s.units) if (u.hp <= 0 && u.side === 1) { s.gold += UNITS[u.type].reward ?? 0; s.kills++; }
    s.units = s.units.filter(u => u.hp > 0);
    for (const b of s.buildings) if (b.hp <= 0) this.events.push(`${BUILDINGS[b.type].name} tuhoutui`);
    s.buildings = s.buildings.filter(b => b.hp > 0);
    if (!this.castle) s.phase = 'lost';
    else if (!this.fortress) s.phase = 'won';
  }
}
