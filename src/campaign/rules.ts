// Pelin säännöt. Ei tiedä kartasta, selaimesta eikä GPS:stä: syötteenä komentajan sijainti ja käskyt.
// Tila (state) on pelkkää JSONia, joten sen voi tallentaa ja myöhemmin jakaa moninpelissä.
import type { GeoCoordinate, Vec2 } from '../core/geo';
import { ROUND, strike, swarmBonus, type Stats } from './combat';
import { RELIEF_INFO } from './relief';
import { placeSites, SCENARIOS, type ScenarioId, type Site } from './scenario';
import { Grid, TERRAIN } from './terrain';

export type BuildingType = 'castle' | 'village' | 'smithy' | 'mine' | 'farm' | 'lumber' | 'barracks' | 'range' | 'stable' | 'mages' | 'tower' | 'fortress' | 'camp' | 'kennel' | 'cave' | 'totem';
export type UnitType = 'sword' | 'archer' | 'rider' | 'mage' | 'elemental' | 'orc' | 'wolf' | 'troll';
export type SpellId = 'fireball' | 'stoneSkin' | 'lightning' | 'haste' | 'summon';
export type UpgradeId = 'blades' | 'armor' | 'longbow';
/** 0 = pelaaja, 1 = örkit */
export type Side = 0 | 1;
export type Resource = 'gold' | 'hammers' | 'food' | 'mana';
export type Cost = Partial<Record<Resource, number>>;
/** Keruu: rakennus kerää ruutujen tuoton säteeltään (all = ruoka ja hakut, food tai hammers), kertoimella mult. */
interface Gather { radius: number; kind: 'all' | 'food' | 'hammers'; mult: number }
/**
 * unit, every ja cap: rakennus tuottaa joukkoa itsestään every sekunnin välein, kunnes sillä on cap elossa.
 * hp on osumapisteinä kuten Kingdomsissa. stats: puolustus ja (ampuvilla) kaukohyökkäys, range metreinä.
 */
interface BuildingDef { name: string; icon: string; info: string; cost: Cost; hp: number; time: number; stats: Stats; range?: number; unit?: UnitType; every?: number; cap?: number; income?: number; gather?: Gather }
/** Kingdoms of Magicin tilastot (stats) ja yksi nappula = figs hahmoa. range ja speed metreinä ja m/s. */
interface UnitDef { name: string; plural: string; icon: string; kom: string; stats: Stats; figs: number; range: number; speed: number; cost: Cost; reward: number }
export interface Commander extends Vec2 { hp: number; down: boolean; cd?: number }
/** Bottivastustaja: kulkee kartalla, rakennuttaa, käskee joukkojaan ja taistelee itsekin. */
export interface Warlord extends Commander { gold: number; built: number; attacks: number; force: number; think: number; back: number; until: number; goal: Vec2; site: Vec2 | null; order: Order }
export interface Building extends Vec2 { id: number; type: BuildingType; side: Side; hp: number; left: number; train: number; cd?: number }
/** guard = kohteen vartija (hirviöleiri), ei kuulu Gorakin armeijaan. */
export interface Unit extends Vec2 { id: number; type: UnitType; side: Side; hp: number; home: number; cd?: number; guard?: number; expires?: number }
/** guard = seuraa johtajaa, home = puolustaa linnaa, attack = lähin vihollisen rakennus, move = annettu paikka */
export type Order = { type: 'guard' | 'home' | 'attack' } | ({ type: 'move' } & Vec2);
/** Kasvaa, kun maaston luku paranee: vanhempien tallennusten maasto luetaan uudelleen. 3 = korkeuserot mukaan. */
export const TERRAIN_VERSION = 3;
export const PLAYER_UNITS = ['sword', 'archer', 'rider', 'mage'] as const;
export type PlayerUnit = (typeof PLAYER_UNITS)[number];
/** Rakennukset, jotka komentaja voi rakennuttaa linnan jälkeen. */
export const PLAYER_BUILDINGS: BuildingType[] = ['village', 'farm', 'lumber', 'barracks', 'range', 'stable', 'mages', 'smithy', 'mine', 'tower'];
export interface CampaignState {
  terrain?: number;
  v: 2; center: GeoCoordinate; size: number; cells: string; time: number; phase: 'setup' | 'play' | 'won' | 'lost';
  /** Korkeusluokat ruuduittain (0 tasainen, 1 kukkula, 2 vuori) merkkijonona kuten cells. */
  relief?: string;
  /** Miksi peli päättyi (näytetään loppuruudussa). */
  reason?: string;
  gold: number; hammers: number; food: number; mana: number;
  rangeLevel: number; commander: Commander; warlord: Warlord; buildings: Building[]; units: Unit[];
  orders: Record<PlayerUnit, Order>; nextId: number; kills: number;
  scenario: ScenarioId; sites: Site[];
  /** Taikojen latausajat (s). */
  spellCd: Partial<Record<SpellId, number>>;
  /** Komentajan kokemus: kävely, taistelut, valtaukset. Taso avaa taikoja ja vahvistaa komentajaa. */
  xp: number;
  /** Kävelty matka (m) ja viimeisin kohta, josta matka laskettiin (GPS-värinä ei kerrytä matkaa). */
  walked: number; trail: Vec2 | null;
  castleLevel: number;
  upgrades: Partial<Record<UpgradeId, boolean>>;
  /** Voimassa olevat taikavaikutukset: päättymisaika pelin kellona. */
  buffs: { stone?: number; haste?: number };
}
type Attacker = Vec2 & { side: Side };
/** Käyttöliittymän efekti: hit = osuma (n vahinkoa), block = torjunta, die = kaatui, spell, build, level, capture, treasure. */
export interface Fx { kind: 'hit' | 'block' | 'die' | 'spell' | 'build' | 'level' | 'capture' | 'treasure' | 'shot'; x: number; y: number; side: Side; n?: number; r?: number; spell?: SpellId; ranged?: boolean; big?: boolean }
type Target = Unit | Building | Commander;

export const RESOURCES: Record<Resource, { icon: string; name: string }> = {
  gold: { icon: '💰', name: 'kulta' }, hammers: { icon: '🔨', name: 'hakut' }, food: { icon: '🌾', name: 'ruoka' }, mana: { icon: '🔮', name: 'mana' },
};
export const costText = (c: Cost) => (Object.keys(c) as Resource[]).filter((k) => c[k]).map((k) => `${c[k]} ${RESOURCES[k].icon}`).join(' ');

const shooter = (ranged: number, hits: number, def: number, armor: number): Stats => ({ atk: 0, def, armor, ranged, hits });
export const BUILDINGS: Record<BuildingType, BuildingDef> = {
  castle: { name: 'Linna', icon: '🏰', info: 'kerää ruokaa ja hakkuja ympäriltään, tuottaa kultaa ja ampuu', cost: {}, hp: 60, time: 8, stats: shooter(1, 3, 3, 2), range: 60, income: 1.5, gather: { radius: 60, kind: 'all', mult: 1 } },
  village: { name: 'Kylä', icon: '🏘️', info: 'vain komentaja voi perustaa paikan päällä: kerää ympäriltään ja laajentaa aluetta', cost: { gold: 60, hammers: 40 }, hp: 15, time: 12, stats: { atk: 0, def: 1 }, income: 0.5, gather: { radius: 50, kind: 'all', mult: 1 } },
  smithy: { name: 'Paja', icon: '⚒️', info: 'avaa joukkojen päivitykset', cost: { gold: 80, hammers: 80 }, hp: 12, time: 14, stats: { atk: 0, def: 1 } },
  farm: { name: 'Maatila', icon: '🌾', info: 'kerää ruokaa pelloilta ja vedestä', cost: { gold: 30, hammers: 20 }, hp: 8, time: 10, stats: { atk: 0, def: 1 }, gather: { radius: 45, kind: 'food', mult: 1.5 } },
  lumber: { name: 'Puunhakkuu', icon: '🪓', info: 'kerää hakkuja metsästä, kukkuloilta ja vuorilta', cost: { gold: 40, food: 10 }, hp: 8, time: 10, stats: { atk: 0, def: 1 }, gather: { radius: 45, kind: 'hammers', mult: 1.5 } },
  mine: { name: 'Kultakaivos', icon: '⛏️', info: 'kultaa: enemmän kukkulalla, vuorella ja kultasuonella', cost: { gold: 50, hammers: 60 }, hp: 10, time: 12, stats: { atk: 0, def: 2, armor: 1 }, income: 1 },
  barracks: { name: 'Kasarmi', icon: '⛺', info: 'tuottaa miekkamiehiä', cost: { gold: 60, hammers: 50 }, hp: 15, time: 12, stats: { atk: 0, def: 1 }, unit: 'sword', every: 12, cap: 6 },
  range: { name: 'Ampumarata', icon: '🎯', info: 'tuottaa jousimiehiä', cost: { gold: 70, hammers: 60 }, hp: 12, time: 14, stats: { atk: 0, def: 1 }, unit: 'archer', every: 15, cap: 5 },
  stable: { name: 'Ratsutalli', icon: '🐴', info: 'tuottaa nopeita ratsureita', cost: { gold: 90, hammers: 70 }, hp: 15, time: 16, stats: { atk: 0, def: 1 }, unit: 'rider', every: 18, cap: 4 },
  mages: { name: 'Velhotorni', icon: '🔮', info: 'tuottaa taistelumaageja (tarvitsevat manaa)', cost: { gold: 110, hammers: 90 }, hp: 12, time: 20, stats: { atk: 0, def: 1, resist: 2 }, unit: 'mage', every: 25, cap: 3 },
  tower: { name: 'Vartiotorni', icon: '🗼', info: 'ampuu lähestyviä, näkee kauas kukkulalta', cost: { gold: 50, hammers: 60 }, hp: 15, time: 12, stats: shooter(1, 2, 2, 1), range: 90 },
  fortress: { name: 'Örkkilinnake', icon: '🌋', info: 'tuhoa tämä, niin voitat', cost: {}, hp: 70, time: 0, stats: shooter(1, 3, 3, 2), range: 55 },
  camp: { name: 'Örkkileiri', icon: '🛖', info: 'tuottaa örkkisotureita', cost: { gold: 100 }, hp: 12, time: 14, stats: { atk: 0, def: 1 }, unit: 'orc', every: 15, cap: 5 },
  kennel: { name: 'Susitarha', icon: '🦴', info: 'tuottaa susiratsastajia', cost: { gold: 140 }, hp: 12, time: 16, stats: { atk: 0, def: 1 }, unit: 'wolf', every: 18, cap: 4 },
  cave: { name: 'Ogreluola', icon: '🪨', info: 'tuottaa ogreja', cost: { gold: 220 }, hp: 18, time: 22, stats: { atk: 0, def: 2, armor: 1 }, unit: 'troll', every: 45, cap: 2 },
  totem: { name: 'Luutotemi', icon: '💀', info: 'ampuu lähestyviä', cost: { gold: 90 }, hp: 12, time: 14, stats: shooter(1, 2, 2, 1), range: 80 },
};
/** Tilastot Kingdoms of Magicin data.js:stä (kom = Kingdomsin yksikkö). */
export const UNITS: Record<UnitType, UnitDef> = {
  sword: { name: 'Miekkamies', plural: 'Miekkamiehet', icon: '🗡️', kom: 'Heavy Infantry', stats: { atk: 2, def: 2, armor: 1, hits: 1, hp: 1, sb: { per: 3, atk: 1, def: 1 } }, figs: 3, range: 9, speed: 2.6, cost: { food: 10, gold: 5 }, reward: 8 },
  archer: { name: 'Jousimies', plural: 'Jousimiehet', icon: '🏹', kom: 'Archer', stats: { atk: 1, def: 0, ranged: 1, hits: 1, hp: 1 }, figs: 3, range: 45, speed: 2.6, cost: { food: 8, gold: 5 }, reward: 8 },
  rider: { name: 'Ratsuri', plural: 'Ratsurit', icon: '🐎', kom: 'Horseman', stats: { atk: 1, def: 1, hits: 1, hp: 1, horse: true, sb: { per: 3, atk: 1 } }, figs: 3, range: 10, speed: 5, cost: { food: 14, gold: 8 }, reward: 12 },
  mage: { name: 'Taistelumaagi', plural: 'Taistelumaagit', icon: '🧙', kom: 'Battlemage', stats: { atk: 0, def: 0, sp: 1, hits: 2, hp: 1, resist: 1 }, figs: 2, range: 40, speed: 2.3, cost: { food: 6, mana: 8 }, reward: 15 },
  elemental: { name: 'Maaelementaali', plural: 'Maaelementaalit', icon: '🗿', kom: 'Earth Elemental', stats: { atk: 2, def: 5, armor: 2, hits: 1, hp: 2 }, figs: 3, range: 10, speed: 2.2, cost: {}, reward: 0 },
  orc: { name: 'Örkkisoturi', plural: 'Örkkisoturit', icon: '👹', kom: 'Orc Warrior', stats: { atk: 2, def: 1, armor: 1, hits: 1, hp: 1, sb: { per: 3, atk: 1, def: 1 } }, figs: 3, range: 9, speed: 2.4, cost: {}, reward: 8 },
  wolf: { name: 'Susiratsastaja', plural: 'Susiratsastajat', icon: '🐺', kom: 'Wolf Rider', stats: { atk: 3, def: 1, hits: 2, hp: 1, horse: true }, figs: 3, range: 9, speed: 4.6, cost: {}, reward: 8 },
  troll: { name: 'Ogre', plural: 'Ogret', icon: '🐗', kom: 'Ogre', stats: { atk: 5, def: 2, armor: 2, hits: 2, dmg: 2, hp: 4 }, figs: 1, range: 11, speed: 1.8, cost: {}, reward: 30 },
};
export const COMMANDER: Stats & { hp: number; range: number; regen: number } = { atk: 2, def: 2, armor: 1, hits: 2, hp: 12, range: 10, regen: 1 / 15 };
export const WARLORD = { name: 'Gorak', title: 'örkkipäällikkö', icon: '👺', stats: { atk: 3, def: 3, armor: 2, hits: 3, hp: 20 } as Stats, hp: 20, range: 11, speed: 2.8, regen: 1 / 12, away: 60, reward: 80, gold: 150, income: 2.6, buildRange: 25, attackTime: 110, pause: 70 };
/**
 * Komentajan taiat Kingdoms of Magicista. level = komentajan taso, jolla taika aukeaa.
 * range = kantama komentajasta (0 = komentajan ympärille), radius = vaikutusalue, time = kesto.
 */
interface SpellDef { name: string; icon: string; school: string; info: string; level: number; mana: number; cooldown: number; range: number; radius: number; time?: number }
export const SPELLS: Record<SpellId, SpellDef> = {
  fireball: { name: 'Tulipallo', icon: '☄️', school: 'Tuli', info: 'taikaisku jokaiseen viholliseen alueella', level: 1, mana: 20, cooldown: 20, range: 70, radius: 22 },
  stoneSkin: { name: 'Kivinahka', icon: '🪨', school: 'Maa', info: '+1 panssari lähellä oleville joukoille 30 s', level: 1, mana: 15, cooldown: 40, range: 0, radius: 40, time: 30 },
  lightning: { name: 'Salama', icon: '⚡', school: 'Ilma', info: 'iskee kahteen viholliseen, panssari ei auta', level: 2, mana: 12, cooldown: 12, range: 80, radius: 18 },
  haste: { name: 'Kiire', icon: '💨', school: 'Ilma', info: 'lähellä olevat joukot liikkuvat 50 % nopeammin 20 s', level: 3, mana: 15, cooldown: 45, range: 0, radius: 40, time: 20 },
  summon: { name: 'Maaelementaali', icon: '🗿', school: 'Maa', info: 'kutsuu maaelementaalin taistelemaan 90 s', level: 4, mana: 35, cooldown: 90, range: 0, radius: 0, time: 90 },
};
export const SPELL_IDS = Object.keys(SPELLS) as SpellId[];
/** Vanha nimi: tulipallo. */
export const FIREBALL = SPELLS.fireball;
/** Pajan päivitykset (Kingdomsin joukkopäivitysten tapaan). */
export const UPGRADES: Record<UpgradeId, { name: string; icon: string; info: string; cost: Cost }> = {
  blades: { name: 'Taotut terät', icon: '⚔️', info: '+1 hyökkäys miekkamiehille ja ratsureille', cost: { gold: 100, hammers: 120 } },
  armor: { name: 'Haarniskat', icon: '🛡️', info: '+1 panssari kaikille omille joukoille', cost: { gold: 120, hammers: 150 } },
  longbow: { name: 'Pitkäjouset', icon: '🏹', info: '+1 kaukohyökkäys jousimiehille (osuvat helpommin)', cost: { gold: 100, hammers: 100 } },
};
export const UPGRADE_IDS = Object.keys(UPGRADES) as UpgradeId[];
/** Linnan tasot: hinta seuraavaan tasoon, kestävyyskerroin, lisätulo ja keruusäteen kasvu. */
export const CASTLE_LEVELS = [
  { name: 'Linna', cost: {} as Cost, hp: 1, income: 0, radius: 0 },
  { name: 'Linnoitus', cost: { gold: 150, hammers: 150 } as Cost, hp: 1.5, income: 1, radius: 15 },
  { name: 'Kuninkaanlinna', cost: { gold: 250, hammers: 250, mana: 20 } as Cost, hp: 2, income: 2, radius: 30 },
];
/** Kokemusrajat tasoille 1–6. Kävely 10 m = 1 kokemus. */
export const XP_LEVELS = [0, 60, 160, 320, 550, 850];
/** Komentajan läsnäolo: omat joukot tämän säteen sisällä saavat +1 hyökkäys ja +1 puolustus (samoin Gorakin joukot). */
export const AURA = { range: 35, atk: 1, def: 1 };
/** Järjestys, jossa Gorak rakennuttaa. */
const WARLORD_PLAN: BuildingType[] = ['camp', 'kennel', 'totem', 'camp', 'cave', 'totem', 'kennel', 'camp', 'cave'];
export const RULES = {
  start: { gold: 200, hammers: 120, food: 60, mana: 10 } as Record<Resource, number>,
  /** Linnan perustuotto sekunnissa maastosta riippumatta, jotta peli toimii myös avomaalla. */
  base: { hammers: 0.4, food: 0.4, mana: 0.05 },
  spacing: 25, sight: 55, maxMines: 3,
  buildRange: [60, 100, 150, 220], rangeCost: [{ gold: 120 }, { gold: 160, hammers: 100 }, { gold: 250, hammers: 180, mana: 30 }] as Cost[], firstAttack: 150, reviveRange: 35,
  /** Kohteen valtaus: sekunteja yksin kohteen lähellä. */
  captureTime: 8, captureRange: 30, treasureRange: 15,
  treasure: { gold: 120, hammers: 60, mana: 25 } as Cost,
  siteIncome: { mana: 0.4, gold: 1, mineOnVein: 2, warlord: 1.2 },
  /** Kylä: komentajan on oltava näin lähellä, ja kylät vähintään näin kaukana toisistaan ja linnasta. */
  villageAt: 20, villageGap: 110,
  /** Muut rakennukset vain linnan tai kylän lähelle. */
  territory: 90,
  /** Kävely: matka lasketaan vasta, kun komentaja on siirtynyt näin paljon (GPS-värinä), ja hyppyjä ei lasketa. */
  trailStep: 8, trailJump: 60,
  /** Kävely kerryttää manaa: 1 mana / näin monta metriä. */
  manaPerMeters: 20,
};

const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

const isBuilding = (t: Target): t is Building => 'type' in t && t.type in BUILDINGS;
const isUnit = (t: Target): t is Unit => 'type' in t && t.type in UNITS;

export function newGame(center: GeoCoordinate, size: number, cells: Uint8Array, relief?: Uint8Array, scenario: ScenarioId = 'mixed'): CampaignState {
  const guard = (): Order => ({ type: 'guard' });
  return {
    v: 2, terrain: TERRAIN_VERSION, center, size, cells: cells.join(''), relief: relief?.join(''), time: 0, phase: 'setup', ...RULES.start, rangeLevel: 0,
    commander: { x: 0, y: 0, hp: COMMANDER.hp, down: false },
    warlord: { x: 0, y: 0, hp: WARLORD.hp, down: true, gold: WARLORD.gold, built: 0, attacks: 0, force: 0, think: 0, back: 0, until: RULES.firstAttack, goal: { x: 0, y: 0 }, site: null, order: guard() },
    buildings: [], units: [], orders: { sword: guard(), archer: guard(), rider: guard(), mage: guard() }, nextId: 1, kills: 0,
    scenario, sites: [], spellCd: {}, xp: 0, walked: 0, trail: null, castleLevel: 1, upgrades: {}, buffs: {},
  };
}

/** Vanhemman tallennuksen puuttuvat kentät. */
function migrate(s: CampaignState): CampaignState {
  const r = s as Partial<CampaignState> & CampaignState;
  r.hammers ??= RULES.start.hammers;
  r.food ??= RULES.start.food;
  r.mana ??= RULES.start.mana;
  r.scenario ??= 'mixed';
  r.sites ??= [];
  if (typeof r.spellCd !== 'object' || !r.spellCd) r.spellCd = {};
  r.xp ??= 0;
  r.walked ??= 0;
  r.trail ??= null;
  r.castleLevel ??= 1;
  r.upgrades ??= {};
  r.buffs ??= {};
  return r;
}

export class Game {
  readonly grid: Grid;
  /** Viestit käyttöliittymälle. */
  events: string[] = [];
  /** Laukaukset viime askeleelta, vain piirtoa varten. */
  shots: { a: Vec2; b: Vec2; side: Side; magic?: boolean; melee?: boolean }[] = [];
  /** Efektit ja äänet käyttöliittymälle: osumat, torjunnat, kaatumiset, taiat, valmistuneet rakennukset. */
  fx: Fx[] = [];
  private fields = new Map<number, Float32Array>();
  private regions: Int32Array | null = null;
  private yields: { food: number; hammers: number } | null = null;
  private yieldKey = '';
  private siteClock = 0;

  constructor(readonly s: CampaignState, private readonly random: () => number = Math.random) {
    migrate(s);
    this.grid = new Grid(s.size, Uint8Array.from(s.cells, Number), s.relief ? Uint8Array.from(s.relief, Number) : undefined);
  }

  get buildRange() { return RULES.buildRange[this.s.rangeLevel]; }
  /** Komentajan taso 1–6 kokemuksesta. */
  get level() { let l = 0; while (l < XP_LEVELS.length && this.s.xp >= XP_LEVELS[l]) l++; return l; }
  get nextLevelXp(): number | null { return XP_LEVELS[this.level] ?? null; }
  /** Spell power kuten Kingdomsissa: taso + 1. */
  get spellPower() { return this.level + 1; }
  get commanderMaxHp() { return COMMANDER.hp + 2 * (this.level - 1); }
  maxHpOf(b: Building): number { return BUILDINGS[b.type].hp * (b.type === 'castle' ? CASTLE_LEVELS[this.s.castleLevel - 1].hp : 1); }
  get villages() { return this.s.buildings.filter(b => b.type === 'village' && b.side === 0); }
  get castle() { return this.s.buildings.find(b => b.type === 'castle'); }
  get fortress() { return this.s.buildings.find(b => b.type === 'fortress'); }
  get over() { return this.s.phase === 'won' || this.s.phase === 'lost'; }
  army(type?: UnitType) { return this.s.units.filter(u => u.side === 0 && (!type || u.type === type)); }
  /** Gorakin armeija: örkit ilman vartijoita. */
  horde() { return this.s.units.filter(u => u.side === 1 && u.guard === undefined); }
  producedBy(b: Building) { return this.s.units.filter(u => u.home === b.id).length; }

  canAfford(c: Cost): boolean { return (Object.keys(c) as Resource[]).every((k) => this.s[k] >= (c[k] ?? 0)); }
  missing(c: Cost): string | null {
    const k = (Object.keys(c) as Resource[]).find((r) => this.s[r] < (c[r] ?? 0));
    return k ? `${RESOURCES[k].name[0].toUpperCase()}${RESOURCES[k].name.slice(1)} ei riitä (${costText(c)})` : null;
  }
  private pay(c: Cost): void { for (const k of Object.keys(c) as Resource[]) this.s[k] -= c[k] ?? 0; }

  /** Kullan tulo sekunnissa: rakennukset ja vallatut kohteet. */
  get income(): number {
    let sum = 0;
    for (const b of this.s.buildings) {
      if (b.side !== 0 || b.left > 0) continue;
      sum += BUILDINGS[b.type].income ?? 0;
      if (b.type === 'castle') sum += CASTLE_LEVELS[this.s.castleLevel - 1].income;
      if (b.type === 'mine') {
        sum += this.grid.level(b);
        if (this.s.sites.some(x => x.kind === 'gold' && x.owner === 0 && dist(x, b) < RULES.captureRange)) sum += RULES.siteIncome.mineOnVein;
      }
    }
    for (const x of this.s.sites) if (x.owner === 0 && x.kind === 'gold') sum += RULES.siteIncome.gold;
    return sum;
  }

  /** Ruuan ja hakkujen tuotto sekunnissa: oman keruualueen ruudut (jokainen ruutu kerran, paras kerroin). */
  get gathering(): { food: number; hammers: number; mana: number } {
    const s = this.s, done = s.buildings.filter(b => b.side === 0 && b.left <= 0 && BUILDINGS[b.type].gather);
    const key = done.map(b => b.id).join(',') + `/${s.castleLevel}`;
    if (!this.yields || key !== this.yieldKey) {
      const g = this.grid, food = new Float32Array(g.cells.length), hammers = new Float32Array(g.cells.length);
      for (const b of done) {
        const { kind, mult } = BUILDINGS[b.type].gather!;
        const radius = BUILDINGS[b.type].gather!.radius + (b.type === 'castle' ? CASTLE_LEVELS[s.castleLevel - 1].radius : 0), r = Math.ceil(radius / 10);
        const c = g.index(b), cx = c % g.n, cy = Math.floor(c / g.n);
        for (let y = Math.max(0, cy - r); y <= Math.min(g.n - 1, cy + r); y++) for (let x = Math.max(0, cx - r); x <= Math.min(g.n - 1, cx + r); x++) {
          const i = y * g.n + x;
          if (dist(g.center(i), b) > radius) continue;
          if (kind !== 'hammers') food[i] = Math.max(food[i], mult);
          if (kind !== 'food') hammers[i] = Math.max(hammers[i], mult);
        }
      }
      let f = 0, h = 0;
      for (let i = 0; i < g.cells.length; i++) {
        const t = TERRAIN[g.cells[i]];
        f += food[i] * t.food;
        h += hammers[i] * (t.hammers + RELIEF_INFO[g.relief[i]].hammers);
      }
      this.yields = { food: f / 60, hammers: h / 60 };
      this.yieldKey = key;
    }
    const base = this.castle && this.castle.left <= 0 ? RULES.base : { food: 0, hammers: 0, mana: 0 };
    const mana = s.sites.filter(x => x.kind === 'mana' && x.owner === 0).length * RULES.siteIncome.mana;
    return { food: this.yields.food + base.food, hammers: this.yields.hammers + base.hammers, mana: mana + base.mana };
  }

  /** Mitä ruutu tuottaa minuutissa keruualueella. */
  cellYield(p: Vec2): { food: number; hammers: number } {
    const t = this.grid.info(p);
    return { food: t.food, hammers: t.hammers + RELIEF_INFO[this.grid.level(p)].hammers };
  }

  /**
   * Komentajan uusi sijainti. Kävely kerryttää kokemusta ja manaa: matka lasketaan vasta, kun komentaja on
   * siirtynyt trailStep metriä edellisestä kohdasta, joten paikallaan GPS:n värinä ei kerrytä mitään.
   */
  moveCommander(p: Vec2): void {
    const s = this.s, h = this.grid.size / 2, c = s.commander;
    c.x = Math.max(-h, Math.min(h, p.x));
    c.y = Math.max(-h, Math.min(h, p.y));
    if (s.phase !== 'play' || c.down) { s.trail = { x: c.x, y: c.y }; return; }
    const from = s.trail ?? { x: c.x, y: c.y }, d = dist(from, c);
    if (d < RULES.trailStep) { s.trail = from; return; }
    s.trail = { x: c.x, y: c.y };
    if (d > RULES.trailJump) return;
    s.walked += d;
    s.mana += d / RULES.manaPerMeters;
    this.gainXp(d / 10);
  }

  gainXp(amount: number): void {
    const before = this.level;
    this.s.xp += amount;
    if (this.level > before) {
      this.s.commander.hp = Math.min(this.commanderMaxHp, this.s.commander.hp + 4);
      const spells = SPELL_IDS.filter(id => SPELLS[id].level === this.level).map(id => SPELLS[id].name);
      this.events.push(`⭐ Komentaja nousi tasolle ${this.level}${spells.length ? `: uusi taika ${spells.join(', ')}` : ''}`);
      this.fx.push({ kind: 'level', x: this.s.commander.x, y: this.s.commander.y, side: 0 });
    }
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
    if (type === 'village') {
      if (away > RULES.villageAt) return `Kylän voi perustaa vain komentaja paikan päällä (olet ${Math.round(away)} m päässä)`;
      const near = s.buildings.find(b => b.side === 0 && (b.type === 'castle' || b.type === 'village') && dist(b, p) < RULES.villageGap);
      if (near) return `Liian lähellä: ${BUILDINGS[near.type].name.toLowerCase()} on ${Math.round(dist(near, p))} m päässä (vähintään ${RULES.villageGap} m)`;
    } else if (type !== 'castle' && !s.buildings.some(b => b.side === 0 && (b.type === 'castle' || b.type === 'village') && dist(b, p) <= RULES.territory)) {
      return `Alueesi ulkopuolella: rakenna enintään ${RULES.territory} m päähän linnasta tai kylästä, tai perusta ensin kylä`;
    }
    if (type === 'smithy' && s.buildings.some(b => b.type === 'smithy' && b.side === 0)) return 'Sinulla on jo paja';
    if (type === 'mine' && s.buildings.filter(b => b.type === 'mine').length >= RULES.maxMines) return `Kaivoksia voi olla enintään ${RULES.maxMines}`;
    return this.missing(d.cost);
  }

  build(type: BuildingType, p: Vec2): string | null {
    const why = this.whyNotBuild(type, p);
    if (why) return why;
    this.pay(BUILDINGS[type].cost);
    this.addBuilding(type, 0, p);
    this.fx.push({ kind: 'build', x: p.x, y: p.y, side: 0 });
    if (type === 'castle') this.start(p);
    if (type === 'village') this.gainXp(25);
    return null;
  }

  addBuilding(type: BuildingType, side: Side, p: Vec2): Building {
    const d = BUILDINGS[type];
    const b: Building = { id: this.s.nextId++, type, side, x: p.x, y: p.y, hp: d.time ? d.hp * 0.2 : d.hp, left: d.time, train: 0 };
    if (type === 'castle') b.hp *= CASTLE_LEVELS[this.s.castleLevel - 1].hp;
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
    this.placeScenario(castle, home);
  }

  /** Skenaarion kohteet linnan ja linnakkeen väliin, vartijat hirviöleireihin. */
  private placeScenario(castle: Vec2, fortress: Vec2): void {
    const s = this.s;
    s.sites = placeSites(this.grid, s.scenario, castle, fortress, (p) => this.reachable(castle, p), this.random, s.nextId);
    s.nextId += s.sites.length;
    for (const site of s.sites) {
      for (let k = 0; k < site.guards; k++) {
        const type: UnitType = site.guards >= 4 && k === 0 ? 'troll' : k % 3 === 2 ? 'wolf' : 'orc';
        this.spawn(type, 1, site).guard = site.id;
      }
    }
    if (s.sites.length) this.events.push(`${SCENARIOS[s.scenario].name}: ${s.sites.length} kohdetta pelaajien välissä`);
  }

  whyNotUpgrade(): string | null {
    const cost = RULES.rangeCost[this.s.rangeLevel];
    if (this.over) return 'Peli on päättynyt';
    if (cost === undefined) return 'Käskyn kantama on jo suurin mahdollinen';
    if (!this.castle || this.castle.left > 0) return 'Rakenna ensin linna';
    return this.missing(cost);
  }
  upgradeRange(): string | null {
    const why = this.whyNotUpgrade();
    if (why) return why;
    this.pay(RULES.rangeCost[this.s.rangeLevel++]);
    return null;
  }

  whyNotCastleUp(): string | null {
    const next = CASTLE_LEVELS[this.s.castleLevel];
    if (this.over) return 'Peli on päättynyt';
    if (!next) return 'Linna on jo korkeimmalla tasolla';
    if (!this.castle || this.castle.left > 0) return 'Rakenna ensin linna';
    return this.missing(next.cost);
  }
  /** Linnan taso: kestävyys, tulo ja keruusäde kasvavat. */
  castleUp(): string | null {
    const why = this.whyNotCastleUp();
    if (why) return why;
    const next = CASTLE_LEVELS[this.s.castleLevel], c = this.castle!;
    this.pay(next.cost);
    const before = this.maxHpOf(c);
    this.s.castleLevel++;
    c.hp += this.maxHpOf(c) - before;
    this.events.push(`🏰 ${next.name} valmis`);
    this.fx.push({ kind: 'build', x: c.x, y: c.y, side: 0 });
    return null;
  }

  whyNotUpgradeTroops(id: UpgradeId): string | null {
    if (this.over) return 'Peli on päättynyt';
    if (this.s.upgrades[id]) return 'Tehty';
    if (!this.s.buildings.some(b => b.type === 'smithy' && b.side === 0 && b.left <= 0)) return 'Rakenna ensin paja';
    return this.missing(UPGRADES[id].cost);
  }
  upgradeTroops(id: UpgradeId): string | null {
    const why = this.whyNotUpgradeTroops(id);
    if (why) return why;
    this.pay(UPGRADES[id].cost);
    this.s.upgrades[id] = true;
    this.events.push(`${UPGRADES[id].icon} ${UPGRADES[id].name}: ${UPGRADES[id].info}`);
    return null;
  }

  /** Komentajan taika. Palauttaa syyn, miksi ei voi taikoa, tai null. */
  whyNotCast(id: SpellId = 'fireball', p?: Vec2): string | null {
    const s = this.s, d = SPELLS[id];
    if (this.over) return 'Peli on päättynyt';
    if (s.phase !== 'play') return 'Perusta ensin linna';
    if (s.commander.down) return 'Komentaja on kaatunut.';
    if (this.level < d.level) return `Aukeaa komentajan tasolla ${d.level}`;
    if ((s.spellCd[id] ?? 0) > 0) return `Latautuu vielä ${Math.ceil(s.spellCd[id]!)} s`;
    if (s.mana < d.mana) return `Mana ei riitä (${d.mana} 🔮)`;
    if (p && d.range && dist(p, s.commander) > d.range) return `Liian kaukana: taika kantaa ${d.range} m`;
    return null;
  }
  /** Vanha nimi tulipallolle. */
  castFireball(p: Vec2): string | null { return this.cast('fireball', p); }

  /** Taikoo: kohde p tarvitaan taioille, joilla on kantama. Taikaiskut Kingdomsin säännöillä (spell power). */
  cast(id: SpellId, p?: Vec2): string | null {
    const s = this.s, d = SPELLS[id], c = s.commander;
    const at = d.range ? p : { x: c.x, y: c.y };
    if (!at) return 'Valitse kohde';
    const why = this.whyNotCast(id, at);
    if (why) return why;
    s.mana -= d.mana;
    s.spellCd[id] = d.cooldown;
    const caster: Stats = { atk: 0, def: 0, sp: this.spellPower, hits: 1 };
    const foes = () => s.units.filter(u => u.side === 1 && u.hp > 0 && dist(u, at) < d.radius);
    let text = '';
    switch (id) {
      case 'fireball': {
        const hit = foes();
        for (const u of hit) this.damage(u, strike(caster, this.statsOf(u), this.random).damage);
        const w = s.warlord;
        if (!w.down && dist(w, at) < d.radius) this.damage(w, strike(caster, WARLORD.stats, this.random).damage);
        text = `osui ${hit.length} viholliseen`;
        break;
      }
      case 'lightning': {
        const targets: Target[] = foes().sort((a, b) => dist(a, at) - dist(b, at)).slice(0, 2);
        const w = s.warlord;
        if (!w.down && dist(w, at) < d.radius) targets.unshift(w);
        for (const t of targets.slice(0, 2)) {
          const st = t === w ? WARLORD.stats : this.statsOf(t as Unit);
          this.damage(t, strike({ ...caster, hits: 1 + Math.min(2, st.armor ?? 0) }, st, this.random).damage);
          this.shots.push({ a: { x: c.x, y: c.y }, b: { x: t.x, y: t.y }, side: 0, magic: true });
        }
        text = `iski ${Math.min(2, targets.length)} viholliseen`;
        break;
      }
      case 'stoneSkin': s.buffs.stone = s.time + d.time!; text = 'joukot kestävät paremmin'; break;
      case 'haste': s.buffs.haste = s.time + d.time!; text = 'joukot liikkuvat nopeammin'; break;
      case 'summon': {
        const u = this.spawn('elemental', 0, c);
        u.expires = s.time + d.time!;
        text = 'maaelementaali nousi maasta';
        break;
      }
    }
    this.shots.push({ a: { x: c.x, y: c.y }, b: { x: at.x, y: at.y }, side: 0, magic: true });
    this.fx.push({ kind: 'spell', spell: id, x: at.x, y: at.y, side: 0, r: d.radius });
    this.events.push(`${d.icon} ${d.name}: ${text}`);
    return null;
  }

  /** Yksikön tilastot päivitysten ja taikojen kanssa. */
  statsOf(u: Unit): Stats {
    const base = UNITS[u.type].stats;
    if (u.side !== 0) return base;
    const up = this.s.upgrades, stone = (this.s.buffs.stone ?? 0) > this.s.time;
    if (!up.blades && !up.armor && !up.longbow && !stone) return base;
    return {
      ...base,
      atk: base.atk + (up.blades && (u.type === 'sword' || u.type === 'rider') ? 1 : 0),
      armor: (base.armor ?? 0) + (up.armor ? 1 : 0) + (stone ? 1 : 0),
      ranged: base.ranged ? base.ranged + (up.longbow ? 1 : 0) : base.ranged,
    };
  }

  /** Käsky yhdelle joukkolajille tai kaikille. */
  command(order: Order, who: PlayerUnit | 'all' = 'all'): void {
    for (const type of who === 'all' ? PLAYER_UNITS : [who]) this.s.orders[type] = order;
  }

  spawn(type: UnitType, side: Side, near: Vec2, home = 0): Unit {
    const g = this.grid, nb = g.neighbours(g.nearestPassable(g.index(near)), []);
    const c = nb.length ? g.center(nb[Math.floor(this.random() * nb.length)]) : near;
    const u: Unit = { id: this.s.nextId++, type, side, x: c.x + (this.random() - 0.5) * 6, y: c.y + (this.random() - 0.5) * 6, hp: maxHp(type), home };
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
    const of = (p: Vec2) => this.regions![g.nearestPassable(g.index(p))];
    return of(a) === of(b);
  }

  tick(dt: number): void {
    const s = this.s;
    this.shots = [];
    if (s.phase !== 'play') return;
    s.time += dt;
    for (const id of Object.keys(s.spellCd) as SpellId[]) s.spellCd[id] = Math.max(0, (s.spellCd[id] ?? 0) - dt);
    if (this.fx.length > 300) this.fx.splice(0, this.fx.length - 300);
    for (const u of s.units) if (u.expires !== undefined && s.time >= u.expires) { u.hp = 0; u.expires = undefined; this.fx.push({ kind: 'die', x: u.x, y: u.y, side: u.side }); }
    this.economy(dt);
    this.sitesTick(dt);
    this.commanderTick(dt);
    this.warlordTick(dt);
    for (const b of s.buildings) this.buildingTick(b, dt);
    for (const u of s.units) if (u.hp > 0) this.unitTick(u, dt);
    this.cleanup();
  }

  private economy(dt: number): void {
    const s = this.s, gather = this.gathering;
    s.gold += this.income * dt;
    s.food += gather.food * dt;
    s.hammers += gather.hammers * dt;
    s.mana += gather.mana * dt;
    for (const b of s.buildings) {
      const d = BUILDINGS[b.type];
      if (b.left > 0) {
        b.left -= dt;
        b.hp = Math.min(d.hp, b.hp + d.hp * 0.8 * dt / d.time);
        if (b.left <= 0 && b.side === 0) { this.events.push(`${d.name} on valmis`); this.fx.push({ kind: 'build', x: b.x, y: b.y, side: 0 }); }
      } else if (d.unit && this.producedBy(b) < d.cap!) {
        // Pelaajan joukot maksavat ruokaa (ja kultaa tai manaa); koulutus odottaa, kunnes varaa on.
        if (b.train < d.every!) b.train += dt;
        if (b.train >= d.every! && (b.side === 1 || this.canAfford(UNITS[d.unit].cost))) {
          b.train = 0;
          if (b.side === 0) this.pay(UNITS[d.unit].cost);
          this.spawn(d.unit, b.side, b, b.id);
        }
      }
    }
  }

  /** Kohteiden valtaus ja aarteet. Lasketaan kerran sekunnissa. */
  private sitesTick(dt: number): void {
    const s = this.s, w = s.warlord;
    this.siteClock += dt;
    w.gold += s.sites.filter(x => x.owner === 1 && x.kind !== 'treasure').length * RULES.siteIncome.warlord * dt;
    if (this.siteClock < 1) return;
    const step = this.siteClock;
    this.siteClock = 0;
    for (const site of s.sites) {
      if (site.kind === 'treasure') {
        if (site.taken || s.units.some(u => u.guard === site.id)) continue;
        const c = s.commander;
        if (!c.down && dist(c, site) < RULES.treasureRange) {
          site.taken = true;
          for (const k of Object.keys(RULES.treasure) as Resource[]) s[k] += RULES.treasure[k] ?? 0;
          this.events.push(`💎 Aarre löytyi: ${costText(RULES.treasure)}`);
          this.fx.push({ kind: 'treasure', x: site.x, y: site.y, side: 0 });
          this.gainXp(30);
        } else if (!w.down && dist(w, site) < RULES.treasureRange) {
          site.taken = true;
          w.gold += RULES.treasure.gold ?? 0;
          this.events.push(`${WARLORD.name} ryösti aarteen!`);
        }
        continue;
      }
      // Oma valmis rakennus lähellä ratkaisee heti. Muuten valtaa se, joka on yksin paikalla riittävän kauan.
      const near = (b: Building) => b.left <= 0 && dist(b, site) < RULES.captureRange;
      const mine = s.buildings.some(b => b.side === 0 && near(b)), theirs = s.buildings.some(b => b.side === 1 && near(b));
      if (mine !== theirs) { site.owner = mine ? 0 : 1; site.hold = 0; continue; }
      const r = RULES.captureRange;
      const ours = s.units.some(u => u.side === 0 && dist(u, site) < r) || (!s.commander.down && dist(s.commander, site) < r);
      const foes = s.units.some(u => u.side === 1 && dist(u, site) < r) || (!w.down && dist(w, site) < r);
      if (ours === foes) continue;
      site.hold = Math.max(-RULES.captureTime, Math.min(RULES.captureTime, site.hold + (ours ? step : -step)));
      const was = site.owner;
      if (site.hold >= RULES.captureTime) site.owner = 0;
      if (site.hold <= -RULES.captureTime) site.owner = 1;
      if (site.owner !== was) {
        const name = { mana: 'Manalähde', gold: 'Kultasuoni' }[site.kind];
        this.events.push(site.owner === 0 ? `${name} on nyt sinun` : `Örkit valtasivat: ${name}`);
        this.fx.push({ kind: 'capture', x: site.x, y: site.y, side: site.owner === 0 ? 0 : 1 });
        if (site.owner === 0) this.gainXp(20);
      }
    }
  }

  private commanderTick(dt: number): void {
    const c = this.s.commander, castle = this.castle;
    const home = castle && castle.left <= 0 && dist(c, castle) < RULES.reviveRange;
    if (!c.down) c.hp = Math.min(this.commanderMaxHp, c.hp + COMMANDER.regen * (home ? 5 : 1) * dt);
    c.cd = Math.max(0, (c.cd ?? 0) - dt);
    if (c.down || c.cd > 0) return;
    const foe = this.targetFor({ x: c.x, y: c.y, side: 0 }, COMMANDER.range, true);
    if (foe) { c.cd = ROUND; this.attack({ x: c.x, y: c.y, side: 0 }, this.commanderStats, foe); }
  }

  /** Komentaja vahvistuu tasoista: +1 hyökkäys tasoilla 3 ja 5, +1 puolustus tasolla 4. */
  get commanderStats(): Stats {
    const l = this.level;
    return { ...COMMANDER, atk: COMMANDER.atk + (l >= 3 ? 1 : 0) + (l >= 5 ? 1 : 0), def: COMMANDER.def + (l >= 4 ? 1 : 0), hp: this.commanderMaxHp };
  }

  /** Onko kohta oman johtajan (komentaja tai Gorak) lähellä: joukot taistelevat paremmin. */
  inspired(p: Vec2, side: Side): boolean {
    const boss = side === 0 ? this.s.commander : this.s.warlord;
    return !boss.down && dist(boss, p) <= AURA.range;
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
    w.cd = Math.max(0, (w.cd ?? 0) - dt);
    const me = { x: w.x, y: w.y, side: 1 as Side };
    const foe = this.targetFor(me, WARLORD.range, true);
    if (foe && w.cd <= 0) { w.cd = ROUND; this.attack(me, WARLORD.stats, foe); }
    const fleeing = w.hp < WARLORD.hp * 0.35;
    if ((!foe || fleeing) && dist(w, w.goal) > 6) this.stepTowards(w, w.goal, WARLORD.speed * dt);
  }

  private warlordThink(w: Warlord, f: Building): void {
    const s = this.s, army = this.horde(), mine = s.buildings.filter(b => b.side === 1);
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
    if (next && w.gold >= (BUILDINGS[next].cost.gold ?? 0)) {
      w.site ??= this.warlordSite(f);
      if (w.site) {
        w.goal = w.site;
        if (dist(w, w.site) < WARLORD.buildRange) {
          w.gold -= BUILDINGS[next].cost.gold ?? 0;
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
      const site = s.sites.find(x => x.kind !== 'treasure' && x.owner !== 1 && dist(x, p) < RULES.captureRange - 5);
      const v = (this.castle ? -dist(p, this.castle) : 0) + this.random() * 60 + (site ? 120 : 0);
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
  private targetFor(me: Attacker, range: number, units = false): Target | null {
    let best = null as Target | null, bd = range;
    const consider = (t: Target, extra: number) => { const d = dist(me, t) - extra; if (d < bd) { bd = d; best = t; } };
    for (const u of this.s.units) if (u.side !== me.side && u.hp > 0) consider(u, 0);
    const boss = me.side === 1 ? this.s.commander : this.s.warlord;
    if (!boss.down) consider(boss, 0);
    if (best || units) return best;
    for (const b of this.s.buildings) if (b.side !== me.side && b.hp > 0) consider(b, 8);
    return best;
  }

  /** Kohteen tilastot ja maaston vaikutus Kingdomsin taistelukaavaan. */
  private defence(t: Target): { stats: Stats; bonus: { def?: number; armor?: number }; terrain: number; shot: number } {
    const g = this.grid, level = g.level(t), relief = RELIEF_INFO[level].def;
    if (isBuilding(t)) return { stats: BUILDINGS[t.type].stats, bonus: {}, terrain: relief, shot: 0 };
    const ground = g.info(t);
    if (isUnit(t)) {
      const st = this.statsOf(t), sb = swarmBonus(st, figuresAlive(t)), aura = this.inspired(t, t.side) ? AURA.def : 0;
      return { stats: st, bonus: { def: (sb.def ?? 0) + aura, armor: sb.armor }, terrain: ground.def + relief, shot: ground.shot };
    }
    return { stats: t === this.s.commander ? this.commanderStats : WARLORD.stats, bonus: {}, terrain: ground.def + relief, shot: ground.shot };
  }

  /** Yksi hyökkäys Kingdomsin d8-säännöillä. Ylhäältä ampuva osuu helpommin, metsä suojaa nuolilta. */
  private attack(from: Attacker, stats: Stats, to: Target, swarm = 0): void {
    const def = this.defence(to), up = this.grid.level(from) - this.grid.level(to);
    if (isUnit(from as Target) && this.inspired(from, from.side)) swarm += AURA.atk;
    const r = strike(stats, def.stats, this.random, {
      defBonus: stats.ranged || stats.sp ? 0 : def.terrain,
      rangedNeed: def.shot - (up > 0 ? 1 : 0),
      atkBonus: swarm,
      defenderBonus: def.bonus,
    });
    const ranged = !!(stats.ranged || stats.sp);
    this.shots.push({ a: { x: from.x, y: from.y }, b: { x: to.x, y: to.y }, side: from.side, magic: !!stats.sp, melee: !ranged });
    const toSide: Side = from.side === 0 ? 1 : 0;
    if (r.damage) this.fx.push({ kind: 'hit', x: to.x, y: to.y, side: toSide, n: r.damage, ranged, big: !isUnit(to) && !isBuilding(to) });
    else if (r.hits) this.fx.push({ kind: 'block', x: to.x, y: to.y, side: toSide, ranged });
    else if (ranged) this.fx.push({ kind: 'shot', x: to.x, y: to.y, side: toSide, ranged });
    if (r.damage) this.damage(to, r.damage);
  }

  private damage(to: Target, amount: number): void {
    to.hp -= amount;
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

  /** Ampuvan kantama kasvaa korkealta: +20 % jokaista korkeusluokkaa kohden. */
  private reach(p: Vec2, range: number): number { return range * (1 + 0.2 * this.grid.level(p)); }

  private buildingTick(b: Building, dt: number): void {
    const d = BUILDINGS[b.type];
    if (!d.stats.ranged || !d.range || b.left > 0 || b.hp <= 0) return;
    b.cd = Math.max(0, (b.cd ?? 0) - dt);
    if (b.cd > 0) return;
    const t = this.targetFor(b, this.reach(b, d.range), true);
    if (t) { b.cd = ROUND; this.attack(b, d.stats, t); }
  }

  private unitTick(u: Unit, dt: number): void {
    const d = UNITS[u.type], st = this.statsOf(u), shoots = !!(st.ranged || st.sp);
    u.cd = Math.max(0, (u.cd ?? 0) - dt);
    const t = this.targetFor(u, shoots ? this.reach(u, d.range) : d.range);
    if (t) {
      if (u.cd <= 0) { u.cd = ROUND * (st.horse ? 0.8 : 1); this.attack(u, st, t, swarmBonus(st, figuresAlive(u)).atk); }
      return;
    }
    const goal = this.goalFor(u);
    const haste = u.side === 0 && (this.s.buffs.haste ?? 0) > this.s.time ? 1.5 : 1;
    if (goal && dist(u, goal.p) > goal.stop) this.stepTowards(u, goal.p, d.speed * haste * dt);
  }

  /** Paikka, jota joukko pitää: johtaja, linna, annettu paikka tai lähin vihollisen rakennus. */
  private postOf(u: Unit): Vec2 | null {
    if (u.guard !== undefined) return this.s.sites.find(x => x.id === u.guard) ?? null;
    if (u.type === 'elemental') return this.s.commander.down ? null : this.s.commander;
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
    const near = this.targetFor(u, RULES.sight, u.guard !== undefined);
    if (u.guard !== undefined) return near && dist(near, post) < RULES.sight && this.reachable(u, near) ? { p: near, stop: 5 } : { p: post, stop: 6 + (u.id % 4) * 4 };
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
      const step = Math.min(away, move * (g.speedAt(g.index(u)) || 0.3));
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
      const d = dist(u, aim), speed = g.speedAt(i) || 0.3;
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
    for (const u of s.units) {
      if (u.hp > 0) continue;
      if (u.side === 1) { s.gold += UNITS[u.type].reward; s.kills++; this.gainXp(UNITS[u.type].reward / 2); }
      if (u.expires === undefined) this.fx.push({ kind: 'die', x: u.x, y: u.y, side: u.side });
    }
    for (const b of s.buildings) if (b.hp <= 0) this.fx.push({ kind: 'die', x: b.x, y: b.y, side: b.side, big: true });
    s.units = s.units.filter(u => u.hp > 0);
    for (const b of s.buildings) if (b.hp <= 0) this.events.push(`${BUILDINGS[b.type].name} tuhoutui`);
    s.buildings = s.buildings.filter(b => b.hp > 0);
    if (s.phase === 'play' && !this.castle) this.end('lost', 'Linnasi tuhoutui.');
    else if (s.phase === 'play' && !this.fortress) this.end('won', 'Örkkilinnake on tuhottu.');
  }
}

/** Nappulan täydet osumapisteet: hahmon hp × hahmojen määrä. */
export const maxHp = (type: UnitType) => (UNITS[type].stats.hp ?? 1) * UNITS[type].figs;
/** Elossa olevat hahmot (swarm-bonusta varten). */
export const figuresAlive = (u: Unit) => Math.ceil(Math.max(0, u.hp) / (UNITS[u.type].stats.hp ?? 1));
