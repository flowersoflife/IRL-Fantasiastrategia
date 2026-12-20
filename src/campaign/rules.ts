// Pelin säännöt. Ei tiedä kartasta, selaimesta eikä GPS:stä: syötteenä komentajan sijainti ja käskyt.
// Tila (state) on pelkkää JSONia, joten sen voi tallentaa ja myöhemmin jakaa moninpelissä.
import type { GeoCoordinate, Vec2 } from '../core/geo';
import { Grid } from './terrain';

export type BuildingType = 'castle' | 'mine' | 'barracks' | 'range' | 'stable' | 'mages' | 'tower' | 'fortress' | 'camp' | 'kennel' | 'cave' | 'totem';
export type UnitType = 'sword' | 'archer' | 'rider' | 'mage' | 'orc' | 'wolf' | 'troll';
/** 0 = pelaaja, 1 = örkit */
export type Side = 0 | 1;
/** unit, every ja cap: rakennus tuottaa joukkoa itsestään every sekunnin välein, kunnes sillä on cap elossa. */
interface BuildingDef { name: string; icon: string; info: string; cost: number; hp: number; time: number; range?: number; dps?: number; unit?: UnitType; every?: number; cap?: number; income?: number }
interface UnitDef { name: string; plural: string; icon: string; hp: number; dps: number; range: number; speed: number; splash?: number; reward: number }
export interface Commander extends Vec2 { hp: number; down: boolean }
/** Bottivastustaja: kulkee kartalla, rakennuttaa, käskee joukkojaan ja taistelee itsekin. */
export interface Warlord extends Commander { gold: number; built: number; attacks: number; force: number; think: number; back: number; until: number; goal: Vec2; site: Vec2 | null; order: Order }
export interface Building extends Vec2 { id: number; type: BuildingType; side: Side; hp: number; left: number; train: number }
export interface Unit extends Vec2 { id: number; type: UnitType; side: Side; hp: number; home: number }
/** guard = seuraa johtajaa, home = puolustaa linnaa, attack = lähin vihollisen rakennus, move = annettu paikka */
export type Order = { type: 'guard' | 'home' | 'attack' } | ({ type: 'move' } & Vec2);
/** Kasvaa, kun maaston luku paranee: vanhempien tallennusten maasto luetaan uudelleen. */
export const TERRAIN_VERSION = 2;
export const PLAYER_UNITS = ['sword', 'archer', 'rider', 'mage'] as const;
export type PlayerUnit = (typeof PLAYER_UNITS)[number];
/** Rakennukset, jotka komentaja voi rakennuttaa linnan jälkeen. */
export const PLAYER_BUILDINGS: BuildingType[] = ['barracks', 'range', 'stable', 'mages', 'mine', 'tower'];
export interface CampaignState {
  terrain?: number;
  v: 2; center: GeoCoordinate; size: number; cells: string; time: number; phase: 'setup' | 'play' | 'won' | 'lost';
  /** Miksi peli päättyi (näytetään loppuruudussa). */
  reason?: string;
  gold: number; rangeLevel: number; commander: Commander; warlord: Warlord; buildings: Building[]; units: Unit[];
  orders: Record<PlayerUnit, Order>; nextId: number; kills: number;
}
type Attacker = Vec2 & { side: Side };
type Target = Unit | Building | Commander;

export const BUILDINGS: Record<BuildingType, BuildingDef> = {
  castle: { name: 'Linna', icon: '🏰', info: 'tuottaa kultaa ja puolustautuu', cost: 0, hp: 1200, time: 8, range: 60, dps: 14, income: 2 },
  mine: { name: 'Kultakaivos', icon: '⛏️', info: 'tuottaa lisää kultaa', cost: 90, hp: 200, time: 12, income: 1 },
  barracks: { name: 'Kasarmi', icon: '⛺', info: 'tuottaa miekkamiehiä', cost: 100, hp: 300, time: 12, unit: 'sword', every: 12, cap: 6 },
  range: { name: 'Ampumarata', icon: '🎯', info: 'tuottaa jousimiehiä', cost: 120, hp: 260, time: 14, unit: 'archer', every: 15, cap: 5 },
  stable: { name: 'Ratsutalli', icon: '🐴', info: 'tuottaa nopeita ratsureita', cost: 160, hp: 300, time: 16, unit: 'rider', every: 20, cap: 4 },
  mages: { name: 'Velhotorni', icon: '🔮', info: 'tuottaa velhoja, joiden loitsu osuu moneen', cost: 220, hp: 240, time: 20, unit: 'mage', every: 28, cap: 3 },
  tower: { name: 'Vartiotorni', icon: '🗼', info: 'ampuu lähestyviä vihollisia', cost: 80, hp: 280, time: 12, range: 90, dps: 14 },
  fortress: { name: 'Örkkilinnake', icon: '🌋', info: 'tuhoa tämä, niin voitat', cost: 0, hp: 1500, time: 0, range: 55, dps: 14 },
  camp: { name: 'Örkkileiri', icon: '🛖', info: 'tuottaa örkkejä', cost: 100, hp: 280, time: 14, unit: 'orc', every: 15, cap: 5 },
  kennel: { name: 'Susitarha', icon: '🦴', info: 'tuottaa susia', cost: 140, hp: 240, time: 16, unit: 'wolf', every: 18, cap: 4 },
  cave: { name: 'Peikkoluola', icon: '🪨', info: 'tuottaa peikkoja', cost: 220, hp: 380, time: 22, unit: 'troll', every: 45, cap: 2 },
  totem: { name: 'Luutotemi', icon: '💀', info: 'ampuu lähestyviä', cost: 90, hp: 240, time: 14, range: 80, dps: 11 },
};
export const UNITS: Record<UnitType, UnitDef> = {
  sword: { name: 'Miekkamies', plural: 'Miekkamiehet', icon: '🗡️', hp: 75, dps: 10, range: 9, speed: 2.6, reward: 8 },
  archer: { name: 'Jousimies', plural: 'Jousimiehet', icon: '🏹', hp: 42, dps: 8, range: 45, speed: 2.6, reward: 8 },
  rider: { name: 'Ratsuri', plural: 'Ratsurit', icon: '🐎', hp: 95, dps: 13, range: 10, speed: 5, reward: 12 },
  mage: { name: 'Velho', plural: 'Velhot', icon: '🧙', hp: 45, dps: 13, range: 40, speed: 2.3, splash: 16, reward: 15 },
  orc: { name: 'Örkki', plural: 'Örkit', icon: '👹', hp: 62, dps: 9, range: 9, speed: 2.4, reward: 8 },
  wolf: { name: 'Susi', plural: 'Sudet', icon: '🐺', hp: 48, dps: 10, range: 9, speed: 4.6, reward: 8 },
  troll: { name: 'Peikko', plural: 'Peikot', icon: '🐗', hp: 240, dps: 19, range: 11, speed: 1.8, reward: 30 },
};
export const WARLORD = { name: 'Gorak', title: 'örkkipäällikkö', icon: '👺', hp: 320, dps: 16, range: 11, speed: 2.8, regen: 1, away: 60, reward: 80, gold: 150, income: 2.6, buildRange: 25, attackTime: 110, pause: 70 };
/** Järjestys, jossa Gorak rakennuttaa. */
const WARLORD_PLAN: BuildingType[] = ['camp', 'kennel', 'totem', 'camp', 'cave', 'totem', 'kennel', 'camp', 'cave'];
export const RULES = {
  startGold: 220, commanderHp: 100, commanderRegen: 1, spacing: 25, sight: 55, maxMines: 3,
  buildRange: [60, 100, 150, 220], rangeCost: [120, 220, 350], firstAttack: 150, reviveRange: 35,
};

const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

const isBuilding = (t: Target): t is Building => 'type' in t && t.type in BUILDINGS;

export function newGame(center: GeoCoordinate, size: number, cells: Uint8Array): CampaignState {
  const guard = (): Order => ({ type: 'guard' });
  return {
    v: 2, terrain: TERRAIN_VERSION, center, size, cells: cells.join(''), time: 0, phase: 'setup', gold: RULES.startGold, rangeLevel: 0,
    commander: { x: 0, y: 0, hp: RULES.commanderHp, down: false },
    warlord: { x: 0, y: 0, hp: WARLORD.hp, down: true, gold: WARLORD.gold, built: 0, attacks: 0, force: 0, think: 0, back: 0, until: RULES.firstAttack, goal: { x: 0, y: 0 }, site: null, order: guard() },
    buildings: [], units: [], orders: { sword: guard(), archer: guard(), rider: guard(), mage: guard() }, nextId: 1, kills: 0,
  };
}

export class Game {
  readonly grid: Grid;
  /** Viestit käyttöliittymälle. */
  events: string[] = [];
  /** Laukaukset viime askeleelta, vain piirtoa varten. */
  shots: { a: Vec2; b: Vec2; side: Side }[] = [];
  private fields = new Map<number, Float32Array>();
  private regions: Int32Array | null = null;

  constructor(readonly s: CampaignState, private readonly random: () => number = Math.random) {
    this.grid = new Grid(s.size, Uint8Array.from(s.cells, Number));
  }

  get buildRange() { return RULES.buildRange[this.s.rangeLevel]; }
  get castle() { return this.s.buildings.find(b => b.type === 'castle'); }
  get fortress() { return this.s.buildings.find(b => b.type === 'fortress'); }
  get over() { return this.s.phase === 'won' || this.s.phase === 'lost'; }
  army(type?: UnitType) { return this.s.units.filter(u => u.side === 0 && (!type || u.type === type)); }
  producedBy(b: Building) { return this.s.units.filter(u => u.home === b.id).length; }
  get income() { return this.s.buildings.reduce((sum, b) => sum + (b.side === 0 && b.left <= 0 ? BUILDINGS[b.type].income ?? 0 : 0), 0); }

  moveCommander(p: Vec2): void {
    const h = this.grid.size / 2, c = this.s.commander;
    c.x = Math.max(-h, Math.min(h, p.x));
    c.y = Math.max(-h, Math.min(h, p.y));
  }

  /** Palauttaa syyn, miksi ei voi rakentaa, tai null. */
  whyNotBuild(type: BuildingType, p: Vec2): string | null {
    const s = this.s, d = BUILDINGS[type];
    if (this.over) return 'Peli on päättynyt';
    if (s.commander.down) return 'Komentaja on kaatunut.';
    if (type === 'castle' && this.castle) return 'Sinulla on jo linna';
    if (type !== 'castle' && !this.castle) return 'Rakenna ensin linna';
    if (!this.grid.inside(p)) return 'Paikka on pelialueen ulkopuolella';
    const away = dist(s.commander, p);
    if (away > this.buildRange) return `Liian kaukana: ${Math.round(away)} m, käskysi kantaa ${this.buildRange} m`;
    if (!this.grid.passable(this.grid.index(p))) return `Tähän ei voi rakentaa (${this.grid.info(p).name})`;
    if (s.buildings.some(b => dist(b, p) < RULES.spacing)) return 'Liian lähellä toista rakennusta';
    if (type === 'mine' && s.buildings.filter(b => b.type === 'mine').length >= RULES.maxMines) return `Kaivoksia voi olla enintään ${RULES.maxMines}`;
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
    const b: Building = { id: this.s.nextId++, type, side, x: p.x, y: p.y, hp: d.time ? d.hp * 0.2 : d.hp, left: d.time, train: 0 };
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
    const home = g.center(at), w = this.s.warlord;
    this.addBuilding('fortress', 1, home);
    Object.assign(w, { x: home.x, y: home.y, down: false, hp: WARLORD.hp, goal: home });
    this.s.phase = 'play';
    this.events.push(`${WARLORD.name}, ${WARLORD.title}, pystytti linnakkeen alueelle!`);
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

  /** Käsky yhdelle joukkolajille tai kaikille. */
  command(order: Order, who: PlayerUnit | 'all' = 'all'): void {
    for (const type of who === 'all' ? PLAYER_UNITS : [who]) this.s.orders[type] = order;
  }

  spawn(type: UnitType, side: Side, near: Vec2, home = 0): Unit {
    const g = this.grid, nb = g.neighbours(g.nearestPassable(g.index(near)), []);
    const c = nb.length ? g.center(nb[Math.floor(this.random() * nb.length)]) : near;
    const u: Unit = { id: this.s.nextId++, type, side, x: c.x + (this.random() - 0.5) * 6, y: c.y + (this.random() - 0.5) * 6, hp: UNITS[type].hp, home };
    this.s.units.push(u);
    return u;
  }

  private field(p: Vec2): Float32Array {
    const t = this.grid.nearestPassable(this.grid.index(p));
    let f = this.fields.get(t);
    if (!f) {
      f = this.grid.distanceField(t);
      if (this.fields.size > 60) this.fields.delete(this.fields.keys().next().value!);
      this.fields.set(t, f);
    }
    return f;
  }

  /** Pääseekö maitse perille? Alueet, joiden välissä on vettä, saavat eri numeron. */
  private reachable(a: Vec2, b: Vec2): boolean {
    const g = this.grid;
    if (!this.regions) {
      const r = (this.regions = new Int32Array(g.cells.length));
      for (let i = 0, id = 0; i < r.length; i++) {
        if (r[i] || !g.passable(i)) continue;
        const stack = [i];
        r[i] = ++id;
        while (stack.length) for (const j of g.neighbours(stack.pop()!, [])) if (!r[j]) { r[j] = id; stack.push(j); }
      }
    }
    const of = (p: Vec2) => this.regions![g.nearestPassable(g.index(p))];
    return of(a) === of(b);
  }

  tick(dt: number): void {
    const s = this.s;
    this.shots = [];
    if (s.phase !== 'play') return;
    s.time += dt;
    this.economy(dt);
    this.commanderTick(dt);
    this.warlordTick(dt);
    for (const b of s.buildings) this.buildingTick(b, dt);
    for (const u of s.units) if (u.hp > 0) this.unitTick(u, dt);
    this.cleanup();
  }

  private economy(dt: number): void {
    const s = this.s;
    s.gold += this.income * dt;
    for (const b of s.buildings) {
      const d = BUILDINGS[b.type];
      if (b.left > 0) {
        b.left -= dt;
        b.hp = Math.min(d.hp, b.hp + d.hp * 0.8 * dt / d.time);
        if (b.left <= 0 && b.side === 0) this.events.push(`${d.name} on valmis`);
      } else if (d.unit && this.producedBy(b) < d.cap!) {
        b.train += dt;
        if (b.train >= d.every!) { b.train = 0; this.spawn(d.unit, b.side, b, b.id); }
      }
    }
  }

  private commanderTick(dt: number): void {
    const c = this.s.commander, castle = this.castle;
    const home = castle && castle.left <= 0 && dist(c, castle) < RULES.reviveRange;
    if (!c.down) c.hp = Math.min(RULES.commanderHp, c.hp + RULES.commanderRegen * (home ? 5 : 1) * dt);
  }

  /** Peli päättyy: komentajan kaatuminen tai päämajan menetys ratkaisee aina (Veikon sääntö). */
  private end(phase: 'won' | 'lost', reason: string): void {
    if (this.over) return;
    this.s.phase = phase;
    this.s.reason = reason;
  }

  // ---------- Gorak, bottivastustaja ----------

  private warlordTick(dt: number): void {
    const w = this.s.warlord, f = this.fortress;
    if (!f) return;
    if (w.down) {
      if (this.s.time < w.back) return;
      Object.assign(w, { x: f.x, y: f.y, hp: WARLORD.hp, down: false, site: null, goal: { x: f.x, y: f.y } });
      this.events.push(`${WARLORD.name} on palannut!`);
    }
    const atHome = dist(w, f) < RULES.reviveRange;
    w.gold += WARLORD.income * dt;
    w.hp = Math.min(WARLORD.hp, w.hp + WARLORD.regen * (atHome ? 8 : 1) * dt);
    w.think -= dt;
    if (w.think <= 0) { w.think = 2; this.warlordThink(w, f); }
    const foe = this.targetFor({ x: w.x, y: w.y, side: 1 }, WARLORD.range);
    if (foe) this.hit({ x: w.x, y: w.y, side: 1 }, foe, WARLORD.dps * dt);
    const fleeing = w.hp < WARLORD.hp * 0.35;
    if ((!foe || fleeing) && dist(w, w.goal) > 6) this.stepTowards(w, w.goal, WARLORD.speed * dt);
  }

  private warlordThink(w: Warlord, f: Building): void {
    const s = this.s, army = s.units.filter(u => u.side === 1), mine = s.buildings.filter(b => b.side === 1);
    const home = { x: f.x, y: f.y };
    // Haavoittuneena linnakkeelle toipumaan
    if (w.hp < WARLORD.hp * 0.35 || (w.hp < WARLORD.hp * 0.8 && dist(w, f) < RULES.reviveRange)) { w.goal = home; return; }
    // Omia rakennuksia puolustetaan ensin
    const raided = mine.find(b => s.units.some(u => u.side === 0 && dist(u, b) < 75));
    if (raided) {
      w.order = { type: 'move', x: raided.x, y: raided.y };
      w.goal = { x: raided.x, y: raided.y };
      w.force = 0;
      return;
    }
    // Hyökkäys jatkuu, kunnes joukko on huvennut
    if (w.force > 0) {
      const target = this.nearestEnemyBuilding(w, 1);
      if (target && army.length > w.force * 0.35 && s.time < w.until) {
        w.order = { type: 'move', x: target.x, y: target.y };
        const lead = army.filter(u => dist(u, target) < dist(w, target) + 10);
        // Päällikkö kulkee joukkonsa mukana, ei sen edellä
        w.goal = lead.length >= army.length * 0.4 ? { x: target.x, y: target.y } : { x: w.x, y: w.y };
        return;
      }
      w.force = 0;
      w.until = s.time + WARLORD.pause;
      w.order = { type: 'guard' };
      this.events.push(`${WARLORD.name} vetäytyy`);
    }
    const need = Math.min(20, 5 + w.attacks * 3);
    if (s.time > w.until && army.length >= need) {
      w.until = s.time + WARLORD.attackTime;
      w.attacks++;
      w.force = army.length;
      this.events.push(`${WARLORD.name} hyökkää! Joukossa ${army.length} vihollista.`);
      return;
    }
    w.order = { type: 'guard' };
    // Rakentaminen: kävelee paikalle ja rakennuttaa, kuten pelaajakin
    const next = WARLORD_PLAN.filter((t, i) => mine.filter(b => b.type === t).length < WARLORD_PLAN.slice(0, i + 1).filter(x => x === t).length)[0];
    if (next && w.gold >= BUILDINGS[next].cost) {
      w.site ??= this.warlordSite(f);
      if (w.site) {
        w.goal = w.site;
        if (dist(w, w.site) < WARLORD.buildRange) {
          w.gold -= BUILDINGS[next].cost;
          w.built++;
          this.addBuilding(next, 1, w.site);
          this.events.push(`${WARLORD.name} rakennuttaa: ${BUILDINGS[next].name}`);
          w.site = null;
        }
        return;
      }
    }
    // Muuten kiertelee tarkastamassa rakennuksiaan
    if (dist(w, w.goal) < 15) {
      const stop = mine[Math.floor(this.random() * mine.length)];
      w.goal = { x: stop.x + (this.random() - 0.5) * 50, y: stop.y + (this.random() - 0.5) * 50 };
      if (!this.grid.inside(w.goal) || !this.reachable(w, w.goal)) w.goal = home;
    }
  }

  /** Vapaa paikka linnakkeen läheltä. Myöhemmät rakennukset nousevat kauemmas, kohti pelaajaa. */
  private warlordSite(f: Building): Vec2 | null {
    const s = this.s, g = this.grid, reach = 70 + s.warlord.built * 12;
    let best: Vec2 | null = null, score = -Infinity;
    for (let i = 0; i < 40; i++) {
      const a = this.random() * Math.PI * 2, d = 30 + this.random() * reach;
      const p = g.center(g.index({ x: f.x + Math.cos(a) * d, y: f.y + Math.sin(a) * d }));
      if (!g.passable(g.index(p)) || !this.reachable(f, p) || s.buildings.some(b => dist(b, p) < (b.side === 1 ? RULES.spacing : 120))) continue;
      const v = (this.castle ? -dist(p, this.castle) : 0) + this.random() * 60;
      if (v > score) { score = v; best = p; }
    }
    return best;
  }

  private nearestEnemyBuilding(from: Vec2, side: Side): Building | null {
    let best: Building | null = null, bd = Infinity;
    for (const b of this.s.buildings) {
      if (b.side === side || b.hp <= 0 || !this.reachable(from, b)) continue;
      const d = dist(from, b);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  // ---------- Taistelu ja liike ----------

  /** Lähin vihollinen kantaman sisällä: joukot ja komentaja ensin, sitten rakennukset. */
  private targetFor(me: Attacker, range: number): Target | null {
    let best = null as Target | null, bd = range;
    const consider = (t: Target, extra: number) => { const d = dist(me, t) - extra; if (d < bd) { bd = d; best = t; } };
    for (const u of this.s.units) if (u.side !== me.side && u.hp > 0) consider(u, 0);
    const boss = me.side === 1 ? this.s.commander : this.s.warlord;
    if (!boss.down) consider(boss, 0);
    if (best) return best;
    for (const b of this.s.buildings) if (b.side !== me.side && b.hp > 0) consider(b, 8);
    return best;
  }

  private hit(from: Attacker, to: Target, amount: number, splash = 0): void {
    to.hp -= amount * (isBuilding(to) ? 1 : this.grid.info(to).cover);
    this.shots.push({ a: { x: from.x, y: from.y }, b: { x: to.x, y: to.y }, side: from.side });
    if (splash) for (const u of this.s.units) {
      if (u !== to && u.side !== from.side && dist(u, to) < splash) u.hp -= amount * 0.6 * this.grid.info(u).cover;
    }
    const c = this.s.commander, w = this.s.warlord;
    if (to === c && c.hp <= 0 && !c.down) {
      c.hp = 0;
      c.down = true;
      this.end('lost', 'Komentajasi kaatui.');
    }
    if (to === w && w.hp <= 0 && !w.down) {
      Object.assign(w, { hp: 0, down: true, force: 0, site: null, order: { type: 'home' } });
      this.end('won', `${WARLORD.name} kaatui.`);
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
    if (t) { this.hit(u, t, d.dps * dt, d.splash); return; }
    const goal = this.goalFor(u);
    if (goal && dist(u, goal.p) > goal.stop) this.stepTowards(u, goal.p, d.speed * dt);
  }

  /** Paikka, jota joukko pitää: johtaja, linna, annettu paikka tai lähin vihollisen rakennus. */
  private postOf(u: Unit): Vec2 | null {
    const s = this.s, base = u.side === 0 ? this.castle : this.fortress, boss = u.side === 0 ? s.commander : s.warlord;
    const order = u.side === 0 ? s.orders[u.type as PlayerUnit] : s.warlord.order;
    if (order.type === 'move') return order;
    if (order.type === 'attack') return this.nearestEnemyBuilding(u, u.side) ?? base ?? null;
    return order.type === 'guard' && !boss.down ? boss : base ?? null;
  }

  private goalFor(u: Unit): { p: Vec2; stop: number } | null {
    const post = this.postOf(u);
    if (!post) return null;
    // Vihollisen perään lähdetään, jos se on lähellä joukkoa tai käskypaikkaa ja sinne pääsee (ei esimerkiksi lahden yli).
    const near = this.targetFor(u, RULES.sight);
    if (near && (dist(near, post) < RULES.sight * 1.3 || dist(near, u) < RULES.sight * 0.65) && this.reachable(u, near)) return { p: near, stop: 5 };
    return { p: post, stop: 8 + (u.id % 5) * 4 };
  }

  /** Lyhyt matka suoraan, jos välissä ei ole estettä. Säästää reitin laskemisen liikkuville kohteille. */
  private clearLine(a: Vec2, b: Vec2): boolean {
    const n = Math.ceil(dist(a, b) / 4);
    for (let i = 1; i <= n; i++) if (!this.grid.passable(this.grid.index({ x: a.x + (b.x - a.x) * i / n, y: a.y + (b.y - a.y) * i / n }))) return false;
    return true;
  }

  stepTowards(u: Vec2, p: Vec2, move: number): void {
    const g = this.grid, away = dist(u, p);
    if (away > 0.01 && away < RULES.sight && this.clearLine(u, p)) {
      const step = Math.min(away, move * (g.info(u).speed || 0.3));
      u.x += (p.x - u.x) / away * step;
      u.y += (p.y - u.y) / away * step;
      return;
    }
    const f = this.field(p);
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
    for (const u of s.units) if (u.hp <= 0 && u.side === 1) { s.gold += UNITS[u.type].reward; s.kills++; }
    s.units = s.units.filter(u => u.hp > 0);
    for (const b of s.buildings) if (b.hp <= 0) this.events.push(`${BUILDINGS[b.type].name} tuhoutui`);
    s.buildings = s.buildings.filter(b => b.hp > 0);
    if (s.phase === 'play' && !this.castle) this.end('lost', 'Linnasi tuhoutui.');
    else if (s.phase === 'play' && !this.fortress) this.end('won', 'Örkkilinnake on tuhottu.');
  }
}
