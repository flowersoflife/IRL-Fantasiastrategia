// Voittotavat: mitä muuta kuin kaikkien muiden kaatamalla voi voittaa. Viimeinen pystyssä oleva voittaa aina, ja
// komentajan kaatuminen tai linnan menetys on aina häviö (rules.ts, eliminate).
// Obeliski on kohde (scenario.ts) linnojen puolivälissä. Kello käy sille, joka on obeliskilla yksin.
import type { Vec2 } from '../core/geo';
import { RULES } from './content';
import type { Building, Game } from './rules';
import type { Site } from './scenario';
import { T, type Grid } from './terrain';

export type GoalId = 'conquest' | 'obelisk' | 'crown' | 'points';
export type GoalLength = 'short' | 'normal' | 'long';
const G = RULES.goal;
export const GOALS: Record<GoalId, { name: string; icon: string; info: string }> = {
  conquest: { name: 'Valloitus', icon: '⚔️', info: 'Viimeinen pystyssä oleva valtakunta voittaa' },
  obelisk: { name: 'Obeliskin herruus', icon: '🗼', info: `Pidä keskellä olevaa obeliskia hallussa riittävän kauan. Kello käy, kun joukkosi tai komentajasi on alle ${G.reach} m päässä eikä vihollisia ole paikalla` },
  crown: { name: 'Kruunajaiset', icon: '👑', info: `Komentajan on itse seistävä obeliskilla, alle ${G.reach} m päässä. Kello pysähtyy, jos hän lähtee tai vihollinen tulee paikalle` },
  points: { name: 'Valtapisteet', icon: '🚩', info: `Kerää pisteitä: kylä ${G.village}, vallattu kohde ${G.site} ja vallattu fantasiarakennus ${G.place} minuutissa, aarre ${G.treasure}, kaadettu joukko ${String(G.kill).replace('.', ',')}, kaadettu valtakunta ${G.conquer}` },
};
export const GOAL_IDS = Object.keys(GOALS) as GoalId[];
export const LENGTHS: Record<GoalLength, string> = { short: 'Lyhyt', normal: 'Tavallinen', long: 'Pitkä' };
export const LENGTH_IDS = Object.keys(LENGTHS) as GoalLength[];

/** Tavoitteen koko: sekunteja obeliskilla tai pisteitä. */
export const goalSize = (id: GoalId, len: GoalLength): number => (id === 'conquest' ? 0 : G[id][len]);
export const goalOf = (g: Game): GoalId => g.s.goal ?? 'conquest';
export const goalTarget = (g: Game): number => goalSize(goalOf(g), g.s.goalLength ?? 'normal');
export const usesObelisk = (id: GoalId) => id === 'obelisk' || id === 'crown';
/** Koko tekstinä: "5 min" tai "100 p". */
export const goalText = (id: GoalId, len: GoalLength): string => (id === 'points' ? `${goalSize(id, len)} p` : `${goalSize(id, len) / 60} min`);

/** Valtakunnan eteneminen 0..1. */
export function goalShare(g: Game, fid: number): number {
  const target = goalTarget(g);
  return target ? Math.min(1, (g.f(fid).goal ?? 0) / target) : 0;
}
export const obeliskOf = (g: Game): Site | null => g.s.sites.find((x) => x.kind === 'obelisk') ?? null;
/** Sekunteja, kunnes obeliski herää (0 = hereillä). */
export const obeliskSleep = (g: Game): number => Math.max(0, G.wake - g.s.time);

const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

/** Miten hyvin ruutu sopii obeliskille, jonka luo pelaaja oikeasti kävelee: polku ensin, ei ajotietä, peltoa eikä suota. */
const GROUND: Partial<Record<number, number>> = { [T.PATH]: 30, [T.OPEN]: 15, [T.FOREST]: 5, [T.FIELD]: -40, [T.ROAD]: -40, [T.WETLAND]: -90, [T.DITCH]: -90 };

/** Pahin este lähellä: talon, veden tai alueen reunan viereen obeliskia ei panna. */
function blocked(g: Grid, i: number): boolean {
  const cx = i % g.n, cy = Math.floor(i / g.n);
  for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) {
    if (x < 0 || y < 0 || x >= g.n || y >= g.n || !g.passable(y * g.n + x)) return true;
  }
  return false;
}

/** Obeliskin paikka: tasapuolinen matka linnoilta, lähellä niiden keskikohtaa ja kävellen saavutettavissa. */
export function obeliskSpot(game: Game, castles: Building[]): Vec2 {
  const g = game.grid, mid = { x: 0, y: 0 };
  for (const c of castles) { mid.x += c.x / castles.length; mid.y += c.y / castles.length; }
  const find = (strict: boolean): Vec2 | null => {
    let best = -1, score = -Infinity;
    for (let i = 0; i < g.cells.length; i++) {
      if (!g.passable(i) || strict && blocked(g, i)) continue;
      const p = g.center(i), ds = castles.map((c) => dist(c, p)), near = Math.min(...ds);
      if (strict && near < G.gap) continue;
      const v = (GROUND[g.cells[i]] ?? 0) - dist(p, mid) * 0.6 - (Math.max(...ds) - near) * 0.6;
      if (v > score && castles.every((c) => game.reachable(c, p))) { score = v; best = i; }
    }
    return best < 0 ? null : g.center(best);
  };
  return find(true) ?? find(false) ?? g.center(g.nearestPassable(g.index(mid)));
}

/** Ketkä ovat obeliskilla. hold = kelpaa hallintaan (kruunajaisissa vain komentaja), any = estää muiden kellon. */
function present(g: Game, site: Site): { hold: Set<number>; any: Set<number> } {
  const hold = new Set<number>(), any = new Set<number>(), crown = goalOf(g) === 'crown';
  for (const u of g.s.units) if (u.side >= 0 && u.hp > 0 && dist(u, site) < G.reach) { any.add(u.side); if (!crown) hold.add(u.side); }
  for (const f of g.s.factions) if (f.alive && !f.commander.down && dist(f.commander, site) < G.reach) {
    any.add(f.id);
    hold.add(f.id);
    f.commander.shown = Math.max(f.commander.shown ?? 0, g.s.time + 2);   // obeliskin valo paljastaa myös metsässä
  }
  return { hold, any };
}

/** Lisää etenemistä ja ilmoittaa kaikille, kun puolet ja kolme neljäsosaa täyttyy. */
function advance(g: Game, fid: number, n: number): void {
  const f = g.f(fid), target = goalTarget(g), before = Math.floor(4 * (f.goal ?? 0) / target);
  f.goal = (f.goal ?? 0) + n;
  const now = Math.min(4, Math.floor(4 * f.goal / target));
  if (now > before && now >= 2 && now < 4) g.events.push({ fid: -1, text: `${GOALS[goalOf(g)].icon} ${f.icon} ${now * 25} %` });
}

/** Pisteitä tapahtumasta (aarre, kaadettu joukko tai valtakunta). Muissa voittotavoissa ei tee mitään. */
export function award(g: Game, fid: number, n: number): void {
  if (goalOf(g) === 'points' && !g.over && g.f(fid).alive) advance(g, fid, n);
}

/** Pisteitä minuutissa omista kylistä, kohteista ja fantasiarakennuksista. */
export function pointRate(g: Game, fid: number): number {
  let n = 0;
  for (const b of g.s.buildings) if (b.side === fid && b.type === 'village' && b.left <= 0) n += G.village;
  for (const x of g.s.sites) if (x.owner === fid) n += G.site;
  for (const p of g.s.places ?? []) if (p.owner === fid) n += G.place;
  return n;
}

function obeliskTick(g: Game, site: Site, dt: number): void {
  const s = g.s;
  if (s.time < G.wake) return;
  if (!site.awake) {
    site.awake = true;
    g.events.push({ fid: -1, text: '🗼✨ Obeliski heräsi' });
    g.fx.push({ kind: 'capture', x: site.x, y: site.y, side: -1, color: '#ffe39a' });
  }
  const { hold, any } = present(g, site);
  site.contested = any.size > 1;
  site.owner = any.size === 1 && hold.size === 1 ? [...hold][0] : -1;
  if (site.owner < 0) return;
  const f = g.f(site.owner);
  if (site.cap !== f.id) {   // haltija vaihtui (sama haltija palaa ilman uutta ilmoitusta)
    site.cap = f.id;
    g.events.push({ fid: -1, text: `🗼 ${f.icon} ${f.name}` });
    g.fx.push({ kind: 'capture', x: site.x, y: site.y, side: f.id, color: f.color });
  }
  advance(g, f.id, dt);
}

/** Voittotavan eteneminen, kerran sekunnissa. */
export function victoryTick(g: Game, dt: number): void {
  const id = goalOf(g);
  if (id === 'conquest' || g.over) return;
  if (id === 'points') for (const f of g.alive()) advance(g, f.id, pointRate(g, f.id) * dt / 60);
  else {
    const site = obeliskOf(g);
    if (site) obeliskTick(g, site, dt);
  }
  const top = g.alive().sort((a, b) => (b.goal ?? 0) - (a.goal ?? 0));
  if (top.length && (top[0].goal ?? 0) >= goalTarget(g)) g.win(top.map((f) => f.id), `${GOALS[id].icon} ${GOALS[id].name}`);
}
