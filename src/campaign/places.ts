// Paikat: oikeiden talojen päällä olevat fantasiarakennukset, joiden luona komentajan kannattaa käydä.
// Temppelin, kauppahallin ja linnakkeen voi vallata; akatemia, majatalo ja noidan torni palvelevat kävijää.
// Kaupungissa rakennuksia on satoja ja maalla parikymmentä, joten hyötyä rajaavat samat luvut kaikkialla:
// valtakunta pitää enintään `max` saman lajin rakennusta, ja sama palvelu toimii uudestaan vasta tauon jälkeen.
import type { Vec2 } from '../core/geo';
import { fitBox } from '../map/fantasyBuildings';
import type { LandmarkKind } from '../map/landmarks';
import { COMMANDER, RULES } from './content';
import type { Faction, Game } from './rules';
import { T, type Grid } from './terrain';

export interface Place extends Vec2 {
  id: number; kind: LandmarkKind;
  /** Pohjan suorakaide: pitkän sivun suunta ja puolikkaat mitat (m). */
  ux: number; uy: number; l: number; w: number;
  /** Lähin kuljettava ruutu (bottien kohde). */
  door: Vec2;
  /** -1 = ei kenenkään, muuten valtakunnan indeksi. */
  owner: number;
  /** Milloin rakennus palvelee valtakuntaa uudestaan (peliaika). */
  next: Record<number, number>;
}
/** Komentajan käynti: missä ja kuinka kauan (s). */
export interface Visit { id: number; t: number }

const P = RULES.places;
const fi = (v: number) => String(v).replace('.', ',');
export const PLACES: Record<LandmarkKind, { name: string; icon: string; take: boolean; info: string }> = {
  temple: { name: 'Temppeli', icon: '⛩️', take: true, info: `Vallattuna +${fi(P.mana)} 🔮/s (enintään ${P.max} temppeliä)` },
  market: { name: 'Kauppahalli', icon: '🛒', take: true, info: `Vallattuna +${fi(P.gold)} 💰/s (enintään ${P.max} hallia)` },
  keep: { name: 'Linnake', icon: '🏴', take: true, info: `Vallattuna näkee ${P.sight} m ja nostaa joukkokattoa +${P.army} (enintään ${P.max} linnaketta)` },
  academy: { name: 'Velhoakatemia', icon: '🎓', take: false, info: `Komentaja oppii: +${P.xp} ⭐ ja +${P.study} 🔮` },
  inn: { name: 'Majatalo', icon: '🍺', take: false, info: `Komentaja paranee, ja ${P.hire} 💰 palkkaa jalkaväkijoukon` },
  tower: { name: 'Noidan torni', icon: '👁️', take: false, info: `Paljastaa viholliset ${P.reveal} m säteellä ${P.revealTime} s ajaksi` },
};

/** Etäisyys rakennuksen seinään (0 = sisällä). */
export function toPlace(p: Place, q: Vec2): number {
  const dx = q.x - p.x, dy = q.y - p.y;
  return Math.hypot(Math.max(0, Math.abs(dx * p.ux + dy * p.uy) - p.l), Math.max(0, Math.abs(dy * p.ux - dx * p.uy) - p.w));
}

/** Paikat alueen taloista. Pois jäävät alueen ulkopuoliset ja ne, joiden viereen ei pääse. */
export function makePlaces(houses: readonly { ring: Vec2[]; kind?: LandmarkKind | null }[], grid: Grid): Place[] {
  const r1 = (v: number) => Math.round(v * 10) / 10, out: Place[] = [];
  for (const { ring, kind } of houses) {
    if (!kind) continue;
    const b = fitBox(ring), at = { x: r1(b.cx), y: r1(b.cy) };
    if (!grid.inside(at) || grid.cells[grid.index(at)] === T.OUT) continue;
    const door = grid.center(grid.nearestPassable(grid.index(at)));
    const p: Place = { id: out.length, kind, ...at, ux: Math.round(b.ux * 1e3) / 1e3, uy: Math.round(b.uy * 1e3) / 1e3, l: r1(b.long / 2), w: r1(b.wide / 2), door, owner: -1, next: {} };
    if (toPlace(p, door) < P.reach) out.push(p);
  }
  return out;
}

export const held = (g: Game, fid: number, kind: LandmarkKind) => (g.s.places ?? []).reduce((n, p) => n + (p.owner === fid && p.kind === kind ? 1 : 0), 0);

/** Sekunteja, kunnes paikasta on taas hyötyä valtakunnalle; 0 = heti, null = ei mitään tehtävää (oma tai raja täynnä). */
export function waitFor(g: Game, fid: number, p: Place): number | null {
  if (PLACES[p.kind].take) return p.owner === fid || p.owner < 0 && held(g, fid, p.kind) >= P.max ? null : 0;
  return Math.max(0, (p.next[fid] ?? 0) - g.s.time, (g.f(fid).served?.[p.kind] ?? 0) - g.s.time);
}

/** Vihollinen paikalla estää valtauksen. */
const contested = (g: Game, fid: number, p: Place) => g.s.units.some((u) => u.side !== fid && u.hp > 0 && toPlace(p, u) < P.reach)
  || g.s.factions.some((o) => o.id !== fid && o.alive && !o.commander.down && toPlace(p, o.commander) < P.reach);

function serve(g: Game, f: Faction, p: Place): void {
  const s = g.s, d = PLACES[p.kind], c = f.commander, fx = (kind: 'capture' | 'treasure') => g.fx.push({ kind, x: p.x, y: p.y, side: f.id, color: f.color });
  if (d.take) {
    // Raja täynnä: vihollisen rakennuksen voi silti vapauttaa.
    const full = held(g, f.id, p.kind) >= P.max;
    p.owner = full ? -1 : f.id;
    g.gainXp(f.id, RULES.xp.capture);
    g.events.push({ fid: f.id, text: full ? `🏳️ ${d.icon} ${P.max}/${P.max}` : `🚩 ${d.icon} ${d.name} ${held(g, f.id, p.kind)}/${P.max}` });
    fx('capture');
    return;
  }
  p.next[f.id] = s.time + P.again;
  (f.served ??= {})[p.kind] = s.time + P.pause;
  let gain = '';
  if (p.kind === 'academy') { g.gainXp(f.id, P.xp); f.mana += P.study; gain = `+${P.xp}⭐ +${P.study}🔮`; }
  else if (p.kind === 'tower') { s.zones.push({ kind: 'eye', side: f.id, x: p.x, y: p.y, r: P.reveal, until: s.time + P.revealTime }); gain = `${P.reveal} m`; }
  else {
    c.hp = g.commanderMaxHp(f.id);
    gain = '❤️';
    if (f.gold >= P.hire && g.army(f.id).length < g.armyCap(f.id)) { f.gold -= P.hire; g.spawn('spear', f.id, p.door); gain += ` +${g.look('spear', f.id).icon} −${P.hire}💰`; }
  }
  g.events.push({ fid: f.id, text: `${d.icon} ${d.name}: ${gain}` });
  fx('treasure');
}

/** Komentajien käynnit, kerran sekunnissa: lähin hyödyllinen paikka ulottuvilla etenee, kunnes käynti on valmis. */
export function placesTick(g: Game, dt: number): void {
  const list = g.s.places;
  if (!list?.length) return;
  for (const f of g.s.factions) {
    if (!f.alive || f.commander.down) { delete f.visit; continue; }
    let best: Place | null = null, near: number = P.reach;
    for (const p of list) {
      const d = toPlace(p, f.commander);
      if (d < near && waitFor(g, f.id, p) === 0) { near = d; best = p; }
    }
    if (!best) { delete f.visit; continue; }
    // Aloitettu käynti jatkuu, vaikka toinen paikka olisi hetken lähempänä (GPS:n värinä).
    const now = f.visit && list[f.visit.id], p = now && toPlace(now, f.commander) < P.reach && waitFor(g, f.id, now) === 0 ? now : best;
    if (f.visit?.id !== p.id) f.visit = { id: p.id, t: 0 };
    if (PLACES[p.kind].take && contested(g, f.id, p)) continue;
    f.visit!.t += dt;
    if (f.visit!.t >= P.time) { delete f.visit; serve(g, f, p); }
  }
}

/** Paikka napautuksen kohdalla. */
export const placeAt = (g: Game, q: Vec2): Place | null => (g.s.places ?? []).find((p) => toPlace(p, q) < 1) ?? null;

/** Kartalla näkyvät merkit: omat ja vieraat vallatut sekä pelaajan lähellä olevat (muuten kaupunki täyttyisi merkeistä). */
export function shownPlaces(g: Game, fid: number | null): Place[] {
  const list = g.s.places ?? [];
  if (fid === null || fid < 0) return list.filter((p) => p.owner >= 0);
  const c = g.f(fid).commander, d = new Map(list.map((p) => [p, toPlace(p, c)]));
  const near = list.filter((p) => p.owner < 0 && d.get(p)! < P.show).sort((a, b) => d.get(a)! - d.get(b)!).slice(0, P.badges);
  return [...list.filter((p) => p.owner >= 0), ...near];
}

/** Merkin tila: väri, eteneminen 0..1 ja tauko sekunteina. */
export function placeState(g: Game, fid: number | null, p: Place): { color: string; share: number; wait: number } {
  const who = g.s.factions.find((f) => f.visit?.id === p.id), wait = fid === null || fid < 0 ? 0 : waitFor(g, fid, p) ?? 0;
  return { color: p.owner >= 0 ? g.f(p.owner).color : '', share: who ? Math.min(1, who.visit!.t / P.time) : 0, wait };
}

/** Botille: lähin hyödyllinen paikka kohtuullisen kävelyn päässä linnasta, tai null. */
export function goodPlace(g: Game, fid: number, castle: Vec2): Place | null {
  const f = g.f(fid), c = f.commander, hurt = c.hp < g.commanderMaxHp(fid) - COMMANDER.hp * 0.3;
  let best: Place | null = null, score = Infinity;
  for (const p of g.s.places ?? []) {
    const home = Math.hypot(p.x - castle.x, p.y - castle.y);
    if (home > P.botRange || waitFor(g, fid, p) !== 0 || p.kind === 'tower' || p.kind === 'inn' && !hurt && f.gold < P.hire * 3) continue;
    const v = Math.hypot(p.x - c.x, p.y - c.y) + home * 0.3 - (PLACES[p.kind].take ? 80 : 0);
    if (v >= score || !g.reachable(castle, p.door) || g.s.units.some((u) => u.side !== fid && Math.hypot(u.x - p.x, u.y - p.y) < 70)) continue;
    score = v; best = p;
  }
  return best;
}
