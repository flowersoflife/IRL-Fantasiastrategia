// Kaveripeli: kaksi ihmistä samassa pelissä. Isännän laite laskee pelin, ja kaverin laite näyttää sen ja lähettää käskyt.
// Tässä ovat pelin tilan jakaminen ja kaverin käskyt, ilman verkkoa ja näyttöä (yhteys: duelSession.ts).
import { AREA_SHAPES, GameArea, type AreaShape } from '../core/gameArea';
import type { Vec2 } from '../core/geo';
import type { Dispatch } from './relay';
import {
  BUILDINGS, FORMATIONS, Game, GROUP_IDS, SPELLS, TERRAIN_VERSION, UNITS, UPGRADES,
  type Building, type BuildingType, type CampaignState, type Group, type Order, type SpellId, type UnitType, type UpgradeId,
} from './rules';
import { CELL } from './terrain';
import type { FormationId } from './visualTypes';

/** Isännän ja kaverin valtakunnat. Botit ovat näiden jälkeen. */
export const HOST_FID = 0, GUEST_FID = 1;

// ---------- Kenttä (lähetetään kerran) ----------

export interface World { lat: number; lon: number; size: number; shape: AreaShape; poly: [number, number][] | null; cells: string; relief?: string; ground?: string }

export function worldOf(area: GameArea, s: CampaignState): World {
  return {
    lat: area.center.lat, lon: area.center.lon, size: area.sizeMeters, shape: area.shape, poly: area.poly?.map((p) => [p.x, p.y]) ?? null,
    cells: s.cells, relief: s.relief, ground: s.ground,
  };
}

const num = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && v >= lo && v <= hi;

/** Vastaanotettu kenttä tarkistettuna, tai null. */
export function readWorld(v: unknown): { area: GameArea; world: World } | null {
  const w = v as World | null;
  if (!w || !num(w.lat, -90, 90) || !num(w.lon, -180, 180) || !num(w.size, 100, 3000) || !AREA_SHAPES.includes(w.shape)) return null;
  const n = Math.round(w.size / CELL) ** 2;
  if (typeof w.cells !== 'string' || w.cells.length !== n || /\D/.test(w.cells)) return null;
  if (w.relief !== undefined && (typeof w.relief !== 'string' || w.relief.length !== n || /\D/.test(w.relief))) return null;
  if (w.ground !== undefined && typeof w.ground !== 'string') return null;
  const poly = Array.isArray(w.poly) && w.poly.length <= 200 && w.poly.every((p) => Array.isArray(p) && num(p[0], -3000, 3000) && num(p[1], -3000, 3000)) ? w.poly.map(([x, y]) => ({ x, y })) : null;
  if (w.shape === 'custom' && !poly) return null;
  return { area: new GameArea({ lat: w.lat, lon: w.lon }, w.size, w.shape, poly), world: w };
}

// ---------- Pelin tila (lähetetään jatkuvasti) ----------

const LISTS = ['factions', 'buildings', 'units', 'sites', 'places', 'couriers'] as const;
const PLAIN = ['time', 'phase', 'winner', 'reason', 'zones', 'nextId', 'scenario', 'goal', 'goalLength', 'fog', 'horse', 'relay', 'duel'] as const;
export type Snapshot = Pick<CampaignState, (typeof LISTS)[number] | (typeof PLAIN)[number]>;

export function snapshot(s: CampaignState): Snapshot {
  const out: Record<string, unknown> = {};
  for (const k of [...LISTS, ...PLAIN]) if (s[k] !== undefined) out[k] = s[k];
  out.factions = s.factions.map(({ ai: _ai, ...f }) => f);   // botin muisti ei kuulu kaverille
  return out as unknown as Snapshot;
}

/** Luvut lyhyiksi: paikat 0,1 m ja muut tuhannesosan tarkkuudella. Kentän koordinaatteja ei pyöristetä: tuhannesosa-aste on yli 100 m. */
export const short = (key: string, v: unknown) => (typeof v !== 'number' || Number.isInteger(v) || key === 'lat' || key === 'lon' ? v : key === 'x' || key === 'y' ? Math.round(v * 10) / 10 : Math.round(v * 1000) / 1000);

/** Onko viestissä kelvollinen tila (kaksi ihmistä ja tarvittavat listat)? */
export function readSnapshot(v: unknown): Snapshot | null {
  const s = v as Snapshot | null;
  if (!s || !Array.isArray(s.factions) || s.factions.length <= GUEST_FID || s.factions.length > 8 || !s.factions.every((f, i) => f?.id === i && f.commander)) return null;
  if (![s.buildings, s.units, s.sites, s.zones].every(Array.isArray) || !num(s.time, 0, 1e9) || !s.duel || typeof s.duel.run !== 'string') return null;
  const side = (o: { side: number }) => Number.isInteger(o.side) && o.side < s.factions.length;
  if (!s.buildings.every((b) => Object.hasOwn(BUILDINGS, b.type) && side(b) && b.side >= 0) || !s.units.every((u) => Object.hasOwn(UNITS, u.type) && side(u) && u.side >= -1)) return null;
  return s;
}

/** Uusi tila vanhan päälle. Samat rakennukset ja valtakunnat säilyvät samoina olioina, joten avoin paneeli seuraa niitä. */
export function adopt(s: CampaignState, from: Snapshot): void {
  const to = s as unknown as Record<string, unknown>, src = from as unknown as Record<string, unknown>;
  for (const k of PLAIN) if (src[k] === undefined) delete to[k]; else to[k] = src[k];
  for (const k of LISTS) {
    const list = src[k] as { id: number }[] | undefined;
    if (!list) { delete to[k]; continue; }
    const old = new Map((to[k] as { id: number }[] | undefined)?.map((o) => [o.id, o]));
    to[k] = list.map((o) => {
      const was = old.get(o.id) as Record<string, unknown> | undefined;
      if (!was) return o;
      for (const key of Object.keys(was)) if (!(key in o)) delete was[key];
      return Object.assign(was, o);
    });
  }
}

// ---------- Kaverin käskyt ----------

export type Action =
  | { a: 'join'; race: string; x: number; y: number }
  | { a: 'build'; type: BuildingType; x: number; y: number }
  | { a: 'cast'; id: SpellId; x?: number; y?: number }
  | { a: 'order'; order: Order; who: Group | 'all' }
  | { a: 'form'; who: Group | 'all'; id: FormationId }
  | { a: 'make'; b: number; type: UnitType }
  | { a: 'up'; b: number }
  | { a: 'troops'; id: UpgradeId }
  | { a: 'castle' | 'range' | 'scout' | 'trade' };

const point = (g: Game, v: { x?: unknown; y?: unknown }): Vec2 | null => (typeof v.x === 'number' && typeof v.y === 'number' && g.grid.inside({ x: v.x, y: v.y }) ? { x: v.x, y: v.y } : null);
const isGroup = (v: unknown): v is Group | 'all' => v === 'all' || GROUP_IDS.includes(v as Group);

function readOrder(g: Game, v: unknown): Order | null {
  const o = v as { type?: unknown; fid?: unknown; x?: unknown; y?: unknown } | null;
  if (o?.type === 'guard' || o?.type === 'home') return { type: o.type };
  if (o?.type === 'move') { const p = point(g, o); return p && { type: 'move', ...p }; }
  if (o?.type !== 'attack') return null;
  if (o.fid === undefined) return { type: 'attack' };
  return g.s.factions.some((f) => f.id === o.fid) ? { type: 'attack', fid: o.fid as number } : null;
}

const BAD = '❓';

/** Toteuttaa käskyn valtakunnalle. Käsky tulee verkosta, joten kaikki arvot tarkistetaan. Palauttaa syyn, jos se ei onnistu. */
export function runAction(g: Game, fid: number, v: unknown): string | null {
  const a = v as Record<string, unknown> | null;
  if (!a || typeof a !== 'object') return BAD;
  const mine = (): Building | undefined => g.s.buildings.find((b) => b.id === a.b && b.side === fid);
  const own = (table: object, k: unknown): k is string => typeof k === 'string' && Object.hasOwn(table, k);
  switch (a.a) {
    case 'build': { const p = point(g, a); return p && own(BUILDINGS, a.type) ? g.build(fid, a.type as BuildingType, p) : BAD; }
    case 'cast': return own(SPELLS, a.id) ? g.cast(fid, a.id as SpellId, point(g, a) ?? undefined) : BAD;
    case 'order': { const o = readOrder(g, a.order); if (!o || !isGroup(a.who)) return BAD; g.command(fid, o, a.who); return null; }
    case 'form': return own(FORMATIONS, a.id) && isGroup(a.who) ? g.setFormation(fid, a.who, a.id as FormationId) : BAD;
    case 'make': { const b = mine(); return b && own(UNITS, a.type) ? g.setMake(fid, b, a.type as UnitType) : BAD; }
    case 'up': { const b = mine(); return b ? g.upgradeBuilding(fid, b) : BAD; }
    case 'troops': return own(UPGRADES, a.id) ? g.upgradeTroops(fid, a.id as UpgradeId) : BAD;
    case 'castle': return g.castleUp(fid);
    case 'range': return g.upgradeRange(fid);
    case 'scout': return g.upgradeScout(fid);
    case 'trade': return g.trade(fid);
    default: return BAD;
  }
}

type Lag = ReturnType<Game['lagging']>;

/**
 * Kaverin kopio pelistä. Tila tulee isännältä, ja omat käskyt lähtevät sinne. Napin vaikutus näkyy silti heti: käsky
 * tehdään kopioon ennakkoon ja uudelleen jokaisen tilan päälle, kunnes isäntä on kuitannut sen.
 */
export class RemoteGame extends Game {
  private pending: { n: number; a: Action }[] = [];
  private local = false;
  private lag: Lag = null;

  constructor(world: World, first: Snapshot, private readonly send: (a: Action) => number) {
    super({
      v: 3, terrain: TERRAIN_VERSION, center: { lat: world.lat, lon: world.lon }, size: world.size, cells: world.cells, relief: world.relief, ground: world.ground, mode: 'solo',
      ...first,
    } as CampaignState);
  }

  /** Isännän uusi tila. ack = viimeisin käsky, jonka vaikutus on jo mukana. */
  receive(from: Snapshot, ack: number, lag: Lag): void {
    adopt(this.s, from);
    this.lag = lag;
    this.pending = this.pending.filter((p) => p.n > ack);
    for (const p of this.pending) this.predict(() => runAction(this, GUEST_FID, p.a));
  }

  /** Tekee muutoksen vain kopioon: ilmoitukset ja efektit tulevat isännältä. */
  private predict<R>(fn: () => R): R {
    const fx = this.fx.length, ev = this.events.length;
    this.local = true;
    try { return fn(); } finally {
      this.local = false;
      this.fx.length = Math.min(fx, this.fx.length);
      this.events.length = Math.min(ev, this.events.length);
    }
  }

  private ask(a: Action): string | null {
    const why = this.predict(() => runAction(this, GUEST_FID, a));
    if (!why) this.pending.push({ n: this.send(a), a });
    return why;
  }

  /** Isäntä laskee pelin. */
  override tick(): void {}
  override lagging(fid: number): Lag { return fid === GUEST_FID ? this.lag : null; }

  /** Linnan perustus: vasta isäntä sijoittaa sen ja aloittaa pelin. */
  join(race: string, p: Vec2): number { return this.send({ a: 'join', race, x: p.x, y: p.y }); }

  override build(fid: number, type: BuildingType, p: Vec2): string | null { return this.local ? super.build(fid, type, p) : this.ask({ a: 'build', type, x: p.x, y: p.y }); }
  /** Taian osumat arpoo isäntä, joten vaikutus näkyy vasta sieltä. */
  override cast(fid: number, id: SpellId, p?: Vec2): string | null {
    if (this.local) return null;
    if (SPELLS[id].range && !p) return '🎯❓';
    const why = this.whyNotCast(fid, id, p);
    if (!why) this.send(p ? { a: 'cast', id, x: p.x, y: p.y } : { a: 'cast', id });
    return why;
  }
  override command(fid: number, order: Order, who: Group | 'all' = 'all'): Dispatch | null {
    if (this.local) return super.command(fid, order, who);
    const sent = this.predict(() => super.command(fid, order, who)), a: Action = { a: 'order', order, who };
    this.pending.push({ n: this.send(a), a });
    return sent;
  }
  override setFormation(fid: number, who: Group | 'all', id: FormationId): string | null { return this.local ? super.setFormation(fid, who, id) : this.ask({ a: 'form', who, id }); }
  override setMake(fid: number, b: Building, type: UnitType): string | null { return this.local ? super.setMake(fid, b, type) : this.ask({ a: 'make', b: b.id, type }); }
  override upgradeBuilding(fid: number, b: Building): string | null { return this.local ? super.upgradeBuilding(fid, b) : this.ask({ a: 'up', b: b.id }); }
  override upgradeTroops(fid: number, id: UpgradeId): string | null { return this.local ? super.upgradeTroops(fid, id) : this.ask({ a: 'troops', id }); }
  override castleUp(fid: number): string | null { return this.local ? super.castleUp(fid) : this.ask({ a: 'castle' }); }
  override upgradeRange(fid: number): string | null { return this.local ? super.upgradeRange(fid) : this.ask({ a: 'range' }); }
  override upgradeScout(fid: number): string | null { return this.local ? super.upgradeScout(fid) : this.ask({ a: 'scout' }); }
  override trade(fid: number): string | null { return this.local ? super.trade(fid) : this.ask({ a: 'trade' }); }
}
