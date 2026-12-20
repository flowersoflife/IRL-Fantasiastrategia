import type { Vec2 } from '../core/geo';
import { BUILDINGS, CASTLE_LEVELS, Game, newGame, SPELLS, UPGRADE_IDS, type BuildingType, type SpellId } from './rules';
import type { ScenarioId } from './scenario';

/**
 * Botti pelaajan paikalle: kävelee komentajana kartalla, rakennuttaa, käskee joukkoja ja taikoo.
 * Sitä vastaan pelaa Gorak, joten bottiottelussa kaksi tekoälyä ottaa yhteen.
 * Tyyli 'turtle' on vertailukohta: komentaja seisoo linnassa koko pelin. Sen ei pitäisi voittaa.
 */
export type BotStyle = 'mobile' | 'turtle';

export const BOT_STYLES: Record<BotStyle, { name: string; info: string }> = {
  mobile: { name: 'Liikkuva komentaja', info: 'perustaa kyliä, kerää aarteita ja johtaa joukkoja paikan päällä' },
  turtle: { name: 'Linnassa istuja', info: 'komentaja ei liiku linnasta' },
};

/** Kävelyvauhti m/s. */
const WALK = 1.4;
const PLAN: BuildingType[] = ['farm', 'lumber', 'barracks', 'village', 'range', 'farm', 'smithy', 'village', 'lumber', 'mine', 'barracks', 'stable', 'village', 'mages', 'mine', 'tower', 'range', 'village', 'farm', 'lumber'];

const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

export class CommanderBot {
  private think = 0;
  private goal: Vec2 | null = null;
  private wave = 0;
  private attacking = false;
  /** Mitä botti tekee nyt (näytetään katsojalle). */
  doing = '';

  constructor(readonly g: Game, readonly style: BotStyle, private readonly random: () => number = Math.random) {}

  /** Kutsu ennen jokaista g.tick(dt):tä. */
  step(dt: number): void {
    const g = this.g, c = g.s.commander;
    if (g.over || c.down) return;
    if (g.s.phase === 'setup') {
      g.build('castle', { x: c.x, y: c.y });
      return;
    }
    this.think -= dt;
    if (this.think <= 0) {
      this.think = 1;
      this.decide();
    }
    if (this.style === 'mobile' && this.goal && dist(c, this.goal) > 3) {
      const p = { x: c.x, y: c.y };
      g.stepTowards(p, this.goal, WALK * dt);
      g.moveCommander(p);
    }
  }

  private decide(): void {
    const g = this.g, s = g.s, c = s.commander, castle = g.castle!, w = s.warlord;
    const mobile = this.style === 'mobile';
    this.castSpells();

    // Rakentaminen suunnitelman mukaan
    const count = (t: BuildingType) => s.buildings.filter(b => b.side === 0 && b.type === t).length;
    const next = PLAN.filter((t, i) => (mobile || t !== 'village') && count(t) < PLAN.slice(0, i + 1).filter(x => x === t).length)[0];
    let wantGoal: Vec2 | null = null;
    if (next && g.canAfford(BUILDINGS[next].cost)) {
      if (next === 'village') {
        const spot = this.villageSpot();
        if (spot) {
          if (g.build('village', spot) === null) this.doing = 'perusti kylän';
          else wantGoal = spot;
        }
      } else {
        const spot = this.spotFor(next);
        if (spot) g.build(next, spot);
        else if (mobile) wantGoal = this.nearestAnchor(c);
      }
    }
    if (s.castleLevel < CASTLE_LEVELS.length && count('barracks') && g.castleUp() === null) this.doing = 'paransi linnaa';
    for (const id of UPGRADE_IDS) if (g.upgradeTroops(id) === null) this.doing = 'päivitti joukot';
    if (g.whyNotUpgrade() === null && s.rangeLevel < 1) g.upgradeRange();

    // Joukot: puolustus, hyökkäysaallot
    const army = g.army(), threat = w.force > 0 || g.horde().some(u => dist(u, castle) < 120);
    if (threat && !this.attacking) {
      g.command({ type: 'home' });
    } else if (!this.attacking && army.length >= 7 + this.wave * 3) {
      this.attacking = true;
      this.wave++;
      g.command({ type: 'attack' });
    } else if (this.attacking && army.length < 3) {
      this.attacking = false;
      g.command({ type: 'home' });
    }

    if (!mobile) { this.doing = this.attacking ? 'lähetti joukot, itse linnassa' : 'odottaa linnassa'; return; }

    // Komentajan liike: haavoittuneena kotiin, muuten joukkojen mukana, rakentamassa tai aarteella
    const maxHp = g.commanderMaxHp;
    if (c.hp < maxHp * 0.45) { this.goal = { x: castle.x, y: castle.y }; this.doing = 'toipuu linnassa'; return; }
    if (this.attacking && army.length) {
      const mid = army.reduce((m, u) => ({ x: m.x + u.x / army.length, y: m.y + u.y / army.length }), { x: 0, y: 0 });
      const back = dist(mid, castle) || 1;
      this.goal = { x: mid.x + (castle.x - mid.x) / back * 15, y: mid.y + (castle.y - mid.y) / back * 15 };
      this.doing = 'johtaa hyökkäystä';
      return;
    }
    if (threat) { this.goal = { x: castle.x, y: castle.y }; this.doing = 'puolustaa linnaa'; return; }
    if (wantGoal) { this.goal = wantGoal; this.doing = next === 'village' ? 'kävelee perustamaan kylää' : 'kävelee rakentamaan'; return; }
    const treasure = s.sites.find(x => x.kind === 'treasure' && !x.taken && !s.units.some(u => u.guard === x.id) && g.reachable(castle, x));
    if (treasure) { this.goal = { x: treasure.x, y: treasure.y }; this.doing = 'hakee aarretta'; return; }
    // Muuten kiertää omaa aluetta (kävely kerryttää kokemusta ja manaa)
    if (!this.goal || dist(c, this.goal) < 6) {
      const anchors = [castle, ...g.villages];
      const a = anchors[Math.floor(this.random() * anchors.length)], ang = this.random() * Math.PI * 2;
      const p = { x: a.x + Math.cos(ang) * 50, y: a.y + Math.sin(ang) * 50 };
      this.goal = g.grid.inside(p) && g.reachable(castle, p) ? p : { x: castle.x, y: castle.y };
      this.doing = 'kiertää aluetta';
    }
  }

  private castSpells(): void {
    const g = this.g, s = g.s, c = s.commander;
    const foes = [...s.units.filter(u => u.side === 1 && u.hp > 0), ...(s.warlord.down ? [] : [s.warlord])];
    const try1 = (id: SpellId, p?: Vec2) => g.whyNotCast(id, p) === null && g.cast(id, p) === null;
    let best: Vec2 | null = null, most = 0;
    for (const f of foes) {
      if (dist(f, c) > SPELLS.fireball.range) continue;
      const n = foes.filter(o => dist(o, f) < SPELLS.fireball.radius).length;
      if (n > most) { most = n; best = f; }
    }
    if (best && most >= 3 && try1('fireball', { x: best.x, y: best.y })) return;
    const near = foes.filter(f => dist(f, c) < 60);
    if (near.length && try1('lightning', { x: near[0].x, y: near[0].y })) return;
    if (near.length >= 3 && try1('summon')) return;
    if (near.length >= 3 && g.army().length >= 3 && try1('stoneSkin')) return;
    if (this.attacking && try1('haste')) return;
    if (best && most >= 2 && s.mana > 60) try1('fireball', { x: best.x, y: best.y });
  }

  private nearestAnchor(p: Vec2): Vec2 {
    const g = this.g, anchors = [g.castle!, ...g.villages];
    return anchors.reduce((a, b) => (dist(a, p) < dist(b, p) ? a : b));
  }

  /** Paras paikka rakennukselle käskyn kantamalla ja omalla alueella. */
  private spotFor(type: BuildingType): Vec2 | null {
    const g = this.g, c = g.s.commander, anchors = [g.castle!, ...g.villages];
    let best: Vec2 | null = null, score = -Infinity;
    for (const a of anchors) {
      for (const r of [30, 45, 60, 75, 88]) {
        for (let k = 0; k < 12; k++) {
          const ang = (k / 12) * Math.PI * 2 + r;
          const p = g.grid.center(g.grid.index({ x: a.x + Math.cos(ang) * r, y: a.y + Math.sin(ang) * r }));
          if (g.whyNotBuild(type, p)) continue;
          const y = g.cellYield(p);
          const v = (type === 'farm' ? y.food * 30 : type === 'lumber' ? y.hammers * 30 : type === 'mine' ? g.grid.level(p) * 40 + (g.s.sites.some(x => x.kind === 'gold' && x.owner === 0 && dist(x, p) < 30) ? 80 : 0) : 0) - dist(p, c) * 0.2;
          if (v > score) { score = v; best = p; }
        }
      }
    }
    return best;
  }

  /** Uusi kylä: riittävän kauas muista, kohti valtaamattomia kohteita ja örkkejä. */
  private villageSpot(): Vec2 | null {
    const g = this.g, s = g.s, castle = g.castle!, anchors = [castle, ...g.villages];
    const lure = s.sites.filter(x => x.kind !== 'treasure' && x.owner !== 0);
    const target = lure[0] ?? g.fortress ?? castle;
    let best: Vec2 | null = null, score = -Infinity;
    for (const a of anchors) {
      for (let k = 0; k < 16; k++) {
        const ang = (k / 16) * Math.PI * 2, r = 120 + (k % 3) * 12;
        const p = g.grid.center(g.grid.index({ x: a.x + Math.cos(ang) * r, y: a.y + Math.sin(ang) * r }));
        if (!g.grid.inside(p) || !g.grid.passable(g.grid.index(p)) || !g.reachable(castle, p)) continue;
        if (s.buildings.some(b => dist(b, p) < 25) || anchors.some(b => dist(b, p) < 112)) continue;
        if (g.fortress && dist(p, g.fortress) < 140) continue;
        const v = -dist(p, target) - dist(p, castle) * 0.3;
        if (v > score) { score = v; best = p; }
      }
    }
    return best;
  }
}

export interface SimResult { winner: 'bot' | 'gorak' | 'none'; time: number; level: number; walked: number; villages: number; reason: string }

/** Pelaa kokonaisen bottiottelun ilman käyttöliittymää. */
export function simulate(style: BotStyle, cells: Uint8Array, size: number, seed = 1, opts: { relief?: Uint8Array; scenario?: ScenarioId; maxTime?: number; start?: Vec2 } = {}): SimResult {
  let x = seed;
  const random = () => (x = (x * 16807) % 2147483647) / 2147483647;
  const g = new Game(newGame({ lat: 61, lon: 25 }, size, cells, opts.relief, opts.scenario ?? 'mixed'), random);
  const start = opts.start ?? { x: -size * 0.3, y: -size * 0.1 };
  g.moveCommander(start);
  const bot = new CommanderBot(g, style, random);
  const max = opts.maxTime ?? 2400;
  while (!g.over && g.s.time < max) {
    bot.step(0.25);
    g.tick(0.25);
    g.events.length = 0;
    g.fx.length = 0;
  }
  return {
    winner: g.s.phase === 'won' ? 'bot' : g.s.phase === 'lost' ? 'gorak' : 'none',
    time: Math.round(g.s.time), level: g.level, walked: Math.round(g.s.walked), villages: g.villages.length, reason: g.s.reason ?? '',
  };
}
