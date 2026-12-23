// Pelimoottori N valtakunnalle. Ei tiedä kartasta, selaimesta eikä GPS:stä: syötteenä komentajien sijainnit ja käskyt.
// Tila (state) on pelkkää JSONia, joten sen voi tallentaa ja jakaa moninpelissä.
// Ihminen ja botti käyttävät samoja toimintoja (build, cast, command, …), joten botti voi hoitaa kenen tahansa valtakuntaa.
import type { GeoCoordinate, Vec2 } from '../core/geo';
import { ROUND, strike, swarmBonus, type Situation, type Stats } from './combat';
import {
  AURA, BUILDINGS, CASTLE_LEVELS, COMMANDER, EXTRA_COLORS, FORMATION_RULES, FORMATIONS, GROUP_IDS, MONSTER_COLOR, RACES, RESOURCE_IDS, RESOURCES,
  RULES, SPELLS, SUMMONS, UNITS, UPGRADES, XP_LEVELS, costText, unitLevel,
  type BuildingType, type Cost, type Group, type HorseMode, type RaceId, type SpellId, type UnitType, type UpgradeId,
} from './content';
import { orderOf, relayTick, sendOrder, type Dispatch } from './relay';
import { RELIEF_INFO } from './relief';
import { held, placesTick, type Place, type Visit } from './places';
import { SCENARIOS, siteFit, type ScenarioId, type Site } from './scenario';
import { inSight, lookAround, type Sight } from './sight';
import { CELL, Grid, TERRAIN, T } from './terrain';
import { award, obeliskSpot, usesObelisk, victoryTick, type GoalId, type GoalLength } from './victory';
import { hunts, wavesTick, WAVE_COLOR, type WaveAlert, type Waves } from './waves';
import type { FigureKind, FormationId, Fx, SquadSprite, Weapon } from './visualTypes';

export * from './content';

/** Kasvaa, kun maaston luku paranee: vanhempien tallennusten maasto luetaan uudelleen. 3 = korkeuserot mukaan. */
export const TERRAIN_VERSION = 6;
/** Tallennusmuoto. 3 = useita valtakuntia. */
export const STATE_VERSION = 3;

/** guard = seuraa komentajaa, home = puolustaa linnaa, attack = vihollisen rakennuksiin (fid = valittu valtakunta), move = paikka */
export type Order = { type: 'guard' | 'home' } | { type: 'attack'; fid?: number } | ({ type: 'move' } & Vec2);
export interface Commander extends Vec2 { side: number; hp: number; down: boolean; cd?: number; hd?: number; /** Taika tai isku paljasti metsästä tähän aikaan asti. */ shown?: number }
export interface Faction {
  id: number; name: string; race: RaceId; color: string; icon: string;
  /** Botti ohjaa (style = bottityyli). */
  bot: boolean; style?: string;
  alive: boolean;
  /** Sijoitus pelin lopussa (1 = voittaja). */
  place?: number;
  gold: number; hammers: number; food: number; mana: number;
  commander: Commander;
  xp: number; walked: number; trail: Vec2 | null;
  /** Into 🔥 0–1: kävely nostaa, paikallaan olo laskee. */
  into: number;
  rangeLevel: number; castleLevel: number;
  /** Tähystyksen taso 0–3 (puuttuu = 0). */
  scoutLevel?: number;
  /** Komentajalla on hevonen (pelaajan pyörä). */
  horse?: boolean;
  upgrades: Partial<Record<UpgradeId, boolean>>;
  spellCd: Partial<Record<SpellId, number>>;
  orders: Record<Group, Order>;
  formation: Record<Group, FormationId>;
  kills: number; lost: number;
  /** Voittotavan eteneminen: sekunteja obeliskilla tai valtapisteitä (victory.ts). */
  goal?: number;
  /** Komentajan käynti paikassa (places.ts), ja milloin kukin palvelu on taas saatavilla. */
  visit?: Visit; served?: Partial<Record<string, number>>;
  /** Botin muisti (JSON). */
  ai?: Record<string, unknown>;
}
export interface Building extends Vec2 { id: number; type: BuildingType; side: number; hp: number; left: number; train: number; cd?: number; lvl: number; make?: UnitType; /** Viimeisin osuja. */ by?: number }
/**
 * Joukko: yksi laskettava kappale, piirretään figs hahmona. side -1 = hirviö.
 * guard = vartioitavan kohteen id, ft = viimeisin taistelu, run = matka viime taistelusta (rynnäkkö),
 * by = viimeisin osuja, stone/haste/fire = taikojen päättymisajat.
 */
export interface Unit extends Vec2 {
  id: number; type: UnitType; side: number; hp: number; home: number; hd: number;
  cd?: number; guard?: number; expires?: number; ft?: number; run?: number; by?: number;
  stone?: number; haste?: number; fire?: number;
  /** Uusi käsky ei ole vielä perillä: joukko noudattaa tätä vanhaa käskyä (📯 viestinviejät). */
  lag?: Order;
  /** Loputtomat aallot: monennestako aallosta, kokeneisuus, pomo ja täysi kunto (puuttuu = maxHp). */
  wave?: number; tier?: number; boss?: boolean; max?: number;
}
/** Viestinviejä 🐎: vie käskyn joukoille, jotka eivät kuule komentajaa. fly = maitse ei pääse perille. */
export interface Courier extends Vec2 { id: number; side: number; hd: number; order: Order; units: number[]; fly?: boolean }
/** storm = myrskymuuri, eye = paljastus (hetken), orb = näkyorbi (pysyvä). */
export interface Zone extends Vec2 { side: number; r: number; until: number; kind: 'storm' | 'eye' | 'orb' }
export interface FactionSetup { race: RaceId; bot: boolean; style?: string; name?: string }
export interface CampaignState {
  v: 3; terrain?: number; center: GeoCoordinate; size: number; cells: string; relief?: string;
  /** Tasoitettu maanpinnan korkeus (encodeGround), mäkien vaikutus liikkeeseen. */
  ground?: string;
  time: number; phase: 'setup' | 'play' | 'over';
  /** solo = ihminen (valtakunta 0) bottien kanssa, bots = pelkät botit katsottavana. */
  mode: 'solo' | 'bots';
  winner?: number; reason?: string;
  factions: Faction[]; buildings: Building[]; units: Unit[]; sites: Site[]; zones: Zone[];
  nextId: number; scenario: ScenarioId;
  /** Voittotapa ja sen pituus (puuttuu = valloitus). */
  goal?: GoalId; goalLength?: GoalLength;
  /** Fantasiarakennukset oikeiden talojen päällä (puuttuu, kunnes talot on luettu). */
  places?: Place[];
  /** Simulaatiossa: peli päättyy viimeistään tähän (s), voittaja pisteillä. */
  maxTime?: number;
  /** Näkyvyys 🌫️: viholliset näkyvät vain omien näkösäteellä. */
  fog?: boolean;
  /** Mistä komentaja saa hevosen (puuttuu = ei hevosta). */
  horse?: HorseMode;
  /** Käskyt kulkevat komentajalta 📯: kaukaisille joukoille lähtee viestinviejä. */
  relay?: boolean;
  couriers?: Courier[];
  /** Loputtomat aallot 🌊 (puuttuu = tavallinen peli). */
  waves?: Waves;
  /** Milloin peli tallennettiin (ms): komentaja on ehtinyt sen jälkeen kävellä pelaajan perässä. */
  savedAt?: number;
  /** Kaveripeli (duel.ts): pelin tunniste, valtakunnan 1 pelaaja, hänen viimeisin toteutettu käskynsä ja bottien paikkatapa. */
  duel?: { run: string; guest?: string; act: number; bots: BotStartMode };
}

/** Pelaaja, jota komentaja seuraa (ei tallenneta). credit = poissaolon aikana kertynyt matka (m), voimassa hetken. */
interface Lead { p: Vec2 | null; lag: boolean; route: Vec2[]; end: Vec2 | null; credit: number; until: number }

/** Näköpiste: paikka ja säde (m). */
/** sight = maaston mukaan laskettu näköala (komentaja); ilman sitä näkyy koko ympyrä. */
export interface Eye extends Vec2 { r: number; sight?: Sight }
/** Komentajan näköraja kartalla: now = nyt, next = seuraavalla tähystyksen tasolla. */
export interface SightRing { sight: Sight; kind: 'now' | 'next' }
export interface GameEvent { text: string; fid: number }
/** Bottien aloituspaikat: kaukana toisistaan, satunnaiset, samasta paikasta (ihmisen linnan ympärillä) tai itse valitut. */
export type BotStartMode = 'far' | 'random' | 'together' | 'manual';
export interface BotStarts { mode: BotStartMode; spots?: Vec2[] }
type Target = Unit | Building | Commander;
type Attacker = Vec2 & { side: number };

const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
/** Ratsut ja katapultit kulkevat metsässä ja suolla vielä jalkaväkeä hitaammin (kerroin maaston päälle). */
const ROUGH_HORSE: Partial<Record<number, number>> = { [T.FOREST]: 0.45, [T.WETLAND]: 0.6 };
const ROUGH_SIEGE: Partial<Record<number, number>> = { [T.FOREST]: 0.5, [T.WETLAND]: 0.5, [T.DITCH]: 0.6 };
export function roughOf(type: UnitType): Partial<Record<number, number>> | null {
  const d = UNITS[type];
  if (d.fly) return null;
  return d.stats.horse ? ROUGH_HORSE : d.group === 'siege' ? ROUGH_SIEGE : null;
}

/** Paikka marssijonossa: kaksi rinnakkain, rivit marssipisteen takana sen kulkemaa reittiä (uusin ensin) pitkin. */
function columnSlot(trail: Vec2[], head: Vec2, k: number): Vec2 {
  let left = Math.floor(k / 2) * FORMATION_RULES.row, a = head, dx = 1, dy = 0;
  for (const b of trail) {
    const d = dist(a, b);
    if (d < 0.01) continue;
    dx = (a.x - b.x) / d; dy = (a.y - b.y) / d;
    if (left <= d) { a = { x: a.x - dx * left, y: a.y - dy * left }; left = 0; break; }
    left -= d;
    a = b;
  }
  const side = k % 2 ? 3 : -3;
  return { x: a.x - dx * left - dy * side, y: a.y - dy * left + dx * side };
}

export const isBuilding = (t: Target): t is Building => 'lvl' in t;
export const isUnit = (t: Target): t is Unit => 'home' in t;
export const isCommander = (t: Target): t is Commander => 'down' in t;
/** Nappulan täydet osumapisteet: hahmon hp × hahmojen määrä. */
export const maxHp = (type: UnitType) => (UNITS[type].stats.hp ?? 1) * UNITS[type].figs;
/** Elossa olevat hahmot. */
export const figuresAlive = (u: Unit) => Math.ceil(Math.max(0, u.hp) / (u.max ? u.max / UNITS[u.type].figs : UNITS[u.type].stats.hp ?? 1) - 1e-6);
const guardOrder = (): Order => ({ type: 'guard' });
const groupMap = <V>(f: () => V) => Object.fromEntries(GROUP_IDS.map((g) => [g, f()])) as Record<Group, V>;

function newFaction(id: number, setup: FactionSetup, taken: Set<string>): Faction {
  const race = RACES[setup.race];
  let color = race.color;
  if (taken.has(color)) color = EXTRA_COLORS.find((c) => !taken.has(c)) ?? color;
  taken.add(color);
  return {
    id, name: setup.name ?? race.leader, race: setup.race, color, icon: race.leaderIcon, bot: setup.bot, style: setup.style, alive: true,
    ...RULES.start, commander: { x: 0, y: 0, side: id, hp: COMMANDER.hp, down: false, hd: 0 },
    xp: 0, walked: 0, trail: null, into: RULES.into.start, rangeLevel: 0, castleLevel: 1, upgrades: {}, spellCd: {},
    orders: groupMap(guardOrder), formation: groupMap(() => 'loose' as FormationId), kills: 0, lost: 0,
  };
}

/** Korkeudet merkkijonoksi: "pienin;" + jokainen ruutu desimetreinä pienimmästä, 3 merkkiä base36. */
export function encodeGround(g: Float32Array | null | undefined): string | undefined {
  if (!g || !g.length) return undefined;
  let min = Infinity;
  for (const v of g) if (v < min) min = v;
  let out = '';
  for (const v of g) out += Math.max(0, Math.min(46655, Math.round((v - min) * 10))).toString(36).padStart(3, '0');
  return `${min.toFixed(1)};${out}`;
}
export function decodeGround(s: string | undefined, n: number): Float32Array | null {
  if (!s) return null;
  const k = s.indexOf(';'), min = Number(s.slice(0, k)), body = s.slice(k + 1);
  if (!isFinite(min) || body.length !== n * 3) return null;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = min + parseInt(body.slice(i * 3, i * 3 + 3), 36) / 10;
  return out;
}

/**
 * Uusi peli. solo: valtakunta 0 on ihminen, joka perustaa linnansa; botit asettuvat sen jälkeen.
 * bots: kaikki ovat botteja ja linnat sijoitetaan heti.
 */
export function newGame(center: GeoCoordinate, size: number, cells: Uint8Array, relief?: Uint8Array, scenario: ScenarioId = 'mixed', setups?: FactionSetup[], mode: 'solo' | 'bots' = 'solo', ground?: Float32Array | null): CampaignState {
  const list = setups ?? [{ race: 'human', bot: false }, { race: 'orc', bot: true, style: 'balanced' }];
  const taken = new Set<string>();
  return {
    v: 3, terrain: TERRAIN_VERSION, center, size, cells: cells.join(''), relief: relief?.join(''), ground: encodeGround(ground), time: 0, phase: 'setup', mode,
    factions: list.map((f, i) => newFaction(i, f, taken)), buildings: [], units: [], sites: [], zones: [], nextId: 1, scenario,
  };
}

/** Spatiaalinen ruudukko: lähimmät joukot haetaan vain läheisistä lokeroista. */
class Spatial {
  private readonly cell = 40;
  private readonly cols: number;
  private buckets: Unit[][] = [];
  constructor(private readonly size: number) { this.cols = Math.ceil(size / this.cell) + 2; }
  private key(x: number, y: number) {
    const cx = Math.max(0, Math.min(this.cols - 1, Math.floor((x + this.size / 2) / this.cell) + 1));
    const cy = Math.max(0, Math.min(this.cols - 1, Math.floor((y + this.size / 2) / this.cell) + 1));
    return cy * this.cols + cx;
  }
  rebuild(units: Unit[]) {
    for (const b of this.buckets) if (b) b.length = 0;
    for (const u of units) if (u.hp > 0) (this.buckets[this.key(u.x, u.y)] ??= []).push(u);
  }
  each(p: Vec2, r: number, fn: (u: Unit) => void) {
    const c = this.cell, x0 = this.key(p.x - r, p.y - r), x1 = this.key(p.x + r, p.y + r);
    const cx0 = x0 % this.cols, cy0 = Math.floor(x0 / this.cols), cx1 = x1 % this.cols, cy1 = Math.floor(x1 / this.cols);
    void c;
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
      const b = this.buckets[cy * this.cols + cx];
      if (b) for (const u of b) fn(u);
    }
  }
}

export class Game {
  readonly grid: Grid;
  /** Viestit käyttöliittymälle (fid = kenelle, -1 = kaikille). */
  events: GameEvent[] = [];
  /** Efektit ja äänet käyttöliittymälle. */
  fx: Fx[] = [];
  /** Aaltojen ilmoitukset käyttöliittymälle (waves.ts). */
  alerts: WaveAlert[] = [];
  private fields = new Map<number, Float32Array>();
  private regions: Int32Array | null = null;
  private yields = new Map<number, { key: string; food: number; hammers: number }>();
  private siteClock = 0;
  private leads = new Map<number, Lead>();
  /** Enimmäisvauhdin kerroin (tietokonetilassa komentaja kulkee nopeammin). */
  paceScale = 1;
  /** Kaveripelissä kaverin oma kerroin: toinen voi pelata puhelimella ja toinen tietokoneella. */
  readonly paceOf = new Map<number, number>();
  private pace(fid: number) { return this.paceOf.get(fid) ?? this.paceScale; }
  private readonly spatial: Spatial;
  /** Muodostelmien laskenta (ei tallenneta): joukon paikka rivissä, marssipisteet ja suunnat. */
  private slots = new Map<number, Vec2>();
  private march = new Map<string, Vec2>();
  /** Marssipisteiden jäljet (uusin ensin), joita marssijono seuraa tiellä. */
  private trails = new Map<string, Vec2[]>();
  private facing = new Map<string, number>();
  private legion = new Map<number, number>();
  private covered = new Set<number>();
  /** Kuinka kauan (s) tiivis muodostelma on odottanut rivejään. */
  private stalls = new Map<string, number>();
  private hold = new Set<number>();

  constructor(readonly s: CampaignState, private readonly random: () => number = Math.random) {
    this.grid = new Grid(s.size, Uint8Array.from(s.cells, Number), s.relief ? Uint8Array.from(s.relief, Number) : undefined, decodeGround(s.ground, s.cells.length));
    this.spatial = new Spatial(this.grid.size);
    s.zones ??= [];
    // Vanha tallennus: rakennus voi tuottaa joukkoa, joka nykyisin aukeaa vasta ylemmällä tasolla.
    for (const b of s.buildings) { const can = this.makes(b); if (b.make && !can.includes(b.make)) b.make = can[can.length - 1]; }
  }

  // ---------- Kyselyt ----------

  /** Moottorin satunnaisluku 0–1 (testeissä toistettava). */
  get dice() { return this.random; }
  alert(a: WaveAlert): void {
    this.alerts.push(a);
    if (this.alerts.length > 20) this.alerts.shift();
  }

  get over() { return this.s.phase === 'over'; }
  f(fid: number): Faction { return this.s.factions[fid]; }
  get human(): Faction | undefined { return this.s.factions.find((f) => !f.bot); }
  /** Ihmispelaajan näkökulmasta: voitto, häviö tai kesken. */
  get outcome(): 'won' | 'lost' | null {
    if (!this.over) return null;
    const h = this.human;
    return h && this.s.winner === h.id ? 'won' : 'lost';
  }
  alive(): Faction[] { return this.s.factions.filter((f) => f.alive); }
  castleOf(fid: number) { return this.s.buildings.find((b) => b.side === fid && b.type === 'castle'); }
  army(fid: number, group?: Group) { return this.s.units.filter((u) => u.side === fid && (!group || UNITS[u.type].group === group)); }
  /** Joukkokattoon laskettavat joukot (kutsutut olennot eivät vie paikkaa). */
  troops(fid: number) { let n = 0; for (const u of this.s.units) if (u.side === fid && u.expires === undefined) n++; return n; }
  producedBy(b: Building) { let n = 0; for (const u of this.s.units) if (u.home === b.id) n++; return n; }
  buildRange(fid: number) { return RULES.buildRange[this.f(fid).rangeLevel]; }
  level(fid: number) { let l = 0; const xp = this.f(fid).xp; while (l < XP_LEVELS.length && xp >= XP_LEVELS[l]) l++; return l; }
  nextLevelXp(fid: number): number | null { return XP_LEVELS[this.level(fid)] ?? null; }
  /** Spell power kuten Kingdomsissa: taso + 1. */
  spellPower(fid: number) { return this.level(fid) + 1; }
  commanderMaxHp(fid: number) { return COMMANDER.hp + 2 * (this.level(fid) - 1); }
  maxHpOf(b: Building): number { return BUILDINGS[b.type].hp * (b.type === 'castle' ? CASTLE_LEVELS[this.f(b.side).castleLevel - 1].hp : 1); }
  has(fid: number, type: BuildingType, lvl = 1) { return this.s.buildings.some((b) => b.side === fid && b.type === type && b.left <= 0 && b.lvl >= lvl); }
  /** Sotakoulun taso: 0 = ei muodostelmia. */
  school(fid: number) { const b = this.s.buildings.find((x) => x.side === fid && x.type === 'warschool' && x.left <= 0); return b ? b.lvl : 0; }
  /** Joukot, joita rakennus voi tuottaa sen tasolla. */
  makes(b: Building): UnitType[] { return (BUILDINGS[b.type].units ?? []).slice(0, b.lvl).flat(); }
  /** Joukon nimi ja kuvake rodun mukaan. */
  look(type: UnitType, side: number): { icon: string; name: string; kind: FigureKind } {
    const d = UNITS[type], r = side >= 0 ? RACES[this.f(side).race].look[type] : undefined;
    return { icon: r?.icon ?? d.icon, name: r?.name ?? d.name, kind: r?.kind ?? d.kind };
  }

  canAfford(fid: number, c: Cost): boolean { const f = this.f(fid); return RESOURCE_IDS.every((k) => f[k] >= (c[k] ?? 0)); }
  missing(fid: number, c: Cost): string | null {
    const f = this.f(fid), k = RESOURCE_IDS.find((r) => f[r] < (c[r] ?? 0));
    return k ? `${RESOURCES[k].icon}❌ ${costText(c)}` : null;
  }
  private pay(fid: number, c: Cost): void { const f = this.f(fid); for (const k of RESOURCE_IDS) f[k] -= c[k] ?? 0; }
  private say(fid: number, text: string) { this.events.push({ text, fid }); }

  /** Kullan tulo sekunnissa: rakennukset ja vallatut kohteet. */
  income(fid: number): number {
    const f = this.f(fid);
    let sum = 0;
    for (const b of this.s.buildings) {
      if (b.side !== fid || b.left > 0) continue;
      sum += BUILDINGS[b.type].income ?? 0;
      if (b.type === 'castle') sum += CASTLE_LEVELS[f.castleLevel - 1].income;
      if (b.type === 'mine') {
        sum += this.grid.level(b);
        if (this.s.sites.some((x) => x.kind === 'gold' && x.owner === fid && dist(x, b) < RULES.captureRange)) sum += RULES.siteIncome.mineOnVein;
      }
    }
    for (const x of this.s.sites) if (x.owner === fid && x.kind === 'gold') sum += RULES.siteIncome.gold;
    sum += Math.min(RULES.places.max, held(this, fid, 'market')) * RULES.places.gold;
    return sum * RACES[f.race].gold;
  }

  /** Ruuan, hakkujen ja manan tuotto sekunnissa: oman keruualueen ruudut (jokainen ruutu kerran, paras kerroin). */
  gathering(fid: number): { food: number; hammers: number; mana: number } {
    const s = this.s, f = this.f(fid), done = s.buildings.filter((b) => b.side === fid && b.left <= 0 && BUILDINGS[b.type].gather);
    const key = done.map((b) => b.id).join(',') + `/${f.castleLevel}`;
    let y = this.yields.get(fid);
    if (!y || y.key !== key) {
      const g = this.grid, food = new Float32Array(g.cells.length), hammers = new Float32Array(g.cells.length);
      for (const b of done) {
        const { kind, mult } = BUILDINGS[b.type].gather!;
        const radius = BUILDINGS[b.type].gather!.radius + (b.type === 'castle' ? CASTLE_LEVELS[f.castleLevel - 1].radius : 0), r = Math.ceil(radius / CELL);
        const c = g.index(b), cx = c % g.n, cy = Math.floor(c / g.n);
        for (let yy = Math.max(0, cy - r); yy <= Math.min(g.n - 1, cy + r); yy++) for (let x = Math.max(0, cx - r); x <= Math.min(g.n - 1, cx + r); x++) {
          const i = yy * g.n + x;
          if (dist(g.center(i), b) > radius) continue;
          if (kind !== 'hammers') food[i] = Math.max(food[i], mult);
          if (kind !== 'food') hammers[i] = Math.max(hammers[i], mult);
        }
      }
      let fo = 0, h = 0;
      for (let i = 0; i < g.cells.length; i++) {
        const t = TERRAIN[g.cells[i]];
        fo += food[i] * t.food;
        h += hammers[i] * (t.hammers + RELIEF_INFO[g.relief[i]].hammers);
      }
      y = { key, food: fo / 60, hammers: h / 60 };
      this.yields.set(fid, y);
    }
    const castle = this.castleOf(fid), base = castle && castle.left <= 0 ? RULES.base : { food: 0, hammers: 0, mana: 0 };
    const mana = s.sites.filter((x) => x.kind === 'mana' && x.owner === fid).length * RULES.siteIncome.mana + Math.min(RULES.places.max, held(this, fid, 'temple')) * RULES.places.mana;
    // Kaivos louhii kullan lisäksi kiveä: tasainen hakkutulo, jotta aukealla kartalla voi rakentaa.
    const mines = s.buildings.filter((b) => b.side === fid && b.type === 'mine' && b.left <= 0).length;
    const circle = RULES.circleMana[(s.buildings.find((b) => b.side === fid && b.type === 'circle' && b.left <= 0)?.lvl ?? 0) - 1] ?? 0;
    return { food: y.food + base.food, hammers: (y.hammers + base.hammers + mines * RULES.mineHammers) * RACES[this.f(fid).race].hammers, mana: mana + base.mana + circle };
  }

  /** Mitä ruutu tuottaa minuutissa keruualueella. */
  cellYield(p: Vec2): { food: number; hammers: number } {
    const t = this.grid.info(p);
    return { food: t.food, hammers: t.hammers + RELIEF_INFO[this.grid.level(p)].hammers };
  }

  // ---------- Komentaja ----------

  /**
   * Komentajan uusi sijainti (GPS tai botin kävely). Kävely kerryttää kokemusta ja manaa: matka lasketaan vasta,
   * kun komentaja on siirtynyt trailStep metriä edellisestä kohdasta, joten paikallaan GPS:n värinä ei kerrytä mitään.
   * share = osuus matkasta, joka palkitaan (hevosella kertyy ajassa saman verran kuin kävellen).
   */
  moveCommander(fid: number, p: Vec2, share = 1): void {
    const f = this.f(fid), h = this.grid.size / 2, c = f.commander;
    const nx = Math.max(-h, Math.min(h, p.x)), ny = Math.max(-h, Math.min(h, p.y));
    if (Math.hypot(nx - c.x, ny - c.y) > 0.3) c.hd = Math.atan2(ny - c.y, nx - c.x);
    c.x = nx;
    c.y = ny;
    if (this.s.phase !== 'play' || c.down || !f.alive) { f.trail = { x: c.x, y: c.y }; return; }
    const from = f.trail ?? { x: c.x, y: c.y }, d = dist(from, c);
    if (d < RULES.trailStep) { f.trail = from; return; }
    f.trail = { x: c.x, y: c.y };
    if (d > RULES.trailJump) return;
    f.walked += d;
    f.mana += d * share / RULES.manaPerMeters;
    f.into = Math.min(1, f.into + d * share / RULES.into.walk);
    this.gainXp(fid, d * share / 10);
  }

  /** Komentajan enimmäisvauhti (m/s): jalan tai hevosella. */
  commanderPace(fid: number): number { return (this.f(fid).horse ? RULES.pace.horse : RULES.pace.max) * this.pace(fid); }

  /** Komentaja nousee hevosen selkään. */
  private giveHorse(f: Faction): void {
    if (f.horse) return;
    f.horse = true;
    this.say(f.id, `👑🐎 Hevonen! Vauhti jopa ${Math.round(RULES.pace.horse * 3.6)} km/h`);
    this.fx.push({ kind: 'capture', x: f.commander.x, y: f.commander.y, side: f.id, color: f.color });
  }

  private lead(fid: number): Lead {
    let l = this.leads.get(fid);
    if (!l) this.leads.set(fid, l = { p: null, lag: false, route: [], end: null, credit: 0, until: 0 });
    return l;
  }

  /** Pelaajan oikea sijainti. Komentaja seuraa sitä tick-askelissa enintään omaa vauhtiaan. */
  followPlayer(fid: number, p: Vec2): void {
    const l = this.lead(fid), h = this.grid.size / 2;
    if (!l.p) l.until = this.s.time + 30;
    l.p = { x: Math.max(-h, Math.min(h, p.x)), y: Math.max(-h, Math.min(h, p.y)) };
  }

  /** Peli oli poissa näkyvistä (puhelin taskussa): komentaja käveli sillä aikaa. Matka käytetään, kun uusi sijainti tulee. */
  catchUp(fid: number, seconds: number): void {
    if (!(seconds > 0)) return;
    const l = this.lead(fid);
    l.credit += seconds * this.commanderPace(fid);
    l.until = this.s.time + 30;
  }

  /** Jälkeen jäänyt komentaja: pelaajan paikka, reitti sinne ja matka metreinä. null = komentaja on pelaajan mukana. */
  lagging(fid: number): { to: Vec2; route: Vec2[]; left: number } | null {
    const l = this.leads.get(fid);
    if (!l?.lag || !l.p) return null;
    const route = [...l.route, l.p];
    let left = 0, at: Vec2 = this.f(fid).commander;
    for (const q of route) { left += dist(at, q); at = q; }
    return { to: l.p, route, left };
  }

  /** Lyhin reitti komentajalta pelaajan luo kulmapisteinä. Tyhjä = suoraan (perille ei pääse maitse, tai este puuttuu). */
  private routeTo(from: Vec2, to: Vec2): Vec2[] {
    const g = this.grid;
    if (this.clearLine(from, to, 1) || !this.reachable(from, to)) return [];
    const cells = g.shortestPath(this.passableNear(g.index(from)), this.passableNear(g.index(to)));
    if (!cells) return [];
    // Oikaistaan ruudukon mutkat: lyhin murtoviiva reitin pisteiden kautta, jonka jokainen osa on esteetön.
    const pts = [from, ...cells.map((i) => g.center(i))], n = pts.length, best = new Array<number>(n).fill(Infinity), prev = new Array<number>(n).fill(0);
    best[0] = 0;
    for (let i = 1; i < n; i++) {
      best[i] = best[i - 1] + dist(pts[i - 1], pts[i]);
      prev[i] = i - 1;
      for (let j = Math.max(0, i - 80); j < i - 1; j++) {
        const d = best[j] + dist(pts[j], pts[i]);
        if (d < best[i] - 1e-6 && this.clearLine(pts[j], pts[i], 1)) { best[i] = d; prev[i] = j; }
      }
    }
    const out: Vec2[] = [];
    for (let i = n - 1; i > 0; i = prev[i]) out.push(pts[i]);
    return out.reverse();
  }

  private followTick(f: Faction, dt: number): void {
    const l = this.leads.get(f.id), c = f.commander, R = RULES.pace;
    if (!l?.p || c.down) return;
    if (l.credit && this.s.time > l.until) l.credit = 0;
    const own = this.commanderPace(f.id) * dt;
    let move = own + l.credit;
    const gap = dist(c, l.p);
    if (!l.lag && gap > R.lag && gap > move) {
      l.lag = true;
      l.end = null;
      this.say(f.id, '👑🐢 Komentaja jäi jälkeen');
    }
    // Reitti lasketaan uudelleen vasta, kun pelaaja on siirtynyt selvästi sen päätepisteestä.
    if (l.lag && (!l.end || dist(l.end, l.p) > 8)) { l.route = this.routeTo(c, l.p); l.end = l.p; }
    const at = { x: c.x, y: c.y }, credited = l.credit > 0;
    while (move > 0) {
      const aim = l.route[0] ?? l.p, d = dist(at, aim);
      if (d > move) {
        at.x += (aim.x - at.x) / d * move;
        at.y += (aim.y - at.y) / d * move;
        move = 0;
        break;
      }
      at.x = aim.x;
      at.y = aim.y;
      move -= d;
      if (!l.route.length) break;
      l.route.shift();
    }
    l.credit = Math.min(l.credit, move);
    const moved = dist(c, at), walk = RULES.pace.max * this.pace(f.id) * dt;
    this.moveCommander(f.id, at, f.horse && !credited && moved > walk ? walk / moved : 1);
    if (l.lag && dist(c, l.p) < R.caught) {
      l.lag = false;
      l.route = [];
      this.say(f.id, '👑✅ Komentaja sai sinut kiinni');
    }
  }

  /** Botin komentaja kävelee kohti paikkaa ihmisen vauhtia (reitti maaston mukaan). */
  walkCommander(fid: number, to: Vec2, dt: number): void {
    const c = this.f(fid).commander;
    if (c.down) return;
    const p = { x: c.x, y: c.y };
    this.stepTowards(p, to, COMMANDER.speed * dt);
    this.moveCommander(fid, p);
  }

  gainXp(fid: number, amount: number): void {
    const before = this.level(fid), f = this.f(fid);
    f.xp += amount;
    const now = this.level(fid);
    if (now > before) {
      f.commander.hp = Math.min(this.commanderMaxHp(fid), f.commander.hp + 4);
      const spells = (Object.keys(SPELLS) as SpellId[]).filter((id) => SPELLS[id].level === now).map((id) => SPELLS[id].icon);
      this.say(fid, `⭐${now} ${spells.join(' ')}`.trim());
      this.fx.push({ kind: 'level', x: f.commander.x, y: f.commander.y, side: fid, color: f.color });
    }
  }

  // ---------- Rakentaminen ----------

  /** Palauttaa syyn (lyhyt, symboleita), miksi ei voi rakentaa, tai null. */
  whyNotBuild(fid: number, type: BuildingType, p: Vec2): string | null {
    const s = this.s, d = BUILDINGS[type], f = this.f(fid), c = f.commander;
    if (this.over || !f.alive) return '🏁';
    if (c.down) return '💀';
    const castle = this.castleOf(fid);
    if (type === 'castle' && castle) return '🏰✅';
    if (type !== 'castle' && !castle) return '🏰❓';
    if (d.castle && f.castleLevel < d.castle) return `🔒🏰${d.castle}`;
    if (!this.grid.inside(p)) return '🗺️❌';
    const away = dist(c, p);
    if (type === 'village' && away > RULES.villageAt) return `🚶 ${Math.round(away)}/${RULES.villageAt} m`;
    // Kylän oma rakennusalue: sinne voi rakentaa, vaikka komentaja on kaukana (ei uusia kyliä).
    if (away > this.buildRange(fid) && (type === 'village' || !this.inVillageZone(fid, p))) return `📏 ${Math.round(away)}/${this.buildRange(fid)} m`;
    if (!this.grid.passable(this.grid.index(p))) return `⛔ ${this.grid.info(p).name}`;
    if (type === 'castle') for (const b of s.buildings) {
      if (b.type !== 'castle') continue;
      if (dist(b, p) < RULES.castleGap) return `🏰↔️🏰 ${Math.round(dist(b, p))}/${RULES.castleGap} m`;
      if (!this.reachable(b, p)) return '🏰🌊❌';
    }
    if (s.buildings.some((b) => dist(b, p) < RULES.spacing)) return '↔️❌';
    if (d.max && s.buildings.filter((b) => b.side === fid && b.type === type).length >= d.max) return `${d.icon} ${d.max}/${d.max}`;
    if (type === 'village') {
      if (away > RULES.villageAt) return `🚶 ${Math.round(away)}/${RULES.villageAt} m`;
      const near = s.buildings.find((b) => b.side === fid && (b.type === 'castle' || b.type === 'village') && dist(b, p) < RULES.villageGap);
      if (near) return `${BUILDINGS[near.type].icon}↔️ ${Math.round(dist(near, p))}/${RULES.villageGap} m`;
    } else if (type === 'hall' || type === 'capitol') {
      const v = this.villageNear(fid, p, RULES.villageZone.base);
      if (!v) return `🏘️📏 ${RULES.villageZone.base} m`;
      const civic = this.civicOf(v), any = this.civicOf(v, true);
      if (type === 'hall' && any.hall) return '🏛️✅';
      if (type === 'capitol' && !civic.hall) return '🔒🏛️';
    } else if (type !== 'castle' && !this.inTerritory(fid, p) && !this.inVillageZone(fid, p)) {
      return `🏘️📏 ${RULES.territory} m`;
    }
    return this.missing(fid, d.cost);
  }
  /** Lähin oma valmis kylä säteellä r. */
  villageNear(fid: number, p: Vec2, r: number): Building | null {
    let best: Building | null = null, bd = r;
    for (const b of this.s.buildings) if (b.side === fid && b.type === 'village' && b.left <= 0 && dist(b, p) <= bd) { best = b; bd = dist(b, p); }
    return best;
  }
  /** Kylän kaupungintalo ja pääkaupunki (rakennettu kylän viereen). */
  civicOf(v: Building, unfinished = false): { hall: boolean; capitol: boolean } {
    let hall = false, capitol = false;
    for (const b of this.s.buildings) {
      if (b.side !== v.side || (!unfinished && b.left > 0) || dist(b, v) > RULES.villageZone.base) continue;
      if (b.type === 'hall') hall = true;
      if (b.type === 'capitol') capitol = true;
    }
    return { hall, capitol };
  }
  /** Kylän oma rakennusalue (m). */
  villageZone(v: Building): number {
    const c = this.civicOf(v), Z = RULES.villageZone;
    return c.capitol ? Z.capitol : c.hall ? Z.hall : Z.base;
  }
  /** Rakennuksen oma rakennusalue (m): linna tason mukaan, valmis kylä kaupungintalon/pääkaupungin mukaan, muut 0. */
  zoneOf(b: Building): number {
    if (b.type === 'castle') return RULES.castleZone[Math.max(0, Math.min(RULES.castleZone.length - 1, this.f(b.side).castleLevel - 1))];
    return b.type === 'village' && b.left <= 0 ? this.villageZone(b) : 0;
  }
  /** Onko piste linnan tai kylän omalla rakennusalueella (sinne voi rakentaa ilman komentajaa). */
  inVillageZone(fid: number, p: Vec2): boolean {
    return this.s.buildings.some((b) => b.side === fid && (b.type === 'castle' || b.type === 'village') && dist(b, p) <= this.zoneOf(b));
  }
  inTerritory(fid: number, p: Vec2) { return this.s.buildings.some((b) => b.side === fid && (b.type === 'castle' || b.type === 'village') && dist(b, p) <= RULES.territory); }

  build(fid: number, type: BuildingType, p: Vec2): string | null {
    const why = this.whyNotBuild(fid, type, p);
    if (why) return why;
    this.pay(fid, BUILDINGS[type].cost);
    const b = this.addBuilding(type, fid, p);
    this.fx.push({ kind: 'build', x: p.x, y: p.y, side: fid, color: this.f(fid).color });
    if (type === 'castle') this.castleFounded(fid, b);
    if (type === 'village') this.gainXp(fid, RULES.xp.village);
    return null;
  }

  addBuilding(type: BuildingType, side: number, p: Vec2): Building {
    const d = BUILDINGS[type];
    const b: Building = { id: this.s.nextId++, type, side, x: p.x, y: p.y, hp: d.time ? d.hp * 0.2 : d.hp, left: d.time, train: 0, lvl: 1 };
    if (d.units) b.make = d.units[0][0];
    this.s.buildings.push(b);
    return b;
  }

  whyNotUpgradeBuilding(fid: number, b: Building): string | null {
    const d = BUILDINGS[b.type], f = this.f(fid);
    if (this.over || b.side !== fid) return '🏁';
    const next = d.ups?.[b.lvl - 1];
    if (!next) return '✅';
    if (b.left > 0) return '🚧';
    if (f.castleLevel < next.castle) return `🔒🏰${next.castle}`;
    return this.missing(fid, next.cost);
  }
  upgradeBuilding(fid: number, b: Building): string | null {
    const why = this.whyNotUpgradeBuilding(fid, b);
    if (why) return why;
    this.pay(fid, BUILDINGS[b.type].ups![b.lvl - 1].cost);
    b.lvl++;
    this.fx.push({ kind: 'build', x: b.x, y: b.y, side: fid, color: this.f(fid).color });
    this.say(fid, `${BUILDINGS[b.type].icon}⬆️${b.lvl}`);
    return null;
  }
  /** Mitä rakennus tuottaa. */
  setMake(fid: number, b: Building, type: UnitType): string | null {
    if (b.side !== fid || !this.makes(b).includes(type)) return '🔒';
    if (b.make !== type) { b.make = type; b.train = 0; }
    return null;
  }

  /** Bottien aloituspaikat soolopelissä (asetetaan ennen ihmisen linnaa; ei tallennu). */
  botStarts: BotStarts = { mode: 'far' };

  /** Linnan paikka ratkaisee, minne muut asettuvat: kauas, satunnaisesti, samaan paikkaan tai itse valittuihin. */
  private castleFounded(fid: number, castle: Building): void {
    const f = this.f(fid);
    Object.assign(f.commander, { down: false, hp: this.commanderMaxHp(fid) });
    if (this.s.phase !== 'setup') return;
    if (this.s.mode === 'solo' && !f.bot) {
      // Kaveripelissä odotetaan, kunnes jokaisella ihmisellä on linna.
      if (this.s.factions.some((o) => !o.bot && !this.castleOf(o.id))) return;
      const st: BotStarts = this.s.duel ? { mode: this.s.duel.bots } : this.botStarts;
      let k = 0;
      for (const o of this.s.factions) {
        if (o.id === fid || this.castleOf(o.id)) continue;
        const spot = st.mode === 'manual' ? st.spots?.[k++] : undefined;
        if (spot) this.castleAt(o.id, spot);
        else if (st.mode === 'random') this.randomCastle(o.id);
        else if (st.mode === 'together') this.nearCastle(o.id, castle);
        else this.autoCastle(o.id);
      }
      this.begin();
    }
  }

  /** Kaveri liittyy: valtakunta saa hänen valitsemansa rodun ja värin, jota muilla ei ole. */
  setRace(fid: number, race: RaceId): void {
    const taken = new Set(this.s.factions.filter((f) => f.id !== fid).map((f) => f.color)), old = this.f(fid);
    const { name, color, icon } = newFaction(fid, { race, bot: old.bot }, taken);
    Object.assign(old, { race, name, color, icon });
  }

  /** Linna annettuun paikkaan (lähin kuljettava ruutu). */
  castleAt(fid: number, p: Vec2): void {
    const g = this.grid, i = g.nearestPassable(g.index(p));
    this.placeCastle(fid, g.center(i < 0 ? g.index({ x: 0, y: 0 }) : i));
  }

  /** Satunnainen paikka: kuljettava, yhteydessä muihin ja vähintään 80 m muista linnoista. */
  randomCastle(fid: number): void {
    const g = this.grid, others = this.s.buildings.filter((b) => b.type === 'castle');
    for (let tries = 0; tries < 800; tries++) {
      const i = Math.floor(this.random() * g.cells.length);
      if (!g.passable(i)) continue;
      const p = g.center(i);
      if (Math.abs(p.x) > g.size / 2 - 30 || Math.abs(p.y) > g.size / 2 - 30) continue;
      if (others.some((o) => dist(o, p) < 80) || (others.length && !this.reachable(others[0], p))) continue;
      return this.placeCastle(fid, p);
    }
    this.autoCastle(fid);
  }

  /** Kaukaisin 60 arvotusta kuljettavasta paikasta, joka on yhteydessä pisteeseen from (portaalille, kun muu ei kelpaa). */
  randomSpot(from: Vec2, into: Vec2[]): void {
    const g = this.grid;
    let best = { x: from.x, y: from.y };
    for (let k = 0; k < 60; k++) {
      const p = g.center(Math.floor(this.random() * g.cells.length));
      if (g.passable(g.index(p)) && this.reachable(from, p) && dist(p, from) > dist(best, from)) best = p;
    }
    into.push(best);
  }

  /** Samasta paikasta: linnat rinkiin toisen linnan ympärille (noin 90 m). */
  nearCastle(fid: number, at: Vec2): void {
    const g = this.grid, others = this.s.buildings.filter((b) => b.type === 'castle');
    const base = this.random() * Math.PI * 2;
    for (let r = 90; r <= 260; r += 30) {
      for (let k = 0; k < 24; k++) {
        const a = base + (k / 24) * Math.PI * 2, p = { x: at.x + Math.cos(a) * r, y: at.y + Math.sin(a) * r };
        if (!g.inside(p)) continue;
        const i = g.index(p);
        if (!g.passable(i) || others.some((o) => dist(o, p) < 75) || !this.reachable(at, p)) continue;
        return this.placeCastle(fid, g.center(i));
      }
    }
    this.randomCastle(fid);
  }

  private placeCastle(fid: number, p: Vec2): void {
    const f = this.f(fid);
    Object.assign(f.commander, { x: p.x, y: p.y });
    f.trail = { x: p.x, y: p.y };
    const b = this.addBuilding('castle', fid, p);
    b.left = 0;
    b.hp = this.maxHpOf(b);
  }

  /** Sijoittaa kaikkien linnat (bottiottelu) tasaisesti alueen ympärille ja aloittaa. */
  autoStart(): void {
    for (const f of this.s.factions) if (!this.castleOf(f.id)) this.autoCastle(f.id);
    this.begin();
  }

  /** Linnalle paikka: mahdollisimman kaukana muista, maitse yhteydessä, hyvä maasto. */
  autoCastle(fid: number): void {
    const g = this.grid, others = this.s.buildings.filter((b) => b.type === 'castle');
    const n = this.s.factions.length, want = g.size * (n > 2 ? 0.34 : 0.4);
    const base = this.random() * Math.PI * 2;
    let best = -1, score = -Infinity;
    for (let tries = 0; tries < 500; tries++) {
      let i: number;
      if (!others.length) {
        const a = base + (fid / n) * Math.PI * 2 + (this.random() - 0.5) * 0.5, r = want * (0.85 + this.random() * 0.3);
        i = g.index({ x: Math.cos(a) * r, y: Math.sin(a) * r });
      } else i = Math.floor(this.random() * g.cells.length);
      if (!g.passable(i)) continue;
      const p = g.center(i);
      if (Math.abs(p.x) > g.size / 2 - 40 || Math.abs(p.y) > g.size / 2 - 40) continue;
      if (others.length && !this.reachable(others[0], p)) continue;
      const near = others.length ? Math.min(...others.map((o) => dist(o, p))) : want;
      if (others.length && near < g.size * 0.3) continue;
      const y = this.cellYield(p);
      const v = Math.min(near, want * 1.6) + (y.food + y.hammers) * 10 + this.random() * 30 - (TERRAIN[g.cells[i]].speed < 0.6 ? 40 : 0);
      if (v > score) { score = v; best = i; }
    }
    if (best < 0) best = g.nearestPassable(g.index({ x: 0, y: 0 }));
    this.placeCastle(fid, g.center(best));
  }

  private begin(): void {
    if (this.s.phase !== 'setup') return;
    this.s.phase = 'play';
    for (const f of this.s.factions) {
      const c = this.castleOf(f.id);
      if (!c) continue;
      f.trail = { x: f.commander.x, y: f.commander.y };
      f.orders = groupMap(guardOrder);
      const enemy = this.s.buildings.find((b) => b.type === 'castle' && b.side !== f.id);
      if (enemy) this.facing.set(`${f.id}/home`, Math.atan2(enemy.y - c.y, enemy.x - c.x));
    }
    this.placeScenario();
    if (this.s.horse === 'start') for (const f of this.s.factions) if (!f.bot) this.giveHorse(f);
    if (this.s.waves) return;
    const names = this.s.factions.filter((f) => f.bot).map((f) => f.icon).join(' ');
    if (names) this.say(-1, `⚔️ ${names}`);
  }

  /** Skenaarion kohteet linnojen väliin, vartijat hirviöleireihin. */
  private placeScenario(): void {
    const s = this.s, g = this.grid, castles = s.buildings.filter((b) => b.type === 'castle');
    if (!castles.length) return;
    const mid = { x: castles.reduce((a, b) => a + b.x, 0) / castles.length, y: castles.reduce((a, b) => a + b.y, 0) / castles.length };
    const span = castles.length > 1 ? Math.min(...castles.flatMap((a) => castles.filter((b) => b !== a).map((b) => dist(a, b)))) : g.size * 0.5;
    const wants = [...SCENARIOS[s.scenario].sites];
    // Useammalle kuin kahdelle lisää kohteita, jotta jokaiselle riittää kilpailtavaa.
    if (castles.length > 2) wants.push({ kind: 'gold', guards: 2 }, { kind: 'mana', guards: 0 }, { kind: 'treasure', guards: 3 });
    if (s.horse === 'map') wants.push({ kind: 'horse', guards: 0 }, { kind: 'horse', guards: 0 });
    const sites: Site[] = [];
    if (usesObelisk(s.goal ?? 'conquest')) sites.push({ id: s.nextId++, kind: 'obelisk', ...obeliskSpot(this, castles), owner: -1, hold: 0, guards: 0 });
    wants.forEach((want, k) => {
      let best = -1, score = -Infinity;
      for (let tries = 0; tries < 500; tries++) {
        const i = Math.floor(this.random() * g.cells.length);
        if (!g.passable(i)) continue;
        const p = g.center(i);
        if (Math.abs(p.x) > g.size / 2 - CELL * 2 || Math.abs(p.y) > g.size / 2 - CELL * 2) continue;
        const ds = castles.map((c) => dist(c, p)), near = Math.min(...ds), far = Math.max(...ds);
        if (near < Math.max(60, span * 0.3)) continue;
        if (sites.some((x) => dist(x, p) < Math.max(x.kind === 'obelisk' ? 100 : 60, span * 0.2)) || !this.reachable(castles[0], p)) continue;
        // Tasapuolisuus: lähimmän ja kaukaisimman linnan ero pieni. Ensimmäinen kohde keskelle.
        const fair = -(far - near) * 0.5;
        const place = k === 0 ? -dist(p, mid) * 0.8 : -Math.abs(dist(p, mid) - span * 0.25) * 0.4;
        const v = siteFit(g, i, want.kind) + fair + place + this.random() * 15;
        if (v > score) { score = v; best = i; }
      }
      if (best < 0) return;
      const p = g.center(best);
      sites.push({ id: s.nextId++, kind: want.kind, x: p.x, y: p.y, owner: -1, hold: 0, guards: want.guards });
    });
    s.sites = sites;
    for (const site of sites) {
      for (let k = 0; k < site.guards; k++) {
        const type: UnitType = site.guards >= 5 && k === 0 ? 'dragon' : site.guards >= 4 && k === 0 ? 'ogre' : site.guards === 3 && k === 2 && site.kind === 'treasure' ? 'rainbow' : k % 3 === 2 ? 'wolf' : k % 2 ? 'goblin' : 'orc';
        this.spawn(type, -1, site).guard = site.id;
      }
    }
  }

  // ---------- Päivitykset, muodostelmat ja käskyt ----------

  whyNotTrade(fid: number): string | null {
    if (this.over) return '🏁';
    if (!this.castleOf(fid)) return '🏰❓';
    return this.missing(fid, { gold: RULES.trade.gold });
  }
  /** Kauppa: kultaa hakuiksi linnassa. */
  trade(fid: number): string | null {
    const why = this.whyNotTrade(fid);
    if (why) return why;
    const f = this.f(fid);
    f.gold -= RULES.trade.gold;
    f.hammers += RULES.trade.hammers;
    return null;
  }
  whyNotUpgradeRange(fid: number): string | null {
    const f = this.f(fid), cost = RULES.rangeCost[f.rangeLevel];
    if (this.over) return '🏁';
    if (cost === undefined) return '✅';
    if (!this.castleOf(fid)) return '🏰❓';
    return this.missing(fid, cost);
  }
  upgradeRange(fid: number): string | null {
    const why = this.whyNotUpgradeRange(fid);
    if (why) return why;
    this.pay(fid, RULES.rangeCost[this.f(fid).rangeLevel++]);
    return null;
  }

  whyNotUpgradeScout(fid: number): string | null {
    const cost = RULES.scoutCost[this.f(fid).scoutLevel ?? 0];
    if (this.over) return '🏁';
    if (cost === undefined) return '✅';
    if (!this.castleOf(fid)) return '🏰❓';
    return this.missing(fid, cost);
  }
  /** Tähystys 👁️: komentaja näkee sumussa kauemmas. */
  upgradeScout(fid: number): string | null {
    const why = this.whyNotUpgradeScout(fid);
    if (why) return why;
    const f = this.f(fid), lvl = f.scoutLevel ?? 0;
    this.pay(fid, RULES.scoutCost[lvl]);
    f.scoutLevel = lvl + 1;
    return null;
  }

  whyNotCastleUp(fid: number): string | null {
    const f = this.f(fid), next = CASTLE_LEVELS[f.castleLevel], c = this.castleOf(fid);
    if (this.over) return '🏁';
    if (!next) return '✅';
    if (!c || c.left > 0) return '🏰❓';
    return this.missing(fid, next.cost);
  }
  /** Linnan taso: kestävyys, tulo ja keruusäde kasvavat. */
  castleUp(fid: number): string | null {
    const why = this.whyNotCastleUp(fid);
    if (why) return why;
    const f = this.f(fid), next = CASTLE_LEVELS[f.castleLevel], c = this.castleOf(fid)!;
    this.pay(fid, next.cost);
    const before = this.maxHpOf(c);
    f.castleLevel++;
    c.hp += this.maxHpOf(c) - before;
    this.say(fid, `🏰⬆️${f.castleLevel}`);
    this.fx.push({ kind: 'build', x: c.x, y: c.y, side: fid, color: f.color, big: true });
    return null;
  }

  whyNotUpgradeTroops(fid: number, id: UpgradeId): string | null {
    if (this.over) return '🏁';
    if (this.f(fid).upgrades[id]) return '✅';
    if (!this.has(fid, 'smithy')) return '🔒⚒️';
    return this.missing(fid, UPGRADES[id].cost);
  }
  upgradeTroops(fid: number, id: UpgradeId): string | null {
    const why = this.whyNotUpgradeTroops(fid, id);
    if (why) return why;
    this.pay(fid, UPGRADES[id].cost);
    this.f(fid).upgrades[id] = true;
    this.say(fid, `${UPGRADES[id].icon}✅`);
    return null;
  }

  whyNotFormation(fid: number, group: Group, id: FormationId): string | null {
    const d = FORMATIONS[id];
    if (!d.groups.includes(group)) return '🚫';
    if (this.school(fid) < d.school) return `🔒🎖️${d.school > 1 ? d.school : ''}`;
    return null;
  }
  setFormation(fid: number, group: Group | 'all', id: FormationId): string | null {
    const groups = group === 'all' ? GROUP_IDS.filter((g) => FORMATIONS[id].groups.includes(g)) : [group];
    for (const g of groups) { const why = this.whyNotFormation(fid, g, id); if (why) return why; }
    for (const g of groups) this.f(fid).formation[g] = id;
    return null;
  }

  /** Käsky yhdelle joukkoryhmälle tai kaikille. Palauttaa, monelleko viesti vasta lähti (📯), tai null, jos kaikki kuulivat heti. */
  command(fid: number, order: Order, who: Group | 'all' = 'all'): Dispatch | null {
    const f = this.f(fid), groups = who === 'all' ? GROUP_IDS : [who];
    const sent = this.s.relay ? sendOrder(this, fid, groups, order) : null;
    for (const g of groups) f.orders[g] = { ...order };
    if (order.type === 'attack' || order.type === 'move') this.fx.push({ kind: 'horn', x: f.commander.x, y: f.commander.y, side: fid, color: f.color });
    return sent && sent.far ? sent : null;
  }

  // ---------- Komentajan asemapaikka ----------

  /** Taian kantama (m) komentajan paikasta: kukkulalta ja vuorelta pidempi. 0 = komentajan ympärille. */
  spellRange(fid: number, id: SpellId): number {
    return Math.round(SPELLS[id].range * RULES.vantage.spell[this.grid.level(this.f(fid).commander)]);
  }
  /** Kuinka kauas komentaja näkee aukealla (m) paikasta at: tähystyksen taso, ja kukkulalta tai vuorelta kauemmas. */
  commanderVision(fid: number, at: Vec2 = this.f(fid).commander, scout = this.f(fid).scoutLevel ?? 0): number {
    return Math.round(RULES.scout[scout] * RULES.vantage.vision[this.grid.level(at)]);
  }
  private readonly views = new Map<string, Sight>();
  /** Mitä komentaja näkisi paikasta at: metsä, talot, kalliot ja mäet katkaisevat näön. Lasketaan uudestaan noin 3 m välein. */
  sightFrom(fid: number, at: Vec2 = this.f(fid).commander, scout?: number): Sight {
    const r = this.commanderVision(fid, at, scout), key = `${Math.round(at.x / 3)},${Math.round(at.y / 3)},${r}`;
    let v = this.views.get(key);
    if (!v) {
      if (this.views.size > 12) this.views.clear();
      this.views.set(key, v = lookAround(this.grid, at, r));
    }
    return v;
  }
  /** Miten läheltä metsässä oleva komentaja huomataan (m), tai 0, jos hän ei ole piilossa. */
  hideRange(c: Commander): number {
    return (c.shown ?? 0) > this.s.time ? 0 : RULES.hide.spot[this.grid.dense[this.grid.index(c)]];
  }
  /** Huomaako valtakunta side (−1 = hirviöt) komentajan? Piilossa olevan huomaa vain läheltä tai 👁️ paljastuksella. */
  notices(side: number, c: Commander): boolean {
    const r = this.hideRange(c), s = this.s;
    if (!r || side === c.side) return true;
    const own = side >= 0 ? this.f(side) : null;
    return !!own && own.alive && !own.commander.down && dist(own.commander, c) <= r
      || s.units.some((u) => u.side === side && u.hp > 0 && dist(u, c) <= r)
      || s.buildings.some((b) => b.side === side && b.hp > 0 && dist(b, c) <= r)
      || s.zones.some((z) => z.side === side && z.kind === 'eye' && dist(z, c) <= z.r);
  }

  // ---------- Taiat ----------

  whyNotCast(fid: number, id: SpellId, p?: Vec2): string | null {
    const f = this.f(fid), d = SPELLS[id];
    if (this.over || !f.alive) return '🏁';
    if (this.s.phase !== 'play') return '🏰❓';
    if (f.commander.down) return '💀';
    if (this.level(fid) < d.level) return `🔒⭐${d.level}`;
    if (d.circle && !this.has(fid, 'circle', d.circle)) return `🔒🗿${d.circle > 1 ? d.circle : ''}`;
    if ((f.spellCd[id] ?? 0) > 0) return `⏳${Math.ceil(f.spellCd[id]!)}`;
    if (f.mana < d.mana) return `🔮❌ ${d.mana}`;
    const range = this.spellRange(fid, id);
    if (p && range && dist(p, f.commander) > range) return `📏 ${Math.round(dist(p, f.commander))}/${range} m`;
    return null;
  }

  /** Taikoo: kohde p tarvitaan taioille, joilla on kantama. Taikaiskut Kingdomsin säännöillä (spell power). */
  cast(fid: number, id: SpellId, p?: Vec2): string | null {
    const s = this.s, f = this.f(fid), d = SPELLS[id], c = f.commander;
    const at = d.range ? p : { x: c.x, y: c.y };
    if (!at) return '🎯❓';
    const why = this.whyNotCast(fid, id, at);
    if (why) return why;
    f.mana -= d.mana;
    c.shown = s.time + RULES.hide.reveal;
    f.spellCd[id] = d.cooldown * (this.has(fid, 'circle') ? 0.75 : 1);
    const sp = this.spellPower(fid), caster: Stats = { atk: 0, def: 0, sp, hits: 1 };
    const foes = (r: number) => s.units.filter((u) => u.side !== fid && u.hp > 0 && dist(u, at) < r);
    const foeBosses = (r: number) => s.factions.filter((o) => o.id !== fid && o.alive && !o.commander.down && dist(o.commander, at) < r).map((o) => o.commander);
    const own = (r: number) => s.units.filter((u) => u.side === fid && u.hp > 0 && dist(u, at) < r);
    let n = 0;
    switch (id) {
      case 'fireball':
        for (const t of [...foes(d.radius), ...foeBosses(d.radius)]) { this.damage(t, strike(caster, this.statsOf(t), this.random).damage, fid); n++; }
        break;
      case 'lightning': case 'chainLightning': {
        const max = id === 'lightning' ? 2 : 5;
        const ts: Target[] = [...foeBosses(d.radius), ...foes(d.radius).sort((a, b) => dist(a, at) - dist(b, at))].slice(0, max);
        for (const t of ts) {
          const st = this.statsOf(t);
          this.damage(t, strike({ ...caster, hits: 1 + Math.min(2, st.armor ?? 0) }, st, this.random).damage, fid);
          this.fx.push({ kind: 'spell', spell: id, x: t.x, y: t.y, side: fid, color: f.color, r: 6 });
          n++;
        }
        break;
      }
      case 'meteor': {
        const rock: Stats = { atk: 0, def: 0, sp: sp + 1, hits: 3 };
        for (const t of [...foes(d.radius), ...foeBosses(d.radius)]) { this.damage(t, strike(rock, this.statsOf(t), this.random).damage, fid); n++; }
        for (const b of s.buildings) if (b.side !== fid && dist(b, at) < d.radius + 8) { this.damage(b, 4 + Math.floor(this.random() * 5), fid); n++; }
        break;
      }
      case 'heal':
        for (const u of own(d.radius)) { u.hp = Math.min(maxHp(u.type), u.hp + sp); n++; }
        if (dist(c, at) < d.radius) c.hp = Math.min(this.commanderMaxHp(fid), c.hp + 2 * sp);
        break;
      case 'stoneSkin': for (const u of own(d.radius)) { u.stone = s.time + d.time!; n++; } break;
      case 'haste': for (const u of own(d.radius)) { u.haste = s.time + d.time!; n++; } break;
      case 'flamingArrows': for (const u of own(d.radius)) if (UNITS[u.type].stats.ranged) { u.fire = s.time + d.time!; n++; } break;
      case 'stormWall': s.zones.push({ kind: 'storm', side: fid, x: at.x, y: at.y, r: d.radius, until: s.time + d.time! }); n = 1; break;
      case 'reveal': s.zones.push({ kind: 'eye', side: fid, x: at.x, y: at.y, r: d.radius, until: s.time + d.time! }); n = 1; break;
      case 'orb': {
        const mine = s.zones.filter((z) => z.kind === 'orb' && z.side === fid);
        if (mine.length >= 2) s.zones.splice(s.zones.indexOf(mine[0]), 1);
        s.zones.push({ kind: 'orb', side: fid, x: at.x, y: at.y, r: d.radius, until: 1e9 });
        n = 1;
        break;
      }
      case 'spirit': case 'summon': case 'giant': case 'drake':
        for (; n < d.calls!.n; n++) this.spawn(d.calls!.unit, fid, c).expires = s.time + d.time!;
        break;
    }
    if (d.range) this.fx.push({ kind: 'shot', weapon: 'magic', from: { x: c.x, y: c.y }, x: at.x, y: at.y, side: fid, color: f.color });
    this.fx.push({ kind: 'spell', spell: id, x: at.x, y: at.y, side: fid, color: f.color, r: d.radius || 10 });
    this.say(fid, `${d.icon} ${n}`);
    return null;
  }

  // ---------- Tilastot ----------

  /** Kohteen tilastot päivitysten ja taikojen kanssa. */
  statsOf(t: Target): Stats {
    if (isBuilding(t)) return BUILDINGS[t.type].stats;
    if (isCommander(t)) {
      const lvl = this.level(t.side) - 1;
      return { ...COMMANDER, atk: COMMANDER.atk + Math.floor(lvl / 2), def: COMMANDER.def + Math.floor(lvl / 2), hits: (COMMANDER.hits ?? 1) + Math.floor(lvl / 3) };
    }
    const d = UNITS[t.type], base = d.stats;
    if (t.side < 0) {
      const k = t.tier;
      return k ? { ...base, atk: base.atk + k, def: base.def + Math.min(3, k), armor: Math.min(4, (base.armor ?? 0) + Math.floor(k / 2)) } : base;
    }
    const up = this.f(t.side).upgrades, now = this.s.time;
    const stone = (t.stone ?? 0) > now, fire = (t.fire ?? 0) > now, g = d.group;
    if (!stone && !fire && !Object.keys(up).length) return base;
    const out: Stats = { ...base };
    const called = SUMMONS.includes(t.type);
    if (up.blades && (g === 'inf' || g === 'cav') && !called) out.atk += 1;
    if (up.armor && g !== 'siege' && !called) out.armor = (out.armor ?? 0) + 1;
    if (up.barding && g === 'cav') { out.def += 1; out.armor = (out.armor ?? 0) + 1; }
    if (up.longbow && g === 'ranged') out.ranged = (out.ranged ?? 0) + 1;
    if (up.siegecraft && g === 'siege') out.ranged = (out.ranged ?? 0) + 1;
    if (stone) out.armor = (out.armor ?? 0) + 1;
    if (fire && out.ranged) out.ranged += 1;
    return out;
  }

  /** Ampuvan kantama: rotu, päivitykset ja korkeus (+20 % jokaista korkeusluokkaa kohden). */
  rangeOf(u: Unit): number {
    const d = UNITS[u.type];
    let r = d.range;
    if (u.side >= 0 && (d.stats.ranged || d.stats.sp)) {
      const f = this.f(u.side);
      r *= RACES[f.race].range;
      if (f.upgrades.longbow && d.group === 'ranged') r *= 1.15;
      if (f.upgrades.siegecraft && d.group === 'siege') r *= 1.2;
    }
    return d.stats.ranged || d.stats.sp ? this.reach(u, r) : r;
  }
  private reach(p: Vec2, range: number): number { return range * (1 + 0.2 * this.grid.level(p)); }

  // ---------- Kulku ----------

  spawn(type: UnitType, side: number, near: Vec2, home = 0): Unit {
    const g = this.grid, nb = g.neighbours(g.nearestPassable(g.index(near)), []);
    const c = nb.length ? g.center(nb[Math.floor(this.random() * nb.length)]) : near;
    const u: Unit = { id: this.s.nextId++, type, side, x: c.x + (this.random() - 0.5) * 6, y: c.y + (this.random() - 0.5) * 6, hp: maxHp(type), home, hd: this.random() * 6.28 };
    this.s.units.push(u);
    return u;
  }

  tick(dt: number): void {
    const s = this.s;
    if (s.phase !== 'play') return;
    s.time += dt;
    this.fieldBudget = 4;
    this.spatial.rebuild(s.units);
    this.formationPass(dt);
    for (const f of s.factions) {
      if (!f.alive) continue;
      for (const k of Object.keys(f.spellCd) as SpellId[]) f.spellCd[k] = Math.max(0, f.spellCd[k]! - dt);
      this.economy(f, dt);
      this.followTick(f, dt);
      this.commanderTick(f, dt);
    }
    this.sitesTick(dt);
    wavesTick(this, dt);
    relayTick(this, dt);
    for (const b of s.buildings) this.buildingTick(b, dt);
    for (const u of s.units) if (u.hp > 0) this.unitTick(u, dt);
    if (s.zones.length) s.zones = s.zones.filter((z) => z.until > s.time);
    this.cleanup();
    if (this.fx.length > 400) this.fx.splice(0, this.fx.length - 400);
    if (this.events.length > 100) this.events.splice(0, this.events.length - 100);
  }

  /** Joukkojen enimmäismäärä: kylät kasvattavat sitä (komentajan kävely palkitaan). */
  armyCap(fid: number): number {
    const villages = this.s.buildings.filter((b) => b.side === fid && b.type === 'village' && b.left <= 0).length;
    return Math.min(RULES.army.max, RULES.army.base + villages * RULES.army.village) + (RACES[this.f(fid).race].cap ?? 0) + Math.min(RULES.places.max, held(this, fid, 'keep')) * RULES.places.army;
  }

  /** Innon kerroin tuloille ja keruulle. */
  intoMult(fid: number) { return RULES.into.low + RULES.into.span * (this.f(fid).into ?? RULES.into.start); }

  private economy(f: Faction, dt: number): void {
    const g = this.gathering(f.id), k = this.intoMult(f.id);
    f.into = Math.max(0, (f.into ?? RULES.into.start) - dt / RULES.into.decay);
    f.gold += this.income(f.id) * k * dt;
    f.food += g.food * k * dt;
    f.hammers += g.hammers * k * dt;
    f.mana += g.mana * dt;
  }

  private commanderTick(f: Faction, dt: number): void {
    const c = f.commander, castle = this.castleOf(f.id);
    const home = castle && castle.left <= 0 && dist(c, castle) < RULES.reviveRange;
    if (!c.down) c.hp = Math.min(this.commanderMaxHp(f.id), c.hp + COMMANDER.regen * (home ? 5 : 1) * dt);
    if (home && !c.down && !f.bot && !f.horse && this.s.horse === 'stable' && this.s.buildings.some((b) => b.side === f.id && b.type === 'stable' && b.left <= 0)) this.giveHorse(f);
    c.cd = Math.max(0, (c.cd ?? 0) - dt);
    if (c.down || c.cd > 0) return;
    const foe = this.targetFor(c, COMMANDER.range, true);
    if (foe) { c.cd = ROUND; this.attack(c, this.statsOf(c), foe); }
  }

  /** Kohteiden valtaus ja aarteet. Lasketaan kerran sekunnissa. */
  private sitesTick(dt: number): void {
    const s = this.s;
    this.siteClock += dt;
    if (this.siteClock < 1) return;
    const step = this.siteClock;
    this.siteClock = 0;
    placesTick(this, step);
    victoryTick(this, step);
    for (const site of s.sites) {
      if (site.kind === 'obelisk') continue;
      const guarded = s.units.some((u) => u.guard === site.id);
      if (site.kind === 'horse') {   // ei lopu: jokainen pelaaja saa oman
        for (const f of s.factions) if (!f.bot && f.alive && !f.commander.down && dist(f.commander, site) < RULES.treasureRange) this.giveHorse(f);
        continue;
      }
      if (site.kind === 'treasure') {
        if (site.taken || guarded) continue;
        const who = s.factions.find((f) => f.alive && !f.commander.down && dist(f.commander, site) < RULES.treasureRange);
        if (who) {
          site.taken = true;
          for (const k of RESOURCE_IDS) who[k] += RULES.treasure[k] ?? 0;
          this.gainXp(who.id, RULES.xp.treasure);
          award(this, who.id, RULES.goal.treasure);
          this.say(who.id, `💎 ${costText(RULES.treasure)}`);
          this.fx.push({ kind: 'treasure', x: site.x, y: site.y, side: who.id, color: who.color });
        }
        continue;
      }
      // Oma valmis rakennus lähellä ratkaisee heti. Muuten valtaa se, joka on yksin paikalla riittävän kauan.
      const builders = new Set(s.buildings.filter((b) => b.left <= 0 && dist(b, site) < RULES.captureRange).map((b) => b.side));
      let owner = site.owner;
      if (builders.size === 1) owner = [...builders][0];
      else if (!guarded) {
        const r = RULES.captureRange, present = new Set<number>();
        this.spatial.each(site, r, (u) => { if (u.side >= 0 && dist(u, site) < r) present.add(u.side); });
        for (const f of s.factions) if (f.alive && !f.commander.down && dist(f.commander, site) < r) present.add(f.id);
        if (present.size === 1) {
          const fid = [...present][0];
          if (fid !== site.owner) {
            if (site.cap !== fid) { site.cap = fid; site.hold = 0; }
            site.hold += step;
            if (site.hold >= RULES.captureTime) owner = fid;
          }
        } else if (present.size === 0) site.hold = Math.max(0, site.hold - step);
      }
      if (owner !== site.owner) {
        site.owner = owner;
        site.hold = 0;
        const f = this.f(owner);
        this.gainXp(owner, RULES.xp.capture);
        this.say(owner, `🚩 ${site.kind === 'mana' ? '🔮' : '💰'}`);
        this.fx.push({ kind: 'capture', x: site.x, y: site.y, side: owner, color: f.color });
      }
    }
  }

  private buildingTick(b: Building, dt: number): void {
    const d = BUILDINGS[b.type];
    if (b.hp <= 0) return;
    if (b.left > 0) {
      b.left -= dt;
      b.hp = Math.min(this.maxHpOf(b), b.hp + d.hp * 0.8 * dt / d.time);
      if (b.left <= 0) {
        const fetch = b.type === 'stable' && this.s.horse === 'stable' && !this.f(b.side).bot && !this.f(b.side).horse;
        this.say(b.side, `${d.icon}✅${fetch ? ' Hae hevonen linnasta 🏰🐎' : ''}`);
        this.fx.push({ kind: 'build', x: b.x, y: b.y, side: b.side, color: this.f(b.side).color });
        if (b.type !== 'castle') this.gainXp(b.side, RULES.xp.building);
      }
      return;
    }
    // Tuotanto: joukot maksavat ruokaa (ja kultaa, hakkuja tai manaa); koulutus odottaa, kunnes varaa on.
    if (b.make && this.makes(b).includes(b.make)) {
      const u = UNITS[b.make], f = this.f(b.side), every = u.every * RACES[f.race].train;
      // Rakennuksen ja linnan taso nostavat, kuinka monta joukkoa yksi rakennus pitää kentällä.
      const room = this.producedBy(b) < u.cap + (b.lvl - 1) * 2 + (f.castleLevel - 1) && this.troops(b.side) < this.armyCap(b.side);
      const old = room ? null : this.retrainee(b);
      if (b.train < every && (room || old)) b.train += dt;
      if (b.train >= every && (room || old) && this.canAfford(b.side, u.cost)) {
        b.train = 0;
        this.pay(b.side, u.cost);
        if (room) this.spawn(b.make, b.side, b, b.id);
        else if (old) {
          Object.assign(old, { type: b.make, hp: maxHp(b.make), home: b.id });
          this.fx.push({ kind: 'level', x: old.x, y: old.y, side: b.side, color: f.color });
        }
      }
    }
    if (!d.stats.ranged || !d.range) return;
    b.cd = Math.max(0, (b.cd ?? 0) - dt);
    if (b.cd > 0) return;
    const t = this.targetFor(b, this.reach(b, d.range), true);
    if (t) { b.cd = ROUND; this.attack(b, d.stats, t); }
  }

  /** Alemman tason joukko, jonka rakennus voi kouluttaa uudelleen, kun uusille ei ole tilaa (heikoin ensin). */
  private retrainee(b: Building): Unit | null {
    const tier = unitLevel(b.type, b.make!);
    let best: Unit | null = null, bt = tier;
    if (tier < 2) return null;
    for (const u of this.s.units) {
      if (u.side !== b.side || u.expires !== undefined || u.hp <= 0 || dist(u, b) > RULES.retrain || this.s.time - (u.ft ?? -99) < 5) continue;
      const t = unitLevel(b.type, u.type);
      if (t && t < bt) { bt = t; best = u; }
    }
    return best;
  }

  // ---------- Joukot ----------

  private unitTick(u: Unit, dt: number): void {
    const d = UNITS[u.type], s = this.s;
    if (u.expires !== undefined && s.time > u.expires) { u.hp = 0; u.by = undefined; return; }
    u.cd = Math.max(0, (u.cd ?? 0) - dt);
    const shoots = !!(d.stats.ranged || d.stats.sp);
    const range = this.rangeOf(u);
    let t: Target | null;
    if (d.siege) {
      t = this.siegeTarget(u, range);
    } else t = this.targetFor(u, range);
    if (t) {
      if (u.cd <= 0) {
        // Ampuja ja velho hätääntyvät, kun vihollinen on iholla: iskut harvenevat (ratsuväki saa ne kiinni).
        const pressed = shoots && !d.siege && !isBuilding(t) && dist(u, t) < RULES.pressed.range;
        u.cd = ROUND * (d.reload ?? 1) * (d.stats.horse ? 0.8 : 1) * (pressed ? RULES.pressed.slow : 1);
        this.attack(u, this.statsOf(u), t);
      }
      u.hd = Math.atan2(t.y - u.y, t.x - u.x);
      if (shoots || dist(u, t) < d.range) return;
    }
    const goal = this.goalFor(u);
    if (!goal || dist(u, goal.p) <= goal.stop) return;
    const form = u.side >= 0 ? FORMATIONS[this.f(u.side).formation[d.group]].speed : 1;
    const haste = (u.haste ?? 0) > s.time ? 1.5 : 1;
    const pace = (u.side >= 0 || u.wave) && form === 1 && s.time - (u.ft ?? -99) > RULES.march.rest && dist(u, goal.p) > RULES.march.min ? RULES.march.mult : 1;
    const before = { x: u.x, y: u.y };
    this.stepTowards(u, goal.p, d.speed * form * haste * pace * dt, d.fly, u.side >= 0 && RACES[this.f(u.side).race].forest, roughOf(u.type));
    u.run = (u.run ?? 0) + dist(before, u);
  }

  /** Katapultti: rakennukset ensin, muuten joukot. Liian lähelle se ei osu. */
  private siegeTarget(u: Unit, range: number): Target | null {
    const min = UNITS[u.type].minRange ?? 0;
    let best: Target | null = null, bd = range;
    for (const b of this.s.buildings) {
      if (b.side === u.side || b.hp <= 0) continue;
      const d = dist(u, b) - 8;
      if (d < bd && d >= min - 8) { bd = d; best = b; }
    }
    if (best) return best;
    const t = this.targetFor(u, range, true);
    return t && dist(u, t) >= min ? t : null;
  }

  /** Lähin vihollinen kantaman sisällä: joukot ja komentajat ensin, sitten rakennukset. */
  private targetFor(me: Attacker, range: number, unitsOnly = false): Target | null {
    let best = null as Target | null, bd = range;
    const meUnit = 'home' in me ? (me as Unit) : null;
    // Hirviö ei hyökkää hirviöön; vartija ei lähde kauas kohteeltaan (goalFor hoitaa).
    this.spatial.each(me, range, (u) => {
      if (u.side === me.side || u.hp <= 0) return;
      if (meUnit && u.side < 0 && meUnit.side < 0) return;
      const d = dist(me, u);
      if (d < bd) { bd = d; best = u; }
    });
    for (const f of this.s.factions) {
      if (f.id === me.side || !f.alive || f.commander.down) continue;
      const d = dist(me, f.commander);
      if (d < bd && this.notices(me.side, f.commander)) { bd = d; best = f.commander; }
    }
    if (best || unitsOnly) return best;
    for (const b of this.s.buildings) {
      if (b.side === me.side || b.hp <= 0) continue;
      if (me.side < 0 && !meUnit?.wave) continue;   // vartijahirviöt eivät välitä rakennuksista, aallot tulevat niitä varten
      const d = dist(me, b) - 8;
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  /** Puolustuksen lisät: maasto, muodostelmat, myrskymuuri. */
  private situation(from: Target, fromStats: Stats, to: Target): Situation {
    const g = this.grid, level = g.level(to), relief = RELIEF_INFO[level].def;
    const ground = isBuilding(to) ? { def: 0, shot: 0 } : g.info(to);
    const flying = isUnit(to) && UNITS[to.type].fly;
    let defBonus = flying ? 0 : ground.def + relief, rangedNeed = flying ? 0 : ground.shot;
    let atkBonus = 0, armorBonus = 0, defenderDef = 0;
    const up = g.level(from) - level;
    if (up > 0 && !flying) rangedNeed -= 1;
    // Komentajan aura: omat joukot lähellä +1 hyökkäys / +1 puolustus.
    const aura = (p: Vec2 & { side: number }) => p.side >= 0 && this.f(p.side).alive && !this.f(p.side).commander.down && dist(this.f(p.side).commander, p) < AURA.range;
    if (isUnit(from) && aura(from)) atkBonus += AURA.atk;
    if (isUnit(to) && aura(to)) defenderDef += AURA.def;
    // Into: innostunut valtakunta lyö kovempaa, lannistunut puolustaa huonommin.
    if (isUnit(from) && from.side >= 0 && this.f(from.side).into >= RULES.into.high) atkBonus += 1;
    if (isUnit(to) && to.side >= 0 && this.f(to.side).into < RULES.into.bad) defenderDef -= 1;
    // Swarm-bonus (täysi joukko)
    if (isUnit(from)) atkBonus += swarmBonus(fromStats, figuresAlive(from)).atk;
    if (isUnit(to)) { const sb = swarmBonus(UNITS[to.type].stats, figuresAlive(to)); defenderDef += sb.def; armorBonus += sb.armor; }
    // Muodostelmat
    const R = FORMATION_RULES;
    if (isUnit(to) && to.side >= 0) {
      const form = this.f(to.side).formation[UNITS[to.type].group];
      if (form === 'shieldwall' && UNITS[to.type].shield) { rangedNeed += R.shieldShot; defenderDef += R.shieldMelee; }
      else if (this.covered.has(to.id)) rangedNeed += R.coverShot;
      const n = this.legion.get(to.id) ?? 0;
      if (n >= R.legionMin) { defenderDef += 1; armorBonus += 1; }
    }
    if (isUnit(from) && from.side >= 0) {
      const n = this.legion.get(from.id) ?? 0;
      if (n >= R.legionMin) atkBonus += n >= R.legionBig ? 2 : 1;
    }
    // Myrskymuuri: nuolet eivät juuri osu suojattuihin.
    for (const z of this.s.zones) if (z.kind === 'storm' && z.side === to.side && dist(z, to) < z.r) rangedNeed += 2;
    return { defBonus: fromStats.ranged || fromStats.sp ? 0 : defBonus, rangedNeed, atkBonus, defenderBonus: { def: defenderDef, armor: armorBonus } };
  }

  /** Yksi hyökkäys Kingdomsin d8-säännöillä, roiske ja rynnäkkö mukaan lukien. */
  private attack(from: Target, stats: Stats, to: Target): void {
    const fu = isUnit(from) ? from : null, d = fu ? UNITS[fu.type] : null;
    let st = stats;
    if (isCommander(from)) from.shown = this.s.time + RULES.hide.reveal;
    const sit = this.situation(from, stats, to);
    if (fu) {
      const fresh = this.s.time - (fu.ft ?? -99) > 4;
      // Rynnäkkö kiilassa: ensimmäinen isku +2 hyökkäys ja kaksinkertaiset iskut.
      if (fu.side >= 0 && d!.group === 'cav' && this.f(fu.side).formation.cav === 'wedge' && (fu.run ?? 0) > FORMATION_RULES.chargeRun) {
        st = { ...st, hits: (st.hits ?? 1) * 2 };
        sit.atkBonus = (sit.atkBonus ?? 0) + FORMATION_RULES.wedgeAtk;
      }
      if (d!.firstStrike && fresh) sit.atkBonus = (sit.atkBonus ?? 0) + 1;
      // Iso joukko heittää enemmän noppia: yksi noppa jokaista alkavaa kolmen hahmon ryhmää kohden.
      if (d!.figs >= 3) st = { ...st, hits: (st.hits ?? 1) * Math.max(1, Math.ceil(figuresAlive(fu) / 3)) };
      fu.ft = this.s.time;
      fu.run = 0;
    }
    const target = d?.venom ? { ...this.statsOf(to), armor: 0 } : this.statsOf(to);
    if (d?.venom) sit.defenderBonus = { ...sit.defenderBonus, armor: 0 };
    const r = strike(st, target, this.random, sit);
    const weapon: Weapon = d ? (d.siege ? 'boulder' : d.stats.sp ? 'magic' : d.stats.ranged ? 'arrow' : d.venom ? 'sting' : d.splash ? 'fire' : 'melee') : stats.ranged ? 'arrow' : 'melee';
    const color = from.side >= 0 ? this.f(from.side).color : fu?.wave ? WAVE_COLOR : MONSTER_COLOR;
    if (weapon !== 'melee' && weapon !== 'sting') this.fx.push({ kind: 'shot', weapon, from: { x: from.x, y: from.y }, x: to.x, y: to.y, side: from.side, color, flyer: d?.fly ? d.kind : undefined });
    let dmg = r.damage;
    if (isBuilding(to)) dmg *= d?.siege ?? d?.smash ?? 1;
    if (dmg) this.damage(to, dmg, from.side, weapon);
    else if (r.saved) this.fx.push({ kind: 'block', x: to.x, y: to.y, side: to.side });
    if (isUnit(to)) to.ft = this.s.time;
    // Roiske: katapultin kivi ja lohikäärmeen henkäys osuvat myös viereisiin.
    if (d?.splash) {
      this.spatial.each(to, d.splash, (u) => {
        if (u === to || u.side === from.side || u.hp <= 0 || dist(u, to) > d.splash!) return;
        const rr = strike(st, this.statsOf(u), this.random, this.situation(from, st, u));
        if (rr.damage) this.damage(u, rr.damage, from.side, weapon);
      });
    }
  }

  damage(to: Target, amount: number, by: number, weapon?: Weapon): void {
    to.hp -= amount;
    if (isUnit(to) || isBuilding(to)) to.by = by;
    this.fx.push({ kind: 'hit', x: to.x, y: to.y, side: to.side, n: amount, weapon, big: !isUnit(to) });
    if (isCommander(to) && to.hp <= 0 && !to.down) {
      to.hp = 0;
      to.down = true;
      const killer = by >= 0 ? this.f(by) : null;
      this.eliminate(to.side, `💀 ${this.f(to.side).icon}${killer ? ` ⚔️ ${killer.icon}` : ''}`, by);
    }
  }

  /** Veikon sääntö: komentajan kaatuminen tai linnan menetys pudottaa valtakunnan pelistä. */
  private eliminate(fid: number, reason: string, by = -1): void {
    const s = this.s, f = this.f(fid);
    if (!f.alive || this.over) return;
    if (by >= 0 && by !== fid) award(this, by, RULES.goal.conquer);
    f.alive = false;
    f.place = this.alive().length + 1;
    f.commander.down = true;
    const castle = this.castleOf(fid) ?? f.commander;
    this.fx.push({ kind: 'elim', x: castle.x, y: castle.y, side: fid, color: f.color, r: 60 });
    for (const u of s.units) if (u.side === fid) { u.hp = 0; this.fx.push({ kind: 'die', x: u.x, y: u.y, side: fid }); }
    for (const b of s.buildings) if (b.side === fid) b.hp = 0;
    for (const x of s.sites) if (x.owner === fid) x.owner = -1;
    for (const p of s.places ?? []) if (p.owner === fid) p.owner = -1;
    this.say(-1, reason);
    const left = this.alive();
    // Kaveripelissä toinen ihminen saa jatkaa botteja vastaan, vaikka toinen kaatui.
    if (s.mode === 'solo' && this.human && !s.factions.some((o) => !o.bot && o.alive)) this.finish(left.length === 1 ? left[0].id : -1, reason);
    else if (left.length <= 1) this.finish(left[0]?.id ?? -1, reason);
  }

  /** Voitto muulla tavalla kuin valloittamalla. order = elossa olevat paremmuusjärjestyksessä. */
  win(order: number[], reason: string): void {
    order.forEach((fid, i) => { this.f(fid).place = i + 1; });
    this.finish(order[0], reason);
  }

  private finish(winner: number, reason: string): void {
    if (this.over) return;
    const s = this.s;
    s.phase = 'over';
    s.winner = winner;
    s.reason = reason;
    if (winner >= 0) this.f(winner).place = 1;
    this.say(-1, winner >= 0 ? `🏆 ${this.f(winner).icon}` : '🏁');
  }

  /** Pisteet (simulaation aikaraja): armeija, rakennukset, kohteet ja kokemus. */
  score(fid: number): number {
    const s = this.s;
    let v = this.f(fid).xp * 0.2;
    for (const u of s.units) if (u.side === fid) v += UNITS[u.type].reward * (u.hp / maxHp(u.type));
    for (const b of s.buildings) if (b.side === fid) v += b.type === 'village' ? 60 : 20;
    for (const x of s.sites) if (x.owner === fid) v += 60;
    for (const p of s.places ?? []) if (p.owner === fid) v += 20;
    return v;
  }

  // ---------- Muodostelmat ja liike ----------

  /**
   * Käskyn kohde: komentaja, linna, paikka tai vihollisen rakennus. Valittua vastustajaa vastaan marssitaan suoraan
   * linnalle, ja vain matkan varrelle osuvat tornit kaadetaan ensin. Muuten kohde on lähin vihollisen rakennus.
   */
  private anchorOf(fid: number, order: Order, at?: Vec2): Vec2 | null {
    const f = this.f(fid), castle = this.castleOf(fid);
    switch (order.type) {
      case 'move': return order;
      case 'attack': {
        if (this.s.waves) return this.nearestInvader(castle ?? f.commander) ?? castle ?? null;
        const hq = order.fid !== undefined ? this.castleOf(order.fid) : null;
        if (hq && this.reachable(castle ?? f.commander, hq)) {
          let to: Building = hq, bd: number = RULES.onTheWay;
          if (at) for (const b of this.s.buildings) if (b.side === order.fid && b.type === 'tower' && b.hp > 0 && dist(at, b) < bd && this.reachable(at, b)) { bd = dist(at, b); to = b; }
          return to;
        }
        return this.nearestEnemyBuilding(castle ?? f.commander, fid, order.fid) ?? castle ?? null;
      }
      case 'guard': return f.commander.down ? castle ?? null : f.commander;
      case 'home': return castle ?? null;
    }
  }

  /**
   * Joka askeleella: joukot, joilla on sama käsky, asettuvat yhdeksi muodostelmaksi. Kilvet eteen, muu jalkaväki
   * toiseksi, jouset ja maagit taakse, ratsuväki ja katapultit viimeiseksi. Tiiviissä muodostelmassa (ei vapaa)
   * marssipiste etenee vain, kun joukot pysyvät riveissä, joten armeija liikkuu yhtenä massana.
   */
  private formationPass(dt: number): void {
    const s = this.s, R = FORMATION_RULES;
    this.slots.clear();
    this.legion.clear();
    this.covered.clear();
    this.hold.clear();
    for (const f of s.factions) {
      if (!f.alive) continue;
      const blocks = new Map<string, Unit[]>();
      for (const u of s.units) {
        if (u.side !== f.id || u.hp <= 0) continue;
        const d = UNITS[u.type];
        if (d.fly) continue;
        const o = orderOf(this, u);
        // Katapultit kulkevat omana joukkonaan, jotta ne eivät hidasta koko armeijaa.
        const key = (o.type === 'move' ? `m${Math.round(o.x)},${Math.round(o.y)}` : o.type === 'attack' ? `a${o.fid ?? ''}` : o.type) + (d.group === 'siege' ? 's' : '');
        (blocks.get(key) ?? blocks.set(key, []).get(key)!).push(u);
      }
      for (const [key, units] of blocks) {
        const order = orderOf(this, units[0]);
        const cx = units.reduce((a, u) => a + u.x, 0) / units.length, cy = units.reduce((a, u) => a + u.y, 0) / units.length;
        const anchor = this.anchorOf(f.id, order, { x: cx, y: cy });
        if (!anchor) continue;
        const rank = (u: Unit) => { const d = UNITS[u.type]; return d.shield ? 0 : d.group === 'inf' ? 1 : d.group === 'ranged' ? 2 : d.group === 'magic' ? 3 : d.group === 'cav' ? 4 : 5; };
        units.sort((a, b) => rank(a) - rank(b) || a.id - b.id);
        const fkey = `${f.id}/${key}`;
        let hd = this.facing.get(fkey) ?? Math.atan2(-cy, -cx);
        if (order.type === 'guard') hd = f.commander.hd ?? hd;
        else if (dist({ x: cx, y: cy }, anchor) > 20) hd = Math.atan2(anchor.y - cy, anchor.x - cx);
        this.facing.set(fkey, hd);
        const tight = units.some((u) => this.isTight(f, u));
        let m = this.march.get(fkey) ?? { x: cx, y: cy };
        if (order.type === 'guard') {
          m = { x: anchor.x - Math.cos(hd) * 14, y: anchor.y - Math.sin(hd) * 14 };
        } else if (order.type === 'home') {
          m = { x: anchor.x + Math.cos(hd) * 25, y: anchor.y + Math.sin(hd) * 25 };
        } else if (!tight) {
          m = { x: anchor.x, y: anchor.y };
        }
        const w = Math.max(3, Math.min(8, Math.ceil(Math.sqrt(units.length * 2))));
        const fx = Math.cos(hd), fy = Math.sin(hd);
        // Tiellä tiivis muodostelma marssii kapeana jonona marssipisteen jälkiä pitkin, jotta kaikki pysyvät tiellä.
        const trail = this.trails.get(fkey), onRoad = tight && !!trail && (order.type === 'move' || order.type === 'attack') && dist(m, anchor) > R.columnEnd && this.isRoad(m);
        const slotOf = (k: number) => {
          if (onRoad) return columnSlot(trail!, m, k);
          const row = Math.floor(k / w), inRow = Math.min(w, units.length - row * w), col = (k % w) - (inRow - 1) / 2;
          return { x: m.x - fx * row * R.row - fy * col * R.slot, y: m.y - fy * row * R.row + fx * col * R.slot };
        };
        let ok = 0, near = 0;
        units.forEach((u, k) => {
          const p = slotOf(k);
          this.slots.set(u.id, p);
          // Kaukana jäljessä tulevat (juuri koulutetut, tiensä hukanneet) eivät pidättele muita.
          if (dist(u, m) < R.together) { near++; if (dist(u, p) < 16 || !this.grid.passable(this.grid.index(p))) ok++; }
          if (tight) this.hold.add(u.id);
        });
        // Marssipiste etenee kohti kohdetta hitaimman vauhtia, jos rivit pysyvät koossa.
        if (tight && (order.type === 'move' || order.type === 'attack')) {
          const left = dist(m, anchor);
          // Rivit odottavat toisiaan, mutta eivät loputtomiin: jumiin jäänyt joukkio (ranta, talot, tiheä metsä) hivuttautuu eteenpäin.
          const ready = near >= units.length * 0.35 && ok >= near * 0.55, stall = ready ? 0 : (this.stalls.get(fkey) ?? 0) + dt;
          if (this.stalls.size > 60) this.stalls.clear();
          this.stalls.set(fkey, stall);
          if (!near && stall > R.patience) m = { x: cx, y: cy };
          else if (left > 1 && (ready || stall > R.patience)) {
            // Nopealla maalla vähän varaa, jotta takarivit ehtivät mukaan. Hitaassa maastossa rivien odotus riittää.
            const slack = this.grid.speedAt(this.grid.index(m)) < 1 ? 1 : 0.85;
            const v = Math.min(...units.map((u) => UNITS[u.type].speed * FORMATIONS[f.formation[UNITS[u.type].group]].speed)) * slack;
            m = this.marchStep(m, anchor, v * dt, RACES[f.race].forest);
            let t = this.trails.get(fkey);
            if (!t || t.length && dist(t[0], m) > 30) {
              if (this.trails.size > 40) this.trails.delete(this.trails.keys().next().value!);
              this.trails.set(fkey, t = []);
            }
            if (!t.length || dist(t[0], m) >= 4) { t.unshift({ x: m.x, y: m.y }); if (t.length > 120) t.pop(); }
          }
        }
        this.march.set(fkey, m);
      }
      // Legioona ja kilpimuurin suoja: naapurit spatiaalisesta ruudukosta.
      if (f.formation.inf === 'legion' || f.formation.inf === 'shieldwall') {
        for (const u of s.units) {
          if (u.side !== f.id || u.hp <= 0) continue;
          const d = UNITS[u.type];
          if (f.formation.inf === 'legion' && d.group === 'inf') {
            let n = 0;
            this.spatial.each(u, R.legionRange, (v) => { if (v.side === f.id && UNITS[v.type].group === 'inf' && dist(u, v) < R.legionRange) n++; });
            this.legion.set(u.id, n);
          } else if (f.formation.inf === 'shieldwall' && !(d.shield && d.group === 'inf')) {
            let near = false;
            this.spatial.each(u, R.coverRange, (v) => { if (!near && v.side === f.id && UNITS[v.type].shield && dist(u, v) < R.coverRange) near = true; });
            if (near) this.covered.add(u.id);
          }
        }
      }
    }
  }
  private isRoad(p: Vec2): boolean { const c = this.grid.type(p); return c === T.ROAD || c === T.PATH; }

  /** Marssipisteen askel: samaa reittiä ja samoilla maastokertoimilla kuin joukot, joten myös tiivis muodostelma hyötyy tiestä. */
  private marchStep(m: Vec2, to: Vec2, move: number, forest: boolean): Vec2 {
    const g = this.grid, i = g.index(m), p = g.passable(i) ? { x: m.x, y: m.y } : g.center(this.passableNear(i));
    if (this.reachable(p, to)) this.stepTowards(p, to, move, false, forest);
    return p;
  }

  /** Joukko kuuluu tiiviiseen muodostelmaan (liikkuu muiden tahdissa). */
  private isTight(f: Faction, u: Unit) { const form = f.formation[UNITS[u.type].group]; return form === 'shieldwall' || form === 'legion'; }

  private nearestEnemyBuilding(from: Vec2, side: number, only?: number): Building | null {
    let best: Building | null = null, bd = Infinity;
    for (const b of this.s.buildings) {
      if (b.side === side || b.hp <= 0 || (only !== undefined && b.side !== only) || !this.reachable(from, b)) continue;
      const d = dist(from, b);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  /** Aaltojen hirviöistä lähin, johon maitse pääsee. */
  private nearestInvader(from: Vec2): Unit | null {
    let best: Unit | null = null, bd = Infinity;
    for (const u of this.s.units) {
      if (!u.wave || u.hp <= 0) continue;
      const d = dist(from, u);
      if (d < bd && this.reachable(from, u)) { bd = d; best = u; }
    }
    return best;
  }

  /** Aallon hirviö: lähellä olevan kimppuun, muuten linnalle. Ratsastajat lähtevät huomaamansa komentajan perään. */
  private invaderGoal(u: Unit): { p: Vec2; stop: number } | null {
    const d = UNITS[u.type], stop = Math.max(4, d.range * 0.7), ok = (p: Vec2) => d.fly || this.reachable(u, p);
    if (hunts(u)) {
      const prey = this.s.factions.find((f) => f.alive && !f.commander.down && this.notices(-1, f.commander) && ok(f.commander));
      if (prey) return { p: prey.commander, stop };
    }
    const near = this.targetFor(u, RULES.sight);
    if (near && ok(near)) return { p: near, stop };
    const castle = this.s.buildings.find((b) => b.type === 'castle' && b.hp > 0);
    return castle ? { p: castle, stop } : null;
  }

  /** Mihin joukko on menossa: vihollisen perään, jos se on lähellä, muuten paikalleen muodostelmassa. */
  private goalFor(u: Unit): { p: Vec2; stop: number } | null {
    const s = this.s;
    if (u.guard !== undefined) {
      const post = s.sites.find((x) => x.id === u.guard);
      if (!post) return null;
      const near = this.targetFor(u, RULES.sight, true);
      return near && dist(near, post) < RULES.sight && this.reachable(u, near) ? { p: near, stop: 5 } : { p: post, stop: 6 + (u.id % 4) * 4 };
    }
    if (u.wave) return this.invaderGoal(u);
    if (u.side < 0) return null;
    const d = UNITS[u.type], slot = this.slots.get(u.id);
    let post: Vec2 | null = slot ?? null;
    if (!post) {
      // Lentäjät: suoraan käskyn kohteeseen.
      post = this.anchorOf(u.side, orderOf(this, u));
      if (!post) return null;
    }
    // Tiivis muodostelma pitää rivinsä: lähtee perään vain, jos vihollinen on aivan vieressä.
    const chase = this.hold.has(u.id) ? 22 : RULES.sight;
    const near = this.targetFor(u, chase, false);
    if (near && (dist(near, post) < chase * 1.3 || dist(near, u) < chase * 0.65) && (d.fly || this.reachable(u, near))) return { p: near, stop: Math.max(4, d.range * 0.7) };
    return { p: post, stop: slot ? 2 : 8 + (u.id % 5) * 4 };
  }

  /**
   * Reittikenttä kohteeseen. Kohde pyöristetään 20 m lohkon keskelle, jotta liikkuvia kohteita jahtaavat
   * joukot jakavat saman kentän, ja uusia kenttiä lasketaan enintään muutama askeleessa (puhelimen laskenta).
   * Palauttaa null, jos tämän askeleen laskentabudjetti on käytetty.
   */
  private field(p: Vec2): Float32Array | null {
    const g = this.grid, n = g.n, B = 4, i0 = this.passableNear(g.index(p));
    const x = i0 % n, y = (i0 - x) / n;
    const c = Math.min(n - 1, Math.floor(y / B) * B + B / 2) * n + Math.min(n - 1, Math.floor(x / B) * B + B / 2);
    const t = g.passable(c) && this.reachable(g.center(c), g.center(i0)) ? c : i0;
    let f = this.fields.get(t);
    if (!f) {
      if (this.fieldBudget <= 0) return null;
      this.fieldBudget--;
      f = g.distanceField(t);
      if (this.fields.size > 80) this.fields.delete(this.fields.keys().next().value!);
      this.fields.set(t, f);
    } else { this.fields.delete(t); this.fields.set(t, f); }
    return f;
  }
  private fieldBudget = 0;
  private nearCache = new Map<number, number>();
  /** Lähin kuljettava ruutu (rakennukset ja vesi eivät ole kuljettavia); tulos muistetaan. */
  private passableNear(i: number): number {
    if (this.grid.passable(i)) return i;
    let j = this.nearCache.get(i);
    if (j === undefined) { j = this.grid.nearestPassable(i); this.nearCache.set(i, j); }
    return j;
  }

  /** Pääseekö maitse perille? Alueet, joiden välissä on vettä, saavat eri numeron. */
  reachable(a: Vec2, b: Vec2): boolean {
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
    const of = (p: Vec2) => this.regions![this.passableNear(g.index(p))];
    return of(a) === of(b);
  }

  /** Lyhyt matka suoraan, jos välissä ei ole estettä. Säästää reitin laskemisen liikkuville kohteille. */
  private clearLine(a: Vec2, b: Vec2, step = 4): boolean {
    const n = Math.ceil(dist(a, b) / step);
    for (let i = 1; i <= n; i++) if (!this.grid.passable(this.grid.index({ x: a.x + (b.x - a.x) * i / n, y: a.y + (b.y - a.y) * i / n }))) return false;
    return true;
  }

  /**
   * Askel kohti pistettä maaston mukaan. forest = rodun joukot kulkevat metsässä esteettä (haltiat).
   * rough = joukkotyypin lisäkerroin maastotyypeittäin (ratsut ja katapultit metsässä ja suolla).
   */
  stepTowards(u: Vec2 & { hd?: number }, p: Vec2, move: number, fly = false, forest = false, rough: Partial<Record<number, number>> | null = null): void {
    const g = this.grid, away = dist(u, p);
    const terrainAt = (i: number) => {
      const c = g.cells[i], v = g.speedAt(i) || 0.3;
      if (forest && c === T.FOREST) return Math.max(v, 1);
      return rough && rough[c] ? v * rough[c]! : v;
    };
    // Mäki: ylämäki hidastaa ja alamäki nopeuttaa kulkusuunnan mukaan.
    let aimX = p.x, aimY = p.y;
    const speedAt = (i: number) => terrainAt(i) * g.slopeFactor(u, aimX - u.x, aimY - u.y);
    if (away < 0.01) return;
    if (fly || (away < RULES.sight && this.clearLine(u, p))) {
      const step = Math.min(away, move * (fly ? 1 : speedAt(g.index(u))));
      u.x += (p.x - u.x) / away * step;
      u.y += (p.y - u.y) / away * step;
      u.hd = Math.atan2(p.y - u.y, p.x - u.x);
      return;
    }
    const f = this.field(p);
    if (!f) {   // ei reittiä vielä tässä askeleessa: suoraan, jos edessä on kuljettavaa maata
      const step = Math.min(away, move * speedAt(g.index(u))), q = { x: u.x + (p.x - u.x) / away * step, y: u.y + (p.y - u.y) / away * step };
      if (g.passable(g.index(q))) { u.hd = Math.atan2(p.y - u.y, p.x - u.x); u.x = q.x; u.y = q.y; }
      return;
    }
    let left = move;
    for (let guard = 0; guard < 6 && left > 0.01; guard++) {
      const i = g.index(u);
      if (!isFinite(f[i])) return;
      let best = i;
      for (const j of g.neighbours(i, [])) if (f[j] < f[best]) best = j;
      const aim = best === i ? (g.passable(g.index(p)) ? p : g.center(i)) : g.center(best);
      aimX = aim.x; aimY = aim.y;
      const d = dist(u, aim), speed = speedAt(i);
      if (d < 0.01) return;
      const step = Math.min(d, left * speed);
      const q = { x: u.x + (aim.x - u.x) / d * step, y: u.y + (aim.y - u.y) / d * step };
      if (!g.passable(g.index(q))) {   // ruudun reunalta viistoon: ensin oman ruudun keskelle
        const c = g.center(i);
        u.x += (c.x - u.x) * 0.5;
        u.y += (c.y - u.y) * 0.5;
        return;
      }
      u.hd = Math.atan2(q.y - u.y, q.x - u.x);
      u.x = q.x;
      u.y = q.y;
      left -= step / speed;
    }
  }

  private cleanup(): void {
    const s = this.s;
    for (const u of s.units) if (u.hp <= 0) {
      this.fx.push({ kind: 'die', x: u.x, y: u.y, side: u.side });
      if (u.side >= 0 && this.f(u.side).alive) this.f(u.side).lost++;
      if (u.boss) {
        this.fx.push({ kind: 'elim', x: u.x, y: u.y, side: -1, color: WAVE_COLOR, r: 40 });
        this.alert({ kind: 'fall', n: u.wave!, type: u.type, p: { x: u.x, y: u.y } });
      }
      if (u.by !== undefined && u.by >= 0 && u.by !== u.side && this.f(u.by).alive) {
        const k = this.f(u.by), r = UNITS[u.type].reward;
        k.gold += r;
        k.kills++;
        award(this, u.by, RULES.goal.kill);
        this.gainXp(u.by, r * RULES.xp.kill);
      }
    }
    s.units = s.units.filter((u) => u.hp > 0);
    const lostCastles: Building[] = [];
    for (const b of s.buildings) if (b.hp <= 0) {
      if (b.side >= 0 && this.f(b.side).alive) {
        this.say(b.side, `${BUILDINGS[b.type].icon}💥`);
        if (b.type === 'castle') lostCastles.push(b);
      }
      this.fx.push({ kind: 'die', x: b.x, y: b.y, side: b.side, big: true });
    }
    s.buildings = s.buildings.filter((b) => b.hp > 0);
    for (const b of lostCastles) this.eliminate(b.side, `🏰💥 ${this.f(b.side).icon}`, b.by);
    if (s.maxTime && s.time >= s.maxTime && !this.over) {
      const left = this.alive().sort((a, b) => this.score(b.id) - this.score(a.id));
      left.forEach((f, i) => { f.place = i + 1; });
      this.finish(left[0]?.id ?? -1, '⏰');
    }
  }

  // ---------- Piirto ----------

  /** Joukot ja komentajat piirtokerrokselle. */
  /** Valtakunnan näköpisteet: komentaja, rakennukset ja joukot. */
  eyes(fid: number): Eye[] {
    const s = this.s, V = RULES.vision, out: Eye[] = [], f = this.f(fid);
    if (f.alive && !f.commander.down) out.push({ x: f.commander.x, y: f.commander.y, r: this.commanderVision(fid), sight: this.sightFrom(fid) });
    for (const b of s.buildings) if (b.side === fid) out.push({ x: b.x, y: b.y, r: b.type === 'castle' ? V.castle : b.type === 'tower' ? V.tower : b.type === 'village' ? V.village : V.building });
    for (const u of s.units) if (u.side === fid) out.push({ x: u.x, y: u.y, r: UNITS[u.type].fly ? V.fly : V.unit });
    for (const p of s.places ?? []) if (p.owner === fid && p.kind === 'keep') out.push({ x: p.x, y: p.y, r: RULES.places.sight });
    for (const z of s.zones) if (z.side === fid && z.kind !== 'storm') out.push({ x: z.x, y: z.y, r: z.r });
    for (const q of s.waves?.gates ?? []) out.push({ x: q.x, y: q.y, r: RULES.waves.light });   // portaali hohtaa sumun läpi
    if (s.waves) for (const u of s.units) if (u.boss) out.push({ x: u.x, y: u.y, r: RULES.waves.light });   // samoin pomo
    // Herännyt obeliski valaisee ympäristönsä kaikille.
    for (const x of s.sites) if (x.kind === 'obelisk' && x.awake) out.push({ x: x.x, y: x.y, r: RULES.goal.light });
    return out;
  }

  /** Näkyykö piste näköpisteistä. */
  static seen(eyes: Eye[], p: Vec2): boolean {
    for (const e of eyes) { const dx = e.x - p.x, dy = e.y - p.y; if (dx * dx + dy * dy <= e.r * e.r && (!e.sight || inSight(e.sight, p))) return true; }
    return false;
  }

  /** Joukot ja komentajat piirrettäviksi. eyes = sumu: muiden joukot vain näköpisteiden säteellä (oma valtakunta fid aina). */
  sprites(selected?: Set<number>, fog?: { fid: number; eyes: Eye[] }): SquadSprite[] {
    const s = this.s, out: SquadSprite[] = [];
    const hidden = (side: number, p: Vec2) => !!fog && side !== fog.fid && !Game.seen(fog.eyes, p);
    for (const u of s.units) {
      if (!u.boss && hidden(u.side, u)) continue;   // pomo kuuluu ja näkyy kauas sumunkin läpi
      const d = UNITS[u.type], look = this.look(u.type, u.side), f = u.side >= 0 ? this.f(u.side) : null;
      out.push({
        id: u.id, x: u.x, y: u.y, hd: u.hd, kind: look.kind, n: figuresAlive(u), max: d.figs, color: f?.color ?? (u.wave ? WAVE_COLOR : MONSTER_COLOR), icon: look.icon,
        formation: f ? f.formation[d.group] : 'loose', fighting: s.time - (u.ft ?? -99) < 1.5, fly: !!d.fly, selected: selected?.has(u.id),
        ...(u.boss ? { boss: Math.max(0, u.hp / (u.max ?? u.hp)) } : {}),
      });
    }
    for (const f of s.factions) {
      if (!f.alive || f.commander.down || s.phase === 'setup' && !this.castleOf(f.id)) continue;
      const c = f.commander;
      if (hidden(f.id, c) || fog && !this.notices(fog.fid, c)) continue;
      out.push({ id: 1_000_000 + f.id, x: c.x, y: c.y, hd: c.hd ?? 0, kind: 'commander', n: 1, max: 1, color: f.color, icon: f.icon, formation: 'loose', fighting: (c.cd ?? 0) > ROUND - 1, fly: false, mounted: !!f.horse });
    }
    // Viestinviejät: yksittäinen ratsastaja, veden yli lentävä sateenkaariratsastaja.
    for (const c of s.couriers ?? []) {
      if (hidden(c.side, c)) continue;
      out.push({ id: c.id, x: c.x, y: c.y, hd: c.hd, kind: c.fly ? 'rainbow' : 'rider', n: 1, max: 1, color: this.f(c.side).color, icon: '📯', formation: 'loose', fighting: false, fly: !!c.fly });
    }
    return out;
  }
}
