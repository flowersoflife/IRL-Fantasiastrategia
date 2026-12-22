// Botti: ohjaa yhtä valtakuntaa samoilla toiminnoilla kuin ihminen (rakennuta, taio, käske, päivitä, kävele).
// Komentaja kävelee ihmisen vauhtia, joten botti ei huijaa: kylät perustetaan paikan päällä ja rakennukset
// käskyn kantaman sisältä. Tyylit eroavat rakennusjärjestyksessä, hyökkäyshalussa ja liikkumisessa.
import type { Vec2 } from '../core/geo';
import {
  BUILDINGS, CASTLE_LEVELS, maxLevel, RULES, SPELLS, UNITS, UPGRADES,
  type Building, type BuildingType, type Cost, type Game, type Group, type SpellId, type Unit, type UnitType, type UpgradeId,
} from './rules';
import { goodPlace } from './places';
import { capturable, type Site } from './scenario';
import { goalOf, goalShare, obeliskOf, usesObelisk } from './victory';

export type BotStyle = 'balanced' | 'rush' | 'turtle' | 'mobile' | 'magic';
export const BOT_STYLES: Record<BotStyle, { name: string; icon: string; info: string }> = {
  balanced: { name: 'Tasapainoinen', icon: '⚖️', info: 'talous ensin, hyökkää kun on vahvempi' },
  rush: { name: 'Ryntäävä', icon: '⚔️', info: 'joukot heti, hyökkää aikaisin' },
  turtle: { name: 'Puolustava', icon: '🐢', info: 'tornit ja muurit, komentaja pysyy linnassa' },
  mobile: { name: 'Liikkuva', icon: '🚶', info: 'kylät, kohteet ja aarteet, komentaja kävelee paljon' },
  magic: { name: 'Taikuri', icon: '🧙', info: 'velhot, kutsupiiri ja taiat' },
};
export const BOT_STYLE_IDS = Object.keys(BOT_STYLES) as BotStyle[];

/** Rakennusjärjestys: rakennus = vähintään niin monta kuin listassa tähän asti, castleUp = linnan taso, up:x = rakennuksen seuraava taso (ensimmäinen maininta taso 2, toinen taso 3), upg:x = pajan päivitys, range+ = käskyn kantama. */
const PLANS: Record<BotStyle, string[]> = {
  balanced: ['farm', 'lumber', 'barracks', 'farm', 'range', 'village', 'mine', 'lumber', 'smithy', 'castleUp', 'up:barracks', 'stable', 'upg:blades', 'warschool', 'village', 'up:range', 'mages', 'circle', 'upg:armor', 'castleUp', 'up:barracks', 'up:stable', 'workshop', 'up:circle', 'up:mages', 'up:stable', 'hive', 'up:hive', 'up:warschool', 'up:circle', 'up:mages', 'tower', 'barracks', 'range', 'upg:longbow', 'upg:barding', 'up:workshop', 'upg:siegecraft', 'mine', 'village', 'range+'],
  rush: ['barracks', 'farm', 'lumber', 'range', 'barracks', 'mine', 'village', 'castleUp', 'up:barracks', 'smithy', 'upg:blades', 'stable', 'farm', 'up:stable', 'village', 'warschool', 'up:range', 'upg:armor', 'workshop', 'castleUp', 'up:barracks', 'up:stable', 'lumber', 'hive', 'up:hive', 'mine', 'village', 'barracks', 'up:warschool', 'circle', 'up:circle', 'mages', 'up:mages'],
  turtle: ['farm', 'lumber', 'tower', 'barracks', 'range', 'tower', 'mine', 'farm', 'smithy', 'castleUp', 'up:range', 'upg:armor', 'up:barracks', 'tower', 'warschool', 'mages', 'workshop', 'castleUp', 'upg:longbow', 'up:barracks', 'up:mages', 'circle', 'up:circle', 'up:workshop', 'tower', 'range', 'mine', 'up:mages', 'up:circle', 'upg:blades', 'stable', 'tower'],
  mobile: ['farm', 'lumber', 'barracks', 'village', 'range', 'mine', 'village', 'stable', 'village', 'smithy', 'castleUp', 'up:stable', 'up:barracks', 'upg:blades', 'warschool', 'village', 'hive', 'circle', 'castleUp', 'up:stable', 'up:hive', 'up:circle', 'mages', 'up:warschool', 'up:barracks', 'upg:armor', 'up:circle', 'workshop', 'up:range', 'upg:barding', 'village', 'range+', 'mine'],
  magic: ['farm', 'lumber', 'mages', 'barracks', 'village', 'farm', 'circle', 'castleUp', 'up:mages', 'up:circle', 'mages', 'hive', 'range', 'smithy', 'mine', 'village', 'upg:armor', 'castleUp', 'up:circle', 'up:mages', 'up:hive', 'up:barracks', 'warschool', 'up:barracks', 'workshop', 'upg:blades', 'up:warschool', 'up:range'],
};
const TUNE: Record<BotStyle, { attackRatio: number; minArmy: number; minTime: number; walk: boolean; follow: boolean; sites: boolean }> = {
  balanced: { attackRatio: 1.3, minArmy: 8, minTime: 240, walk: true, follow: true, sites: true },
  rush: { attackRatio: 1.15, minArmy: 9, minTime: 170, walk: true, follow: true, sites: true },
  turtle: { attackRatio: 2.2, minArmy: 14, minTime: 700, walk: false, follow: false, sites: false },
  mobile: { attackRatio: 1.25, minArmy: 8, minTime: 260, walk: true, follow: true, sites: true },
  magic: { attackRatio: 1.3, minArmy: 7, minTime: 300, walk: true, follow: true, sites: true },
};

interface Memory {
  think: number; goal: Vec2 | null; mode: 'idle' | 'defend' | 'gather' | 'attack' | 'goal';
  rally?: Vec2; since: number; picked?: number;
  target: number; force: number; waves: number; waitFor: string; waited: number; patrol: number;
  spot?: Vec2 | null; spotType?: BuildingType;
}

const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
const value = (u: Unit) => UNITS[u.type].reward * Math.max(0.2, u.hp / ((UNITS[u.type].stats.hp ?? 1) * UNITS[u.type].figs));

export class Bot {
  readonly style: BotStyle;
  /** Linnan ylin taso, johon botti rakentaa (mittauksiin: kannattaako pidemmälle rakentaminen). */
  maxCastle = CASTLE_LEVELS.length;
  private readonly tune: (typeof TUNE)[BotStyle];

  constructor(private readonly game: Game, readonly fid: number, private readonly random: () => number = Math.random) {
    this.style = (game.f(fid).style as BotStyle) in PLANS ? (game.f(fid).style as BotStyle) : 'balanced';
    // Pisteet tulevat kylistä ja kohteista: silloin myös puolustava botti lähtee liikkeelle.
    this.tune = goalOf(game) === 'points' ? { ...TUNE[this.style], walk: true, sites: true } : TUNE[this.style];
  }

  private get f() { return this.game.f(this.fid); }
  private get mem(): Memory {
    const f = this.f;
    f.ai ??= { think: this.random() * 1.5, goal: null, mode: 'idle', target: -1, force: 0, waves: 0, waitFor: '', waited: 0, patrol: 0, since: 0 } satisfies Memory;
    return f.ai as unknown as Memory;
  }

  tick(dt: number): void {
    const g = this.game, f = this.f;
    if (!f.alive || g.over || g.s.phase !== 'play') return;
    const m = this.mem;
    m.think -= dt;
    if (m.think <= 0) {
      m.think = 1.5;
      this.think(m);
    }
    if (m.goal && !f.commander.down && dist(f.commander, m.goal) > 3) g.walkCommander(this.fid, m.goal, dt);
  }

  // ---------- Päätökset ----------

  private think(m: Memory): void {
    const g = this.game, f = this.f, castle = g.castleOf(this.fid);
    if (!castle) return;
    const c = f.commander, hurt = c.hp < g.commanderMaxHp(this.fid) * 0.45;
    this.chooseProduction();
    this.chooseFormations();
    this.spells();
    let threat = this.threat();
    // Hyökkäys jatkuu, jos kotiin tuli vain pieni ryöstöretki ja armeija on jo lähellä kohdetta:
    // linna ja tornit puolustavat, komentaja palaa kotiin.
    if (threat && m.mode === 'attack' && m.target >= 0) {
      const tc = g.castleOf(m.target), army = g.army(this.fid);
      const centre = army.length ? { x: army.reduce((a, u) => a + u.x, 0) / army.length, y: army.reduce((a, u) => a + u.y, 0) / army.length } : castle;
      const raid = g.s.units.filter((u) => u.side !== this.fid && u.side >= 0 && dist(u, threat!) < 60).reduce((a, u) => a + value(u), 0);
      const small = raid < this.power(this.fid) * (tc && dist(centre, tc) < 220 ? 0.4 : dist(threat, castle) > 90 ? 0.25 : 0);
      if (tc && small) { m.goal = castle; threat = null; this.economy(m, true); return; }
    }
    // Obeliskilta ei lähdetä pienen ryöstöretken takia.
    if (threat && m.mode === 'goal') {
      const raid = g.s.units.filter((u) => u.side !== this.fid && u.side >= 0 && dist(u, threat!) < 60).reduce((a, u) => a + value(u), 0);
      if (raid < this.power(this.fid) * 0.35) threat = null;
    }
    if (threat) {
      // Uusi käsky vain, kun uhka on siirtynyt: muuten rivit järjestäytyisivät alusta joka ajatuksella eivätkä ehtisi perille.
      const last = f.orders.inf;
      if (m.mode !== 'defend' || last.type !== 'move' || dist(last, threat) > 30) g.command(this.fid, { type: 'move', x: threat.x, y: threat.y });
      m.mode = 'defend';
      m.goal = castle;
      this.economy(m, true);
      return;
    }
    if (m.mode === 'defend') { m.mode = 'idle'; g.command(this.fid, { type: 'guard' }); }
    if (hurt) { m.goal = castle; this.economy(m, true); return; }
    if (this.objective(m, castle)) return;
    this.warfare(m, castle);
    if (m.mode === 'attack' || m.mode === 'gather') {
      // Rikas komentaja palaa rakentamaan sen sijaan, että seuraisi armeijaa koko hyökkäyksen ajan.
      const rich = f.gold > 400 && f.hammers > 150;
      this.economy(m, !rich);
      return;
    }
    if (this.economy(m, false)) return;
    if (this.tune.sites && this.sites(m)) return;
    if (this.tune.sites) {
      const p = goodPlace(g, this.fid, castle);
      if (p) { m.goal = { ...p.door }; return; }
    }
    this.idle(m, castle);
  }

  /** Kuinka lähellä voittoa edellä oleva vastustaja on (0..1). */
  private rivalShare(): number {
    return Math.max(0, ...this.game.alive().filter((o) => o.id !== this.fid).map((o) => goalShare(this.game, o.id)));
  }

  /**
   * Obeliskista pelattaessa: armeija obeliskille, kun se pärjää siellä oleville tai vastustaja on jo lähellä voittoa.
   * Kruunajaisissa komentaja menee perässä, kun omat joukot pitävät paikkaa. Palauttaa true, jos tästä tuli päätös.
   */
  private objective(m: Memory, castle: Building): boolean {
    const g = this.game, s = g.s, site = usesObelisk(goalOf(g)) ? obeliskOf(g) : null;
    if (!site || s.time < RULES.goal.wake - 60 || !g.reachable(castle, site)) return false;
    const army = g.army(this.fid).filter((u) => u.guard === undefined), mine = this.power(this.fid), rival = this.rivalShare();
    const foes = s.units.filter((u) => u.side >= 0 && u.side !== this.fid && dist(u, site) < 120).reduce((a, u) => a + value(u), 0);
    const urgent = rival > 0.6, busy = m.mode === 'attack' || m.mode === 'gather';
    if (busy && !(urgent && site.owner !== this.fid)) return false;
    const stay = m.mode === 'goal' ? 0.5 : 0.9;   // aloitettua ei jätetä kesken pienestä
    if (army.length < (urgent ? 2 : 4) || mine < foes * (urgent ? 0.4 : stay)) {
      if (m.mode === 'goal') this.retreat(m);
      return false;
    }
    m.mode = 'goal';
    const o = this.f.orders.inf;
    if (o.type !== 'move' || dist(o, site) > 1) g.command(this.fid, { type: 'move', x: site.x, y: site.y });
    if (goalOf(g) === 'crown') {
      if (this.safeAt(site) && s.time > RULES.goal.wake - 30) {
        this.economy(m, true);
        m.goal = { x: site.x, y: site.y };
      } else if (!this.economy(m, false)) m.goal = this.behind(site, castle, 90);
    } else if (!this.economy(m, false)) this.idle(m, castle);
    return true;
  }

  /** Uskaltaako komentaja obeliskille: vihollisia ei ole lähellä tai omat joukot ovat siellä vahvempia. */
  private safeAt(site: Site): boolean {
    const near = (mine: boolean) => this.game.s.units.reduce((a, u) => a + (u.side >= 0 && (u.side === this.fid) === mine && dist(u, site) < (mine ? 70 : 100) ? value(u) : 0), 0);
    const foes = near(false);
    return foes === 0 || near(true) > foes * 1.4;
  }

  /** Vihollisia omien rakennusten lähellä: palauttaa niiden keskipisteen. */
  private threat(): Vec2 | null {
    const g = this.game, mine = g.s.buildings.filter((b) => b.side === this.fid);
    let sx = 0, sy = 0, n = 0;
    for (const u of g.s.units) {
      if (u.side === this.fid || u.side < 0 && u.guard !== undefined) continue;
      if (mine.some((b) => dist(b, u) < 110)) { sx += u.x; sy += u.y; n++; }
    }
    for (const o of g.s.factions) if (o.id !== this.fid && o.alive && !o.commander.down && g.notices(this.fid, o.commander) && mine.some((b) => dist(b, o.commander) < 80)) { sx += o.commander.x; sy += o.commander.y; n++; }
    return n >= 1 ? { x: sx / n, y: sy / n } : null;
  }

  private behind(p: Vec2, home: Vec2, back: number): Vec2 {
    const d = dist(p, home) || 1;
    return { x: p.x + (home.x - p.x) / d * Math.min(back, d), y: p.y + (home.y - p.y) / d * Math.min(back, d) };
  }

  private power(fid: number, near?: Vec2, r = Infinity): number {
    let v = 0;
    for (const u of this.game.s.units) if (u.side === fid && u.guard === undefined && (!near || dist(u, near) < r)) v += value(u);
    return v;
  }

  /** Hyökkäys, kun oma armeija on selvästi vahvempi kuin kohteen puolustus: ensin kokoontuminen, sitten yhdessä päälle. */
  private warfare(m: Memory, castle: Building): void {
    const g = this.game, mine = this.power(this.fid), army = g.army(this.fid).filter((u) => u.guard === undefined);
    const centre = army.length ? { x: army.reduce((a, u) => a + u.x, 0) / army.length, y: army.reduce((a, u) => a + u.y, 0) / army.length } : castle;
    if (m.mode === 'gather' || m.mode === 'attack') {
      const t = g.f(m.target), tc = t?.alive ? g.castleOf(t.id) : null;
      if (!tc || mine < m.force * 0.4) { this.retreat(m); return; }
      if (m.mode === 'gather') {
        const rally = m.rally!, near = army.filter((u) => dist(u, rally) < 60).length;
        if (near >= army.length * 0.75 || g.s.time - m.since > 70) {
          m.mode = 'attack';
          m.since = g.s.time;
          m.force = Math.max(m.force, mine);
          g.command(this.fid, { type: 'attack', fid: m.target });
          // Kilpikonna ja liikkuva jättävät ampujat kotiin: liikkuvan komentaja on usein kaukana perustamassa kyliä.
          if (this.style === 'turtle' || this.style === 'mobile') g.command(this.fid, { type: 'home' }, 'ranged');
        }
      }
      // Hyökkäys polkee paikallaan: vaihdetaan kohteeseen, joka on selvästi helpompi.
      if (m.mode === 'attack' && g.s.time - (m.picked ?? 0) > 150) {
        m.picked = g.s.time;
        const { best, def } = this.weakest(castle);
        if (best >= 0 && best !== m.target && dist(centre, tc) > 200 && mine > def * 1.3) {
          m.target = best;
          g.command(this.fid, { type: 'attack', fid: best });
        }
      }
      // Komentaja seuraa armeijaa auran reunalla sen takana, ja perääntyy, jos vihollisia tulee lähelle.
      const c = this.f.commander, danger = g.s.units.some((u) => u.side !== this.fid && u.guard === undefined && dist(u, c) < 32);
      m.goal = !this.tune.follow || danger ? castle : this.behind(centre, castle, 34);
      return;
    }
    if (g.s.time < this.tune.minTime * (m.waves ? 0.6 : 1) || army.length < Math.min(this.tune.minArmy, g.s.time > 1200 ? 6 : 99)) return;
    const { best, def: bestDef } = this.weakest(castle);
    // Myöhään pelissä kaikki botit käyvät rohkeammiksi, jotta ottelu ratkeaa.
    const late = g.s.time > 1200 ? Math.max(0.55, 1 - (g.s.time - 1200) / 1200) : 1;
    // Täysi armeija ei enää kasva: hyökätään, vaikka ylivoima ei ole suuri.
    const full = army.length >= g.armyCap(this.fid) - 2 ? 0.7 : 1;
    if (best < 0 || mine < bestDef * this.tune.attackRatio * Math.min(late, full)) return;
    const tc = g.castleOf(best)!, d = dist(castle, tc);
    m.mode = 'gather';
    m.target = best;
    m.picked = g.s.time;
    m.force = mine;
    m.waves++;
    m.since = g.s.time;
    m.rally = g.grid.center(g.grid.nearestPassable(g.grid.index({ x: castle.x + (tc.x - castle.x) * Math.min(0.4, 140 / d), y: castle.y + (tc.y - castle.y) * Math.min(0.4, 140 / d) })));
    g.command(this.fid, { type: 'move', x: m.rally.x, y: m.rally.y });
  }

  /** Hyökkäyksen kohde: heikoin puolustus suhteessa matkaan. */
  private weakest(castle: Building): { best: number; def: number } {
    const g = this.game;
    let best = -1, bestScore = Infinity, bestDef = 0;
    for (const o of g.alive()) {
      if (o.id === this.fid) continue;
      const oc = g.castleOf(o.id);
      if (!oc || !g.reachable(castle, oc)) continue;
      const towers = g.s.buildings.filter((b) => b.side === o.id && (b.type === 'tower' || b.type === 'castle') && dist(b, oc) < 160).length;
      const def = this.power(o.id, oc, 170) + towers * 18 + 10;
      // Voittoa lähestyvä vastustaja on houkuttelevin kohde.
      const score = def * (1 + dist(castle, oc) / 1500) * (this.style === 'rush' ? 0.8 : 1) * (1 - 0.6 * goalShare(g, o.id));
      if (score < bestScore) { bestScore = score; best = o.id; bestDef = def; }
    }
    return { best, def: bestDef };
  }

  private retreat(m: Memory): void {
    m.mode = 'idle';
    m.force = 0;
    this.game.command(this.fid, { type: 'guard' });
  }

  /**
   * Talous: käy rakennusjärjestystä läpi. Ensimmäiselle askeleelle, johon ei ole varaa, säästetään, mutta
   * myöhempiä voi tehdä, jos varaa jää yli. Yksi kaukainen rakennuspaikka (kylä) kerrallaan, johon komentaja kävelee.
   * Palauttaa true, jos komentaja on matkalla rakentamaan.
   */
  private economy(m: Memory, stayPut: boolean): boolean {
    let walking = false, actions = 0, reserve: Cost | null = null;
    // Ylimääräinen kulta hakuiksi linnan kaupassa.
    for (let k = 0; k < 4 && this.f.gold > 350 && this.f.hammers < 150; k++) this.game.trade(this.fid);
    // Varaa riittää, mutta tuotantorakennuksia on vähän: ne ensin, ennen kaukaisia kyliä.
    if (!stayPut && this.f.gold > 250 && this.f.hammers > 120) {
      const producer = this.nextProducer();
      if (producer) {
        const r = this.place(m, producer, false, {});
        if (r === 'walk') return true;
        if (r === 'built') return false;
      }
    }
    if (m.spot && m.spotType && !stayPut) {
      // Valittu kaukainen paikka (kylä): kävellään sinne jo ennen kuin varaa on, ja säästetään sitä varten.
      walking = this.place(m, m.spotType, false, {}) === 'walk';
      if (!walking && m.spot) {
        m.goal = m.spotType === 'village' ? m.spot : this.approach(m.spot, this.game.buildRange(this.fid) * 0.7);
        walking = true;
        reserve = BUILDINGS[m.spotType].cost;
      }
    }
    for (const step of this.pending()) {
      if (actions >= 2) break;
      const r = this.tryStep(m, step, reserve ?? {}, stayPut || walking);
      if (r === 'done') actions++;
      else if (r === 'walk') walking = true;
      else if (r === 'poor' && !reserve) reserve = this.costOf(step);
      else if (r === 'blocked') this.later(step);
    }
    if (!actions && !walking && !reserve) walking = this.extra(m, stayPut);
    return walking;
  }

  private costOf(step: string): Cost {
    const f = this.f;
    if (step === 'castleUp') return CASTLE_LEVELS[f.castleLevel]?.cost ?? {};
    if (step === 'range+') return RULES.rangeCost[f.rangeLevel] ?? {};
    if (step.startsWith('upg:')) return UPGRADES[step.slice(4) as UpgradeId].cost;
    if (step.startsWith('up:')) return this.upgradable(step.slice(3) as BuildingType)?.next.cost ?? {};
    return BUILDINGS[step as BuildingType].cost;
  }

  /** Pisimmälle kehitetty valmis rakennus, jolla on vielä seuraava taso. */
  private upgradable(type: BuildingType): { b: Building; next: { cost: Cost; castle: number } } | null {
    let best: Building | null = null;
    for (const b of this.game.s.buildings) if (b.side === this.fid && b.type === type && b.left <= 0 && b.lvl < maxLevel(type) && (!best || b.lvl > best.lvl)) best = b;
    return best && { b: best, next: BUILDINGS[type].ups![best.lvl - 1] };
  }

  private afford(c: Cost, reserve: Cost) {
    const f = this.f;
    return (['gold', 'hammers', 'food', 'mana'] as const).every((k) => f[k] >= (c[k] ?? 0) + (reserve[k] ?? 0));
  }

  /** Yksi askel: done = tehty, walk = komentaja lähti kävelemään, poor = ei varaa, blocked = ei voi nyt (edellytys puuttuu). */
  private tryStep(m: Memory, step: string, reserve: Cost, noWalk: boolean): 'done' | 'walk' | 'poor' | 'blocked' {
    const g = this.game, f = this.f, cost = this.costOf(step);
    if (step === 'castleUp') return !this.afford(cost, reserve) ? 'poor' : g.castleUp(this.fid) ? 'blocked' : 'done';
    if (step === 'range+') return !this.afford(cost, reserve) ? 'poor' : g.upgradeRange(this.fid) ? 'blocked' : 'done';
    if (step.startsWith('upg:')) {
      if (!g.has(this.fid, 'smithy')) return 'blocked';
      return !this.afford(cost, reserve) ? 'poor' : g.upgradeTroops(this.fid, step.slice(4) as UpgradeId) ? 'blocked' : 'done';
    }
    if (step.startsWith('up:')) {
      const up = this.upgradable(step.slice(3) as BuildingType);
      if (!up || f.castleLevel < up.next.castle) return 'blocked';
      return !this.afford(cost, reserve) ? 'poor' : g.upgradeBuilding(this.fid, up.b) ? 'blocked' : 'done';
    }
    const type = step as BuildingType, d = BUILDINGS[type];
    if (d.castle && f.castleLevel < d.castle) return 'blocked';
    if (type === 'village' && (noWalk || !this.tune.walk)) return 'blocked';
    if (type === 'village' && !m.spot) {
      // Kylän paikka valitaan heti, ja komentaja lähtee kävelemään; rakennetaan, kun varaa on.
      const spot = this.site('village');
      if (!spot) return 'blocked';
      m.spot = spot;
      m.spotType = 'village';
      m.goal = spot;
      return 'walk';
    }
    if (!this.afford(cost, reserve)) return 'poor';
    const r = this.place(m, type, noWalk, reserve);
    return r === 'built' ? 'done' : r === 'walk' ? 'walk' : 'blocked';
  }

  /** Rakennuttaa: valitsee paikan (muistaa sen) ja kävelee tarvittaessa käskyn kantaman sisälle. */
  private place(m: Memory, type: BuildingType, noWalk: boolean, reserve: Cost): 'built' | 'walk' | 'none' {
    const g = this.game;
    if (!this.afford(BUILDINGS[type].cost, reserve)) return 'none';
    const remembered = m.spotType === type && m.spot;
    let spot = remembered ? m.spot! : this.site(type, noWalk);
    if (!spot) return 'none';
    const why = g.build(this.fid, type, spot);
    if (!why) { if (remembered) m.spot = null; return 'built'; }
    if (noWalk || (!why.startsWith('📏') && !why.startsWith('🚶'))) {
      if (remembered) m.spot = null;
      return 'none';
    }
    m.spot = spot;
    m.spotType = type;
    m.goal = type === 'village' ? spot : this.approach(spot, g.buildRange(this.fid) * 0.7);
    return 'walk';
  }

  /** Seuraava tuotantorakennus, jos niitä on vähemmän kuin linnan taso sallii. */
  private nextProducer(): BuildingType | null {
    const f = this.f, producers = this.game.s.buildings.filter((b) => b.side === this.fid && BUILDINGS[b.type].units).length;
    if (producers >= 3 + f.castleLevel * 2) return null;
    const order: BuildingType[] = ['barracks', 'range', 'stable', 'barracks', 'hive', 'range', 'mages', 'barracks'];
    for (let k = 0; k < order.length; k++) {
      const t = order[(producers + k) % order.length];
      const d = BUILDINGS[t];
      if (d.castle && f.castleLevel < d.castle) continue;
      if (this.afford(d.cost, {})) return t;
    }
    return null;
  }

  /** Kun suunnitelmassa ei ole tekemistä ja varaa on: lisää tuotantoa, maatiloja, torneja ja kyliä. */
  private extra(m: Memory, stayPut: boolean): boolean {
    const g = this.game, f = this.f;
    if (f.gold < 160) return false;
    const mine = g.s.buildings.filter((b) => b.side === this.fid);
    // Kaikki tuotantorakennukset ylimmälle tasolle ennen uusia rakennuksia: paremmat joukot samaan joukkokattoon.
    for (const b of mine) if (BUILDINGS[b.type].units && !g.whyNotUpgradeBuilding(this.fid, b) && !g.upgradeBuilding(this.fid, b)) return false;
    const count = (t: BuildingType) => mine.filter((b) => b.type === t).length;
    const producers = mine.filter((b) => BUILDINGS[b.type].units).length;
    let type: BuildingType;
    if (f.food < 80) type = 'farm';
    // Hakut ovat usein pullonkaula: puunhakkuu maksaa vain kultaa ja ruokaa.
    else if (f.hammers < 80 && count('lumber') < 2 + f.castleLevel) type = 'lumber';
    else if (f.hammers < 60) return false;
    else if (producers < 3 + f.castleLevel * 2) type = (['barracks', 'range', 'stable', 'barracks', 'hive'] as BuildingType[])[producers % 5];
    else if (this.tune.walk && !stayPut && this.random() < 0.5) type = 'village';
    else type = count('tower') < 2 + f.castleLevel ? 'tower' : count('mine') < 3 ? 'mine' : 'farm';
    if (type === 'farm' && count('farm') >= 5 + f.castleLevel * 2) return false;
    return this.place(m, type, stayPut, {}) === 'walk';
  }

  private approach(p: Vec2, within: number): Vec2 {
    const c = this.f.commander, d = dist(c, p);
    if (d <= within) return { x: c.x, y: c.y };
    return { x: p.x + (c.x - p.x) / d * within, y: p.y + (c.y - p.y) / d * within };
  }

  private skipped = new Map<string, number>();
  private later(step: string) { this.skipped.set(step, this.game.s.time + 30); }

  /** Rakennusjärjestyksen tekemättömät askeleet järjestyksessä (enintään 6). */
  private pending(): string[] {
    const g = this.game, f = this.f, seen = new Map<string, number>(), out: string[] = [];
    for (const step of PLANS[this.style]) {
      if (out.length >= 6) break;
      const k = (seen.get(step) ?? 0) + 1;
      seen.set(step, k);
      if ((this.skipped.get(step) ?? 0) > g.s.time || out.includes(step)) continue;
      if (step === 'castleUp') { if (f.castleLevel < Math.min(CASTLE_LEVELS.length, this.maxCastle, k + 1)) out.push(step); continue; }
      if (step === 'range+') { if (f.rangeLevel < Math.min(RULES.rangeCost.length, k)) out.push(step); continue; }
      if (step.startsWith('upg:')) { if (!f.upgrades[step.slice(4) as UpgradeId]) out.push(step); continue; }
      if (step.startsWith('up:')) { if (!g.s.buildings.some((b) => b.side === this.fid && b.type === step.slice(3) && b.lvl > k)) out.push(step); continue; }
      const type = step as BuildingType;
      const have = g.s.buildings.filter((b) => b.side === this.fid && b.type === type).length;
      if (have < k && (!BUILDINGS[type].max || have < BUILDINGS[type].max!)) out.push(step);
    }
    return out;
  }

  // ---------- Paikat ----------

  /** Hyvä paikka rakennukselle oman alueen sisältä (kylälle alueen reunalta). */
  private site(type: BuildingType, noWalk = false): Vec2 | null {
    const g = this.game, grid = g.grid, s = g.s, castle = g.castleOf(this.fid)!;
    const homes = s.buildings.filter((b) => b.side === this.fid && (b.type === 'castle' || b.type === 'village'));
    const enemies = s.buildings.filter((b) => b.side !== this.fid && b.type === 'castle');
    const nearestEnemy = enemies.sort((a, b) => dist(a, castle) - dist(b, castle))[0];
    let best: Vec2 | null = null, score = -Infinity;
    for (let tries = 0; tries < 50; tries++) {
      let p: Vec2;
      if (type === 'village') {
        const a = this.random() * Math.PI * 2, r = RULES.villageGap + 5 + this.random() * 90;
        const from = homes[Math.floor(this.random() * homes.length)];
        p = { x: from.x + Math.cos(a) * r, y: from.y + Math.sin(a) * r };
      } else {
        const from = homes[Math.floor(this.random() * homes.length)], a = this.random() * Math.PI * 2, r = 28 + this.random() * (RULES.territory - 30);
        p = { x: from.x + Math.cos(a) * r, y: from.y + Math.sin(a) * r };
      }
      const i = grid.index(p);
      if (!grid.inside(p) || !grid.passable(i)) continue;
      p = grid.center(i);
      if (s.buildings.some((b) => dist(b, p) < RULES.spacing)) continue;
      if (type === 'village') {
        if (homes.some((b) => dist(b, p) < RULES.villageGap)) continue;
      } else if (!g.inTerritory(this.fid, p)) continue;
      if (!g.reachable(castle, p)) continue;
      if (noWalk && dist(p, g.f(this.fid).commander) > g.buildRange(this.fid) - 2) continue;
      if (s.buildings.some((b) => b.side !== this.fid && dist(b, p) < 120)) continue;
      let v = this.random() * 5;
      const yieldNear = (kind: 'food' | 'hammers', r: number) => {
        let sum = 0;
        const rc = Math.ceil(r / 10), n = grid.n, ci = grid.index(p), cx = ci % n, cy = Math.floor(ci / n);
        for (let y = Math.max(0, cy - rc); y <= Math.min(n - 1, cy + rc); y += 1) for (let x = Math.max(0, cx - rc); x <= Math.min(n - 1, cx + rc); x += 1) {
          const q = grid.center(y * n + x);
          if (dist(q, p) <= r) sum += g.cellYield(q)[kind];
        }
        return sum;
      };
      switch (type) {
        case 'farm': v += yieldNear('food', 45) * 2; break;
        case 'lumber': v += yieldNear('hammers', 45) * 2; break;
        case 'village': {
          v += yieldNear('food', 50) + yieldNear('hammers', 50);
          for (const x of s.sites) if (capturable(x.kind) && x.owner !== this.fid && dist(x, p) < RULES.captureRange) v += 40;
          if (nearestEnemy) v -= Math.max(0, 260 - dist(p, nearestEnemy)) * 0.3;
          v -= dist(p, castle) * 0.08;
          break;
        }
        case 'mine': v += grid.level(p) * 30; for (const x of s.sites) if (x.kind === 'gold' && dist(x, p) < RULES.captureRange) v += 60; break;
        case 'tower': v += nearestEnemy ? -dist(p, nearestEnemy) * 0.2 : 0; v += grid.level(p) * 15; break;
        default: v -= dist(p, castle) * 0.3; if (nearestEnemy) v += (dist(castle, nearestEnemy) - dist(p, nearestEnemy)) * 0.05;
      }
      if (v > score) { score = v; best = p; }
    }
    return best;
  }

  // ---------- Joukot ----------

  private chooseProduction(): void {
    const g = this.game, enemyCav = this.enemyShare('cav'), enemyRanged = this.enemyShare('ranged');
    const counts = new Map<UnitType, number>();
    for (const u of g.army(this.fid)) counts.set(u.type, (counts.get(u.type) ?? 0) + 1);
    for (const b of g.s.buildings) {
      if (b.side !== this.fid || !BUILDINGS[b.type].units) continue;
      const options = g.makes(b);
      let pick = options[0];
      if (b.type === 'barracks') {
        // Paras joukko, johon on varaa; ratsuväkeä vastaan osa keihäsmiehiä.
        const top = this.best(options);
        if (enemyCav > 0.3 && (counts.get('spear') ?? 0) < 4) pick = 'spear';
        else if (top !== 'spear' && top !== 'infantry') pick = top;
        else pick = enemyRanged > 0.25 || (counts.get('infantry') ?? 0) <= (counts.get('spear') ?? 0) ? 'infantry' : 'spear';
      } else pick = this.best(options);
      if (b.make !== pick) g.setMake(this.fid, b, pick);
    }
  }

  /** Ylimmän tason joukko, johon on reilusti varaa. */
  private best(options: UnitType[]): UnitType {
    for (let i = options.length - 1; i > 0; i--) {
      const c = UNITS[options[i]].cost;
      if ((Object.keys(c) as (keyof Cost)[]).every((k) => this.f[k] >= c[k]! * 1.5)) return options[i];
    }
    return options[0];
  }

  private enemyShare(group: Group): number {
    let all = 0, n = 0;
    for (const u of this.game.s.units) if (u.side >= 0 && u.side !== this.fid) { all++; if (UNITS[u.type].group === group) n++; }
    return all ? n / all : 0;
  }

  private chooseFormations(): void {
    const g = this.game, school = g.school(this.fid), f = this.f;
    if (school < 1) return;
    const inf = g.army(this.fid, 'inf').filter((u) => u.guard === undefined);
    // Pitkä matka vapaassa muodossa, rivit kootaan vasta, kun vihollisen joukko tai rakennus on lähellä.
    const foes = [...g.s.units.filter((u) => u.side !== this.fid && u.guard === undefined), ...g.s.buildings.filter((x) => x.side !== this.fid)];
    const close = inf.filter((u) => foes.some((e) => dist(e, u) < 90)).length;
    const want = close < Math.max(2, inf.length * 0.2) ? 'loose' : inf.length < 3 || this.enemyShare('ranged') > 0.35 ? 'shieldwall' : 'legion';
    if (f.formation.inf !== want) g.setFormation(this.fid, 'inf', want);
    if (school >= 2 && f.formation.cav !== 'wedge') g.setFormation(this.fid, 'cav', 'wedge');
  }

  /** Kohteet: lähetetään ratsuväki (tai jalkaväki) valtaamaan, komentaja noutaa aarteet. */
  private sites(m: Memory): boolean {
    const g = this.game, f = this.f, s = g.s, castle = g.castleOf(this.fid)!;
    const free = s.sites.filter((x) => capturable(x.kind) && x.owner !== this.fid && g.reachable(castle, x));
    const group: Group = g.army(this.fid, 'cav').length >= 2 ? 'cav' : 'inf';
    if (free.length && g.army(this.fid, group).length >= 2) {
      const target = free.sort((a, b) => dist(a, castle) - dist(b, castle))[0];
      const guards = s.units.filter((u) => u.guard === target.id).reduce((a, u) => a + value(u), 0);
      if (this.power(this.fid) > guards * 1.6 + 10) g.command(this.fid, { type: 'move', x: target.x, y: target.y }, group);
    } else if (f.orders[group].type === 'move' && m.mode === 'idle') g.command(this.fid, { type: 'guard' }, group);
    const chest = s.sites.find((x) => x.kind === 'treasure' && !x.taken && !s.units.some((u) => u.guard === x.id) && g.reachable(castle, x)
      && !s.units.some((u) => u.side !== this.fid && dist(u, x) < 70));
    if (chest && this.tune.walk) { m.goal = { x: chest.x, y: chest.y }; return true; }
    return false;
  }

  /** Vapaa-aika: liikkuva kiertää kylien ja kohteiden välillä (kävely kerryttää kokemusta ja manaa). */
  private idle(m: Memory, castle: Building): void {
    const g = this.game, f = this.f;
    if (!this.tune.walk) { m.goal = castle; return; }
    const stops: Vec2[] = g.s.buildings.filter((b) => b.side === this.fid && (b.type === 'village' || b.type === 'castle' || b.type === 'tower'));
    for (const x of g.s.sites) if (x.owner === this.fid) stops.push(x);
    if (!m.goal || dist(f.commander, m.goal) < 6) {
      m.patrol = (m.patrol + 1) % Math.max(1, stops.length);
      const p = stops[m.patrol] ?? castle;
      m.goal = this.style === 'mobile' || this.random() < 0.5 ? { x: p.x + (this.random() - 0.5) * 20, y: p.y + (this.random() - 0.5) * 20 } : castle;
    }
  }

  // ---------- Taiat ----------

  private spells(): void {
    const g = this.game, f = this.f, c = f.commander, s = g.s;
    if (c.down || f.mana < 12) return;
    const foes = s.units.filter((u) => u.side !== this.fid && (u.side >= 0 || u.guard === undefined || dist(u, c) < 60) && dist(u, c) < 160);
    const own = s.units.filter((u) => u.side === this.fid && dist(u, c) < 45);
    const fighting = own.some((u) => s.time - (u.ft ?? -99) < 3);
    const battle = s.units.filter((u) => u.side === this.fid && s.time - (u.ft ?? -99) < 4 && dist(u, c) < 130).length >= 3;
    const tryCast = (id: SpellId, p?: Vec2) => !g.cast(this.fid, id, p);
    // Parannus: komentaja tai joukot haavoittuneita.
    const wounded = own.reduce((a, u) => a + ((UNITS[u.type].stats.hp ?? 1) * UNITS[u.type].figs - u.hp), 0);
    if ((c.hp < g.commanderMaxHp(this.fid) * 0.6 || wounded >= 6) && tryCast('heal')) return;
    if (foes.length) {
      // Tihein vihollisrypäs taian kantaman sisällä.
      const best = (radius: number, range: number) => {
        let p: Vec2 | null = null, n = 0;
        for (const a of foes) {
          if (dist(a, c) > range) continue;
          const k = foes.filter((b) => dist(a, b) < radius).length;
          if (k > n) { n = k; p = a; }
        }
        return { p, n };
      };
      // Kutsut ensin: ne ovat taistelun paras apu, ja vahvin kutsu kannattaa odottaa.
      const calls = (['drake', 'giant', 'summon', 'spirit'] as SpellId[]);
      if (battle) for (const id of calls) if (tryCast(id)) return;
      // Kutsu on jo ladattu, vain mana puuttuu: säästetään sille eikä tuhlata pieniin taikoihin.
      if (calls.some((id) => g.whyNotCast(this.fid, id)?.startsWith('🔮'))) return;
      for (const id of ['meteor', 'chainLightning', 'fireball', 'lightning'] as SpellId[]) {
        const d = SPELLS[id];
        if (g.whyNotCast(this.fid, id)) continue;
        const { p, n } = best(d.radius, g.spellRange(this.fid, id));
        if (p && n >= (id === 'lightning' ? 1 : 2) && tryCast(id, { x: p.x, y: p.y })) return;
      }
      if (fighting && own.length >= 3) {
        const archers = foes.some((u) => UNITS[u.type].stats.ranged);
        if (archers && tryCast('stormWall', { x: own[0].x, y: own[0].y })) return;
        for (const id of ['stoneSkin', 'flamingArrows', 'haste'] as SpellId[]) if (tryCast(id)) return;
      }
    }
  }
}
