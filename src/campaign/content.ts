// Pelin sisältö: rodut, rakennukset, joukot, taiat, päivitykset, muodostelmat ja tasapainoluvut.
// Tilastot Kingdoms of Magicin data.js- ja spells.js-tiedostoista, muunnettuna reaaliaikaan:
// yksi joukko = figs hahmoa, hp on osumapisteet hahmoa kohden, range ja speed metreinä ja m/s.
// Kaikki tasapainoon liittyvät luvut ovat tässä tiedostossa, jotta niitä on helppo säätää simulaattorin avulla.
import type { Stats } from './combat';
import type { FigureKind, FormationId } from './visualTypes';

export type Resource = 'gold' | 'hammers' | 'food' | 'mana';
export type Cost = Partial<Record<Resource, number>>;
export const RESOURCES: Record<Resource, { icon: string; name: string }> = {
  gold: { icon: '💰', name: 'kulta' }, hammers: { icon: '🔨', name: 'hakut' }, food: { icon: '🌾', name: 'ruoka' }, mana: { icon: '🔮', name: 'mana' },
};
export const RESOURCE_IDS = Object.keys(RESOURCES) as Resource[];
/** Hinta symboleina: "60💰 40🔨". */
export const costText = (c: Cost) => RESOURCE_IDS.filter((k) => c[k]).map((k) => `${Math.round(c[k]!)}${RESOURCES[k].icon}`).join(' ');

// ---------- Rodut ----------

export type RaceId = 'human' | 'orc' | 'elf';
export interface RaceDef {
  name: string; leader: string; leaderIcon: string; color: string; info: string;
  /** Kullan tulon kerroin. */
  gold: number;
  /** Hakkutulon kerroin. */
  hammers: number;
  /** Joukkojen koulutusajan kerroin. */
  train: number;
  /** Ampuvien kantaman kerroin. */
  range: number;
  /** Metsä ei hidasta. */
  forest: boolean;
  /** Lisää joukkokattoon (örkkilauma). */
  cap?: number;
  /** Joukkojen kuvakkeet ja hahmot rodun mukaan. */
  look: Partial<Record<UnitType, { icon: string; name: string; kind?: FigureKind }>>;
}
export const RACES: Record<RaceId, RaceDef> = {
  human: {
    name: 'Ihmiset', leader: 'Aldric', leaderIcon: '🤴', color: '#2563eb', info: 'ahkera kansa: +15 % kultaa ja hakkuita', gold: 1.15, hammers: 1.15, train: 1, range: 1, forest: false, look: {},
  },
  orc: {
    name: 'Örkit', leader: 'Gorak', leaderIcon: '👺', color: '#dc2626', info: 'lauma: joukot valmistuvat 15 % nopeammin ja joukkokatto +8', gold: 1, hammers: 1, train: 0.85, range: 1, forest: false, cap: 8,
    look: {
      infantry: { icon: '👹', name: 'Örkkinuija', kind: 'goblin' }, longbow: { icon: '🪶', name: 'Örkkien sarvijousi' }, paladin: { icon: '🐗', name: 'Verikarju', kind: 'wolf' },
      spear: { icon: '👹', name: 'Örkkikeihäs', kind: 'orc' }, sword: { icon: '👹', name: 'Örkkisoturi', kind: 'orc' }, legion: { icon: '🛡️', name: 'Örkkikilpi', kind: 'orc' },
      rider: { icon: '🐺', name: 'Susiratsastaja', kind: 'wolf' }, knight: { icon: '🐗', name: 'Karjuratsastaja', kind: 'wolf' }, archer: { icon: '🏹', name: 'Örkkijousi' },
    },
  },
  elf: {
    name: 'Haltiat', leader: 'Sylvaria', leaderIcon: '🧝‍♀️', color: '#16a34a', info: 'jouset kantavat 12 % kauemmas, metsä ei hidasta', gold: 1, hammers: 1, train: 1, range: 1.12, forest: true,
    look: { sword: { icon: '🧝', name: 'Haltiasoturi' }, archer: { icon: '🏹', name: 'Haltiajousi' }, longbow: { icon: '🪶', name: 'Haltiatarkka' }, rider: { icon: '🦌', name: 'Hirviratsastaja' } },
  },
};
export const RACE_IDS = Object.keys(RACES) as RaceId[];

// ---------- Joukot ----------

export type UnitType =
  | 'infantry' | 'spear' | 'sword' | 'legion' | 'archer' | 'longbow' | 'rider' | 'knight' | 'paladin' | 'mage' | 'warcaster' | 'pyro'
  | 'catapult' | 'trebuchet' | 'wasp' | 'dragonling' | 'spirit' | 'elemental' | 'giant' | 'drake'
  | 'goblin' | 'orc' | 'wolf' | 'ogre' | 'rainbow' | 'dragon';
/** Käskyryhmät: joukot käsketään ryhmittäin. */
export type Group = 'inf' | 'ranged' | 'cav' | 'magic' | 'siege' | 'air';
export const GROUPS: Record<Group, { icon: string; name: string }> = {
  inf: { icon: '🛡️', name: 'Jalkaväki' }, ranged: { icon: '🏹', name: 'Jouset' }, cav: { icon: '🐎', name: 'Ratsuväki' },
  magic: { icon: '🧙', name: 'Maagit' }, siege: { icon: '🪨', name: 'Piiritys' }, air: { icon: '🐝', name: 'Lentäjät' },
};
export const GROUP_IDS = Object.keys(GROUPS) as Group[];

export interface UnitDef {
  name: string; icon: string; kom: string; kind: FigureKind; group: Group;
  stats: Stats; figs: number;
  /** Kantama (m): lähitaistelijoilla iskuetäisyys. */
  range: number; speed: number; cost: Cost;
  /** Koulutusaika (s) ja montako rakennus pitää elossa. */
  every: number; cap: number;
  /** Tappopalkkio kultana ja kokemuksena. */
  reward: number;
  shield?: boolean; fly?: boolean;
  /** Katapultti: roiskesäde (m), kerroin rakennuksiin ja pienin kantama. */
  splash?: number; siege?: number; minRange?: number;
  /** Hyökkäysväli kerrottuna (katapultti lataa hitaasti). */
  reload?: number;
  /** Iskee ensin: lähitaistelun ensimmäinen isku +1 hyökkäys. */
  firstStrike?: boolean;
  /** Myrkky: panssari ei auta. */
  venom?: boolean;
  /** Murskaa rakennuksia: vahingon kerroin rakennuksiin (jättiläinen, lohikäärme). */
  smash?: number;
}
const U = (d: UnitDef) => d;
export const UNITS: Record<UnitType, UnitDef> = {
  // Kolme porrasta: ylempi taso maksaa enemmän, mutta voittaa selvästi samalla määrällä joukkoja (joukkokatto) ja hieman samalla hinnalla.
  // Luvut on säädetty areenalla (npm run sim:arena).
  infantry: U({ name: 'Nostoväki', icon: '🪓', kom: 'Light Infantry', kind: 'infantry', group: 'inf', stats: { atk: 1, def: 1, hits: 1, hp: 1, sb: { per: 3, atk: 1 } }, figs: 6, range: 9, speed: 2.8, cost: { food: 6, gold: 5 }, every: 10, cap: 6, reward: 5, shield: true }),
  spear: U({ name: 'Keihäsmies', icon: '🔱', kom: 'Spearman', kind: 'spear', group: 'inf', stats: { atk: 1, def: 2, hits: 1, hp: 1, vsHorse: 2, sb: { per: 3, def: 1 } }, figs: 6, range: 9, speed: 2.6, cost: { food: 7, gold: 4 }, every: 13, cap: 6, reward: 6, shield: true }),
  sword: U({ name: 'Miekkamies', icon: '🗡️', kom: 'Heavy Infantry', kind: 'sword', group: 'inf', stats: { atk: 2, def: 2, armor: 3, hits: 1, hp: 1, sb: { per: 3, atk: 1, def: 1 } }, figs: 6, range: 9, speed: 2.5, cost: { food: 8, gold: 9 }, every: 24, cap: 6, reward: 9, shield: true }),
  legion: U({ name: 'Legioonalainen', icon: '🦅', kom: 'Legioneer', kind: 'legion', group: 'inf', stats: { atk: 3, def: 3, armor: 3, hits: 1, hp: 2, sb: { per: 3, def: 1, armor: 1 } }, figs: 6, range: 9, speed: 2.5, cost: { food: 14, gold: 17, hammers: 3 }, every: 26, cap: 6, reward: 16, shield: true, firstStrike: true }),
  archer: U({ name: 'Jousimies', icon: '🏹', kom: 'Archer', kind: 'archer', group: 'ranged', stats: { atk: 1, def: 0, ranged: 1, hits: 1, hp: 1 }, figs: 6, range: 38, speed: 2.6, cost: { food: 9, gold: 10 }, every: 17, cap: 5, reward: 7 }),
  longbow: U({ name: 'Pitkäjousi', icon: '🪶', kom: 'Longbowmen', kind: 'longbow', group: 'ranged', stats: { atk: 1, def: 1, armor: 1, ranged: 2, hits: 1, hp: 1 }, figs: 6, range: 58, speed: 2.6, cost: { food: 12, gold: 17, hammers: 3 }, every: 31, cap: 5, reward: 13 }),
  rider: U({ name: 'Ratsumies', icon: '🐎', kom: 'Horseman', kind: 'rider', group: 'cav', stats: { atk: 2, def: 1, hits: 2, hp: 2, horse: true, sb: { per: 3, atk: 1 } }, figs: 3, range: 10, speed: 5, cost: { food: 9, gold: 9 }, every: 18, cap: 4, reward: 10 }),
  knight: U({ name: 'Ritari', icon: '🏇', kom: 'Knight', kind: 'knight', group: 'cav', stats: { atk: 3, def: 3, armor: 3, hits: 2, hp: 3, horse: true, sb: { per: 3, atk: 1, def: 1 } }, figs: 3, range: 10, speed: 4.6, cost: { food: 14, gold: 18, hammers: 4 }, every: 34, cap: 4, reward: 20 }),
  paladin: U({ name: 'Paladiini', icon: '⚜️', kom: 'Paladin', kind: 'paladin', group: 'cav', stats: { atk: 4, def: 4, armor: 3, resist: 2, hits: 2, dmg: 2, hp: 4, horse: true, sb: { per: 3, atk: 1, def: 1 } }, figs: 3, range: 10, speed: 4.6, cost: { food: 20, gold: 34, hammers: 12, mana: 2 }, every: 37, cap: 4, reward: 36 }),
  mage: U({ name: 'Taistelumaagi', icon: '🧙', kom: 'Battlemage', kind: 'mage', group: 'magic', stats: { atk: 0, def: 0, sp: 1, hits: 2, hp: 2, resist: 2 }, figs: 2, range: 40, speed: 2.4, cost: { food: 6, gold: 4, mana: 3 }, every: 28, cap: 3, reward: 12 }),
  warcaster: U({ name: 'Sotavelho', icon: '🔯', kom: 'Warcaster', kind: 'warcaster', group: 'magic', stats: { atk: 0, def: 1, sp: 3, hits: 3, hp: 3, resist: 2 }, figs: 2, range: 46, speed: 2.4, cost: { food: 8, gold: 12, mana: 7 }, every: 41, cap: 3, reward: 22 }),
  pyro: U({ name: 'Tulivelho', icon: '🧨', kom: 'Pyrocaster', kind: 'pyro', group: 'magic', stats: { atk: 0, def: 1, sp: 4, hits: 2, hp: 3, resist: 3 }, figs: 2, range: 52, speed: 2.4, cost: { food: 10, gold: 34, mana: 18 }, every: 42, cap: 3, reward: 38, splash: 6 }),
  catapult: U({ name: 'Katapultti', icon: '🪨', kom: 'Catapult', kind: 'catapult', group: 'siege', stats: { atk: 0, def: 0, ranged: 2, hits: 1, hp: 4, dmg: 1 }, figs: 1, range: 100, speed: 1.6, cost: { gold: 30, hammers: 30, food: 5 }, every: 51, cap: 2, reward: 20, splash: 9, siege: 7, minRange: 25, reload: 2.2 }),
  trebuchet: U({ name: 'Heittokone', icon: '🛞', kom: 'Trebuchet', kind: 'trebuchet', group: 'siege', stats: { atk: 0, def: 0, armor: 1, ranged: 2, hits: 1, hp: 6, dmg: 2 }, figs: 1, range: 135, speed: 1.4, cost: { gold: 50, hammers: 48, food: 6 }, every: 52, cap: 2, reward: 34, splash: 11, siege: 7, minRange: 32, reload: 2.4 }),
  wasp: U({ name: 'Jättiampiainen', icon: '🐝', kom: 'Giant Wasp', kind: 'wasp', group: 'air', stats: { atk: 1, def: 1, hits: 1, hp: 1 }, figs: 6, range: 8, speed: 6, cost: { food: 7, mana: 1, gold: 4 }, every: 20, cap: 4, reward: 6, fly: true, venom: true }),
  dragonling: U({ name: 'Lohikäärmeenpoikanen', icon: '🦎', kom: 'Dragonling', kind: 'dragonling', group: 'air', stats: { atk: 5, def: 3, armor: 2, resist: 1, hits: 2, hp: 4 }, figs: 3, range: 10, speed: 5.5, cost: { food: 18, gold: 26, mana: 5 }, every: 34, cap: 4, reward: 28, fly: true }),
  // Kutsutut olennot (Kingdomsin SUMMON_UNITS): komentajan taiat, kutsupiirin taso 1, 2 ja 3.
  spirit: U({ name: 'Tulihenki', icon: '🕯️', kom: 'Fire Spirit', kind: 'spirit', group: 'inf', stats: { atk: 2, def: 1, hits: 1, hp: 1, resist: 1 }, figs: 6, range: 9, speed: 3, cost: {}, every: 0, cap: 0, reward: 3 }),
  elemental: U({ name: 'Maaelementaali', icon: '🗿', kom: 'Earth Elemental', kind: 'elemental', group: 'inf', stats: { atk: 3, def: 5, armor: 3, hits: 2, hp: 3 }, figs: 3, range: 10, speed: 2.4, cost: {}, every: 0, cap: 0, reward: 6 }),
  giant: U({ name: 'Maajättiläinen', icon: '🗻', kom: 'Earth Giant', kind: 'giant', group: 'inf', stats: { atk: 6, def: 7, armor: 4, resist: 3, hits: 3, dmg: 3, hp: 24 }, figs: 1, range: 13, speed: 2.4, cost: {}, every: 0, cap: 0, reward: 25, splash: 9, smash: 3 }),
  drake: U({ name: 'Tulilohikäärme', icon: '🐲', kom: 'Fire Drake', kind: 'drake', group: 'air', stats: { atk: 7, def: 6, armor: 3, resist: 4, hits: 3, dmg: 3, hp: 26 }, figs: 1, range: 16, speed: 4.5, cost: {}, every: 0, cap: 0, reward: 45, fly: true, splash: 12, smash: 2 }),
  // Hirviöt (Kingdomsin MONSTER_UNITS): vartioivat kohteita, kuuluvat kaikkien vihollisiin.
  goblin: U({ name: 'Goblin', icon: '👺', kom: 'Goblin', kind: 'goblin', group: 'inf', stats: { atk: 1, def: 1, hits: 1, hp: 1, sb: { per: 3, atk: 1 } }, figs: 6, range: 9, speed: 2.6, cost: {}, every: 0, cap: 0, reward: 5 }),
  orc: U({ name: 'Örkkisoturi', icon: '👹', kom: 'Orc Warrior', kind: 'orc', group: 'inf', stats: { atk: 2, def: 1, armor: 1, hits: 1, hp: 1, sb: { per: 3, atk: 1, def: 1 } }, figs: 6, range: 9, speed: 2.4, cost: {}, every: 0, cap: 0, reward: 8 }),
  wolf: U({ name: 'Susiratsastaja', icon: '🐺', kom: 'Wolf Rider', kind: 'wolf', group: 'cav', stats: { atk: 3, def: 1, hits: 2, hp: 1, horse: true }, figs: 3, range: 9, speed: 4.6, cost: {}, every: 0, cap: 0, reward: 8 }),
  ogre: U({ name: 'Ogre', icon: '🧌', kom: 'Ogre', kind: 'ogre', group: 'inf', stats: { atk: 5, def: 2, armor: 2, hits: 2, dmg: 2, hp: 4 }, figs: 1, range: 11, speed: 1.8, cost: {}, every: 0, cap: 0, reward: 30 }),
  rainbow: U({ name: 'Sateenkaariratsastaja', icon: '🌈', kom: 'Rainbow Rider', kind: 'rainbow', group: 'air', stats: { atk: 2, def: 2, armor: 2, hits: 1, hp: 1, horse: true }, figs: 3, range: 10, speed: 5, cost: {}, every: 0, cap: 0, reward: 20, fly: true }),
  dragon: U({ name: 'Lohikäärme', icon: '🐉', kom: 'Dragon', kind: 'dragon', group: 'air', stats: { atk: 8, def: 5, armor: 3, resist: 6, hits: 1, dmg: 2, hp: 12 }, figs: 1, range: 14, speed: 3, cost: {}, every: 0, cap: 0, reward: 120, fly: true, splash: 10 }),
};
/** Kutsuttavat olennot kutsupiirin tason mukaan. */
export const SUMMONS: UnitType[] = ['spirit', 'elemental', 'giant', 'drake'];
export const MONSTERS: UnitType[] = ['goblin', 'orc', 'wolf', 'ogre', 'rainbow', 'dragon'];

// ---------- Rakennukset ----------

export type BuildingType =
  | 'castle' | 'village' | 'farm' | 'lumber' | 'mine' | 'barracks' | 'range' | 'stable' | 'mages'
  | 'workshop' | 'hive' | 'smithy' | 'warschool' | 'circle' | 'tower' | 'hall' | 'capitol';
/** Keruu: rakennus kerää ruutujen tuoton säteeltään (all = ruoka ja hakut). */
export interface Gather { radius: number; kind: 'all' | 'food' | 'hammers'; mult: number }
export interface BuildingDef {
  name: string; icon: string; info: string; cost: Cost; hp: number; time: number; stats: Stats; range?: number;
  /** Tuotettavat joukot tason mukaan: units[0] tasolla 1, units[1] lisäksi tasolla 2, units[2] tasolla 3. */
  units?: UnitType[][];
  income?: number; gather?: Gather;
  /** Seuraavat tasot järjestyksessä (ups[0] = taso 2): hinta ja vaadittu linnan taso. */
  ups?: { cost: Cost; castle: number }[];
  /** Vaadittu linnan taso rakentamiseen. */
  castle?: number;
  /** Enintään näin monta. */
  max?: number;
}
const shooter = (ranged: number, hits: number, def: number, armor: number): Stats => ({ atk: 0, def, armor, ranged, hits });
export const BUILDINGS: Record<BuildingType, BuildingDef> = {
  castle: { name: 'Linna', icon: '🏰', info: 'päämaja: kerää, tuottaa kultaa ja ampuu. Menetys = häviö', cost: {}, hp: 45, time: 8, stats: shooter(1, 3, 3, 2), range: 60, income: 1.5, gather: { radius: 60, kind: 'all', mult: 1 }, max: 1 },
  village: { name: 'Kylä', icon: '🏘️', info: 'vain komentaja paikan päällä: kerää ja laajentaa aluetta', cost: { gold: 60, hammers: 40 }, hp: 20, time: 12, stats: { atk: 0, def: 1 }, income: 1, gather: { radius: 50, kind: 'all', mult: 1 } },
  farm: { name: 'Maatila', icon: '🌾', info: 'ruokaa pelloilta ja vedestä', cost: { gold: 30, hammers: 20 }, hp: 8, time: 10, stats: { atk: 0, def: 1 }, gather: { radius: 45, kind: 'food', mult: 1.5 } },
  lumber: { name: 'Puunhakkuu', icon: '🪵', info: 'hakkuja metsästä, kukkuloilta ja vuorilta', cost: { gold: 40, food: 10 }, hp: 8, time: 10, stats: { atk: 0, def: 1 }, gather: { radius: 45, kind: 'hammers', mult: 1.5 } },
  mine: { name: 'Kultakaivos', icon: '🪙', info: 'kultaa ja kiveä 🔨: enemmän kultaa kukkulalla, vuorella ja kultasuonella', cost: { gold: 50, hammers: 60 }, hp: 10, time: 12, stats: { atk: 0, def: 2, armor: 1 }, income: 1, max: 3 },
  barracks: { name: 'Kasarmi', icon: '🛡️', info: 'jalkaväki: nostoväki ja keihäsmiehet, taso 2 miekkamiehet, taso 3 legioonalaiset', cost: { gold: 60, hammers: 50 }, hp: 15, time: 12, stats: { atk: 0, def: 1 }, units: [['infantry', 'spear'], ['sword'], ['legion']], ups: [{ cost: { gold: 80, hammers: 80 }, castle: 2 }, { cost: { gold: 140, hammers: 130 }, castle: 3 }] },
  range: { name: 'Ampumarata', icon: '🏹', info: 'jousimiehet, taso 2 pitkäjouset', cost: { gold: 70, hammers: 60 }, hp: 12, time: 14, stats: { atk: 0, def: 1 }, units: [['archer'], ['longbow']], ups: [{ cost: { gold: 90, hammers: 80 }, castle: 2 }] },
  stable: { name: 'Ratsutalli', icon: '🐴', info: 'ratsumiehet, taso 2 ritarit, taso 3 paladiinit. Komentajan hevonen 🐎 haetaan linnasta tallin valmistuttua, jos aloitusasetuksissa on valittu talli', cost: { gold: 90, hammers: 70 }, hp: 15, time: 16, stats: { atk: 0, def: 1 }, units: [['rider'], ['knight'], ['paladin']], ups: [{ cost: { gold: 120, hammers: 100 }, castle: 2 }, { cost: { gold: 180, hammers: 150 }, castle: 3 }] },
  mages: { name: 'Velhotorni', icon: '🧙', info: 'taistelumaagit, taso 2 sotavelhot, taso 3 tulivelhot (tarvitsevat manaa)', cost: { gold: 110, hammers: 90 }, hp: 12, time: 20, stats: { atk: 0, def: 1, resist: 2 }, units: [['mage'], ['warcaster'], ['pyro']], ups: [{ cost: { gold: 110, hammers: 90, mana: 10 }, castle: 2 }, { cost: { gold: 170, hammers: 140, mana: 25 }, castle: 3 }] },
  workshop: { name: 'Piirityspaja', icon: '🪨', info: 'katapultit: kauas, roiske, tuhoavat rakennuksia. Taso 2 heittokoneet', cost: { gold: 120, hammers: 140 }, hp: 14, time: 20, stats: { atk: 0, def: 1 }, units: [['catapult'], ['trebuchet']], castle: 2, ups: [{ cost: { gold: 160, hammers: 160 }, castle: 3 }] },
  hive: { name: 'Pesä', icon: '🐝', info: 'lentäjät veden ja metsän yli: jättiampiaiset (myrkky ohittaa panssarin), taso 2 lohikäärmeenpoikaset', cost: { gold: 80, hammers: 40, mana: 10 }, hp: 10, time: 16, stats: { atk: 0, def: 1 }, units: [['wasp'], ['dragonling']], ups: [{ cost: { gold: 160, hammers: 120, mana: 20 }, castle: 3 }] },
  smithy: { name: 'Paja', icon: '⚒️', info: 'joukkojen päivitykset', cost: { gold: 80, hammers: 80 }, hp: 12, time: 14, stats: { atk: 0, def: 1 }, max: 1 },
  warschool: { name: 'Sotakoulu', icon: '🎖️', info: 'muodostelmat: kilpimuuri ja legioona, taso 2 kiila', cost: { gold: 90, hammers: 90 }, hp: 12, time: 16, stats: { atk: 0, def: 1 }, ups: [{ cost: { gold: 100, hammers: 80 }, castle: 2 }], max: 1 },
  circle: { name: 'Kutsupiiri', icon: '🗿', info: 'kutsut: tulihenget, taso 2 maaelementaalit, taso 3 maajättiläinen ja tulilohikäärme. Tuottaa manaa tason mukaan, taiat latautuvat 25 % nopeammin', cost: { gold: 90, hammers: 60, mana: 20 }, hp: 10, time: 18, stats: { atk: 0, def: 1, resist: 2 }, max: 1, ups: [{ cost: { gold: 90, hammers: 80, mana: 15 }, castle: 2 }, { cost: { gold: 150, hammers: 130, mana: 30 }, castle: 3 }] },
  hall: { name: 'Kaupungintalo', icon: '🏛️', info: 'kylän rakennusalue 45 → 75 m (yksi per kylä, rakennetaan kylän viereen)', cost: { gold: 80, hammers: 60 }, hp: 16, time: 14, stats: { atk: 0, def: 2 }, income: 0.5 },
  capitol: { name: 'Pääkaupunki', icon: '🏯', info: 'yksi per pelaaja: kylän rakennusalue 110 m, +1 kulta/s (kylään, jossa on kaupungintalo)', cost: { gold: 160, hammers: 140, mana: 10 }, hp: 24, time: 20, stats: shooter(1, 2, 3, 1), range: 70, income: 1, castle: 2, max: 1 },
  tower: { name: 'Vartiotorni', icon: '🔭', info: 'ampuu lähestyviä, näkee kauas (🌫️ 500 m)', cost: { gold: 50, hammers: 60 }, hp: 15, time: 12, stats: shooter(1, 2, 2, 1), range: 90 },
};
/** Rakennukset, jotka komentaja voi rakennuttaa linnan jälkeen, valikon järjestyksessä. */
export const BUILD_MENU: BuildingType[] = ['village', 'hall', 'capitol', 'farm', 'lumber', 'mine', 'barracks', 'range', 'stable', 'mages', 'hive', 'workshop', 'smithy', 'warschool', 'circle', 'tower'];

/** Linnan tasot: hinta seuraavaan tasoon, kestävyyskerroin, lisätulo ja keruusäteen kasvu. */
export const CASTLE_LEVELS = [
  { name: 'Linna', cost: {} as Cost, hp: 1, income: 0, radius: 0 },
  { name: 'Linnoitus', cost: { gold: 150, hammers: 150 } as Cost, hp: 1.5, income: 1, radius: 15 },
  { name: 'Kuninkaanlinna', cost: { gold: 250, hammers: 250, mana: 20 } as Cost, hp: 2, income: 2, radius: 30 },
];

// ---------- Komentaja, tasot ja taiat ----------

export const COMMANDER: Stats & { hp: number; range: number; regen: number; speed: number } = { atk: 2, def: 2, armor: 1, hits: 2, hp: 12, range: 10, regen: 1 / 15, speed: 1.4 };
/** Kokemusrajat tasoille 1–6. Kävely 10 m = 1 kokemus. */
export const XP_LEVELS = [0, 60, 160, 320, 550, 850];
/** Komentajan läsnäolo: omat joukot tämän säteen sisällä saavat +1 hyökkäys ja +1 puolustus. */
export const AURA = { range: 35, atk: 1, def: 1 };

export type SpellId = 'fireball' | 'heal' | 'stoneSkin' | 'lightning' | 'flamingArrows' | 'haste' | 'stormWall' | 'spirit' | 'summon' | 'giant' | 'drake' | 'chainLightning' | 'meteor' | 'reveal' | 'orb';
/**
 * level = komentajan taso, jolla taika aukeaa. range = kantama komentajasta (0 = komentajan ympärille),
 * radius = vaikutusalue, time = kesto. circle = vaadittu kutsupiirin taso. calls = mitä ja montako kutsutaan.
 */
export interface SpellDef { name: string; icon: string; school: string; info: string; level: number; mana: number; cooldown: number; range: number; radius: number; time?: number; circle?: number; calls?: { unit: UnitType; n: number }; kind: 'damage' | 'buff' | 'zone' | 'summon' }
export const SPELLS: Record<SpellId, SpellDef> = {
  fireball: { name: 'Tulipallo', icon: '☄️', school: 'Tuli', info: 'taikaisku jokaiseen viholliseen alueella', level: 1, mana: 20, cooldown: 20, range: 70, radius: 22, kind: 'damage' },
  heal: { name: 'Parannus', icon: '💚', school: 'Vesi', info: 'parantaa omat joukot ja komentajan alueella', level: 1, mana: 15, cooldown: 30, range: 0, radius: 40, kind: 'buff' },
  stoneSkin: { name: 'Kivinahka', icon: '🪨', school: 'Maa', info: '+1 panssari omille joukoille 30 s', level: 2, mana: 15, cooldown: 40, range: 0, radius: 40, time: 30, kind: 'buff' },
  lightning: { name: 'Salama', icon: '⚡', school: 'Ilma', info: 'iskee kahteen viholliseen, panssari ei auta', level: 2, mana: 12, cooldown: 12, range: 80, radius: 18, kind: 'damage' },
  flamingArrows: { name: 'Liekkinuolet', icon: '🔥', school: 'Tuli', info: 'omat ampujat osuvat helpommin 30 s', level: 3, mana: 12, cooldown: 40, range: 0, radius: 50, time: 30, kind: 'buff' },
  haste: { name: 'Kiire', icon: '💨', school: 'Ilma', info: 'omat joukot liikkuvat 50 % nopeammin 20 s', level: 3, mana: 15, cooldown: 45, range: 0, radius: 40, time: 20, kind: 'buff' },
  stormWall: { name: 'Myrskymuuri', icon: '🌪️', school: 'Ilma', info: 'nuolet eivät juuri osu alueella oleviin omiin 30 s', level: 4, mana: 20, cooldown: 60, range: 60, radius: 35, time: 30, kind: 'zone' },
  spirit: { name: 'Tulihenget', icon: '🕯️', school: 'Tuli', info: 'kutsuu kaksi parvea tulihenkiä', level: 2, mana: 18, cooldown: 60, range: 0, radius: 0, time: 90, circle: 1, calls: { unit: 'spirit', n: 2 }, kind: 'summon' },
  summon: { name: 'Maaelementaalit', icon: '🗿', school: 'Maa', info: 'kutsuu kaksi maaelementaalijoukkoa, jotka kestävät iskuja', level: 3, mana: 30, cooldown: 80, range: 0, radius: 0, time: 105, circle: 2, calls: { unit: 'elemental', n: 2 }, kind: 'summon' },
  giant: { name: 'Maajättiläinen', icon: '🗻', school: 'Maa', info: 'kutsuu jättiläisen, joka murskaa joukkoja ja rakennuksia', level: 4, mana: 45, cooldown: 110, range: 0, radius: 0, time: 120, circle: 3, calls: { unit: 'giant', n: 1 }, kind: 'summon' },
  drake: { name: 'Tulilohikäärme', icon: '🐲', school: 'Tuli', info: 'kutsuu lentävän lohikäärmeen, jonka tuli osuu moneen kerralla', level: 5, mana: 65, cooldown: 150, range: 0, radius: 0, time: 120, circle: 3, calls: { unit: 'drake', n: 1 }, kind: 'summon' },
  chainLightning: { name: 'Ketjusalama', icon: '🌩️', school: 'Ilma', info: 'salama enintään viiteen viholliseen', level: 5, mana: 25, cooldown: 25, range: 90, radius: 30, kind: 'damage' },
  reveal: { name: 'Paljastus', icon: '👁️', school: 'Ilma', info: 'näyttää kaukaisen alueen 30 s (🌫️ näkyvyys)', level: 1, mana: 10, cooldown: 25, range: 320, radius: 110, time: 30, kind: 'zone' },
  orb: { name: 'Näkyorbi', icon: '🧿', school: 'Vesi', info: 'pysyvä silmä alueelle (enintään 2, vanhin katoaa) (🌫️ näkyvyys)', level: 2, mana: 30, cooldown: 60, range: 200, radius: 85, kind: 'zone' },
  meteor: { name: 'Meteori', icon: '🌠', school: 'Maa', info: 'kuusi iskua kaikkeen alueella, myös rakennuksiin', level: 6, mana: 40, cooldown: 60, range: 100, radius: 16, kind: 'damage' },
};
export const SPELL_IDS = Object.keys(SPELLS) as SpellId[];

// ---------- Päivitykset ja muodostelmat ----------

export type UpgradeId = 'blades' | 'armor' | 'longbow' | 'barding' | 'siegecraft';
export const UPGRADES: Record<UpgradeId, { name: string; icon: string; info: string; cost: Cost }> = {
  blades: { name: 'Taotut terät', icon: '⚔️', info: '+1 hyökkäys jalkaväelle ja ratsuväelle', cost: { gold: 100, hammers: 120 } },
  armor: { name: 'Haarniskat', icon: '🛡️', info: '+1 panssari kaikille joukoille', cost: { gold: 120, hammers: 150 } },
  longbow: { name: 'Teräskärjet', icon: '🎯', info: 'jouset osuvat helpommin ja kantavat 15 % kauemmas', cost: { gold: 100, hammers: 100 } },
  barding: { name: 'Ratsujen panssarit', icon: '🐴', info: '+1 puolustus ja +1 panssari ratsuväelle', cost: { gold: 120, hammers: 100 } },
  siegecraft: { name: 'Piiritystaito', icon: '🎯', info: 'katapultit kantavat kauemmas ja osuvat helpommin', cost: { gold: 120, hammers: 120 } },
};
export const UPGRADE_IDS = Object.keys(UPGRADES) as UpgradeId[];

/**
 * Taistelumuodostelmat (Sotakoulu). speed = liikkeen kerroin.
 * shieldwall: kilpijoukoille nuolet osuvat 2 huonommin, lähitaistelussa +1 puolustus; viereiset omat saavat suojaa (+1).
 * legion: vähintään 3 tiivistä jalkaväkijoukkoa: +1 hyökkäys, +1 puolustus, +1 panssari, 5 joukolla +2 hyökkäys.
 * wedge: ratsuväen rynnäkkö: ensimmäinen isku +2 hyökkäys ja kaksinkertaiset iskut.
 */
export const FORMATIONS: Record<FormationId, { name: string; icon: string; info: string; speed: number; school: number; groups: Group[] }> = {
  loose: { name: 'Vapaa', icon: '〰️', info: 'nopein liike ja pikamarssi: pitkä matka taittuu nopeammin, kun ei taistella', speed: 1, school: 0, groups: ['inf', 'ranged', 'cav', 'magic', 'siege', 'air'] },
  shieldwall: { name: 'Kilpimuuri', icon: '🧱', info: 'nuolet eivät juuri osu, suojaa takana olevia', speed: 0.6, school: 1, groups: ['inf'] },
  legion: { name: 'Legioona', icon: '🦅', info: 'tiivis joukkio: +1 hyökkäys, puolustus ja panssari', speed: 0.8, school: 1, groups: ['inf'] },
  wedge: { name: 'Kiila', icon: '🔺', info: 'ratsuväen rynnäkkö: ensimmäinen isku kaksinkertainen', speed: 1, school: 2, groups: ['cav'] },
};
export const FORMATION_IDS = Object.keys(FORMATIONS) as FormationId[];
export const FORMATION_RULES = { shieldShot: 2, shieldMelee: 1, coverRange: 16, coverShot: 1, legionRange: 18, legionMin: 3, legionBig: 5, wedgeAtk: 2, chargeRun: 15, slot: 9, row: 8, columnEnd: 80, together: 70, patience: 8 };

// ---------- Yleiset säännöt ----------

export const RULES = {
  start: { gold: 200, hammers: 120, food: 60, mana: 10 } as Record<Resource, number>,
  /** Linnan perustuotto sekunnissa maastosta riippumatta, jotta peli toimii myös avomaalla. */
  base: { hammers: 0.6, food: 0.4, mana: 0.05 },
  mineHammers: 0.35,
  /** Kutsupiirin mana sekunnissa tason mukaan. */
  circleMana: [0.12, 0.3, 0.6],
  /** Uudelleenkoulutus: kun armeija on täynnä, ylemmän tason joukko korvaa saman rakennuksen alemman tason joukon näin läheltä (m). */
  retrain: 120,
  /** Pikamarssi: vapaassa muodossa joukko kulkee pitkän matkan (yli min m) nopeammin, jos se ei ole taistellut rest sekuntiin. */
  march: { mult: 1.7, rest: 15, min: 45 },
  /** Hyökkäys valittua vastustajaa vastaan: näin lähelle (m) osuvat tornit kaadetaan ennen linnaa. */
  onTheWay: 90,
  /** Joukkokatto: perus + jokainen kylä, enintään max. */
  army: { base: 40, village: 8, max: 88 },
  /** Linnan kauppa: kultaa hakuiksi (huono kurssi, mutta kulta ei jää käyttämättä). */
  trade: { gold: 50, hammers: 20 },
  spacing: 25, sight: 55,
  /** Näkyvyys (sumu 🌫️): kuinka kauas kukin näkee, m. */
  vision: { castle: 160, tower: 500, village: 100, building: 75, unit: 65, fly: 100 },
  /**
   * Tähystys 👁️: kuinka kauas komentaja näkee aukealla (m) tasoittain, ja seuraavan tason hinta. Kukkula ja vuori kertovat
   * matkan (vantage). Metsä, talot, kalliot ja mäet katkaisevat näön (sight.ts), joten metsässä näkee vain muutaman kymmenen metriä.
   */
  scout: [160, 200, 250, 300], scoutCost: [{ gold: 70 }, { gold: 110, hammers: 50 }, { gold: 170, hammers: 100, mana: 10 }] as Cost[],
  /**
   * Komentajan asemapaikat. Korkeusluokittain (tasainen, kukkula, vuori): näkösäteen ja taikojen kantaman kerroin.
   * Metsässä komentaja on piilossa: vihollinen huomaa hänet vasta näin läheltä (m) metsän tiheyden mukaan (–, harva,
   * tavallinen, tiheä). Taika tai isku paljastaa hetkeksi (s).
   */
  vantage: { vision: [1, 1.5, 2], spell: [1, 1.25, 1.5] },
  hide: { spot: [0, 40, 30, 20], reveal: 8 },
  /** Ihmispelaajan linnan vähimmäismatka muista linnoista (m). */
  castleGap: 100,
  buildRange: [60, 100, 150, 220], rangeCost: [{ gold: 120 }, { gold: 160, hammers: 100 }, { gold: 250, hammers: 180, mana: 30 }] as Cost[],
  reviveRange: 35,
  /** Ampujat ja velhot lähitaistelussa: vihollinen range metrin sisällä hidastaa iskuja kertoimella slow. */
  pressed: { range: 13, slow: 2 },
  captureTime: 8, captureRange: 30, treasureRange: 15,
  treasure: { gold: 120, hammers: 60, mana: 25 } as Cost,
  siteIncome: { mana: 0.4, gold: 1, mineOnVein: 2 },
  /**
   * Paikat (places.ts): komentaja ulottuu reach metriin seinästä, ja käynti kestää time sekuntia. Vallatuista (mana, gold /s,
   * linnakkeen sight m ja army joukkokattoon) hyötyy enintään max samaa lajia. Palvelu: sama rakennus uudestaan again
   * sekunnin ja sama laji pause sekunnin päästä. show ja badges = kuinka kauas ja montako merkkiä kartalla näkyy.
   */
  places: { reach: 15, time: 6, max: 3, mana: 0.15, gold: 0.5, sight: 180, army: 4, xp: 25, study: 8, hire: 20, reveal: 250, revealTime: 60, again: 300, pause: 90, show: 180, badges: 24, botRange: 320 },
  /**
   * Voittotavat (victory.ts). Obeliski herää wake sekunnin kohdalla, hallinta ulottuu reach metriin, ja paikka on vähintään
   * gap metrin päässä linnoista; hereillä se näyttää kaikille light metriä ympäriltään. obelisk ja crown = sekunteja hallussa, points = pisteraja. Pisteet minuutissa: village, site ja
   * place; kerralla: treasure, kill (joukko) ja conquer (valtakunta).
   */
  goal: {
    wake: 180, reach: 30, gap: 70, light: 60,
    obelisk: { short: 180, normal: 300, long: 600 }, crown: { short: 120, normal: 240, long: 480 }, points: { short: 60, normal: 100, long: 160 },
    village: 1, site: 2, place: 1, treasure: 5, kill: 0.2, conquer: 15,
  },
  /**
   * Loputtomat aallot (waves.ts). Ensimmäinen lähtee first sekunnin kohdalla ja seuraavat gap sekunnin välein; portaalit
   * aukeavat warn sekuntia ennen, far–near metrin päähän linnasta, vähintään apart metriä toisistaan ja clear metriä komentajasta.
   * Aallossa n on hirviöitä budget × growth^(n−1) pisteellä (price), kukin laji aallosta from alkaen, sekä pomot (bosses,
   * viimeisen luetellun jälkeen endless). tier = kokeneisuus aallosta tierFrom alkaen, +1 joka tierEvery aalto.
   */
  waves: {
    first: 150, gap: 85, warn: 25, rush: 6, rushGold: 0.6, far: 360, near: 130, apart: 150, clear: 110, drip: 1.2, bossPause: 5, max: 70, light: 100,
    budget: 5, growth: 1.3, bossHp: 16, tierFrom: 6, tierEvery: 2, tierHp: 0.25,
    from: { goblin: 1, orc: 2, wolf: 3, ogre: 4, rainbow: 6, dragonling: 8 } as Partial<Record<UnitType, number>>,
    price: { goblin: 1, orc: 1.6, wolf: 1.8, rainbow: 3, ogre: 4, dragonling: 5 } as Partial<Record<UnitType, number>>,
    bosses: { 3: ['ogre'], 5: ['dragon'], 7: ['giant'], 9: ['drake'], 10: ['dragon', 'drake'] } as Record<number, UnitType[]>,
    lastListed: 10, endless: ['dragon', 'giant', 'drake'] as UnitType[],
    prize: { gold: 25, hammers: 15, xp: 15 }, prizePer: { gold: 10, hammers: 5, xp: 5 },
  },
  /** Kylä: komentajan on oltava näin lähellä, ja kylät vähintään näin kaukana omista linnasta ja kylistä. */
  villageAt: 20, villageGap: 110,
  /** Muut rakennukset vain linnan tai kylän lähelle. */
  territory: 90,
  /** Kylän oma rakennusalue (m): siihen voi rakentaa ilman komentajaa. Kaupungintalo ja pääkaupunki kasvattavat. */
  villageZone: { base: 45, hall: 75, capitol: 110 },
  /** Linnan oma rakennusalue linnan tason mukaan (taso 1, 2, 3). */
  castleZone: [70, 90, 110],
  /**
   * Käskyjen kulku 📯: komentajan ääni kuuluu voice metriä (käskyn kantaman tason mukaan). Merkkitulet (linna, pääkaupunki,
   * vartiotorni) välittävät toisilleen link metriin asti, ja post metrin säteellä tulesta käsky kuuluu heti.
   * Viestinviejä: nopeus m/s, perillä arrive metrin päässä, vie viestin pack metrin säteellä oleville joukoille.
   * Kiinni jää, kun vihollisen joukko on catch tai komentaja bossCatch metrin päässä.
   */
  relay: { voice: [120, 150, 190, 240], link: 350, post: 110, speed: 6, arrive: 12, pack: 70, same: 60, catch: 14, bossCatch: 20, xp: 10, retry: 8 },
  /** Kävely: matka lasketaan vasta, kun komentaja on siirtynyt näin paljon (GPS-värinä), ja hyppyjä ei lasketa. */
  trailStep: 8, trailJump: 60,
  /**
   * Komentajan enimmäisvauhti (m/s): reipas kävely 7 km/h. Nopeammin liikkuva pelaaja irtoaa komentajasta, kun väliä on
   * lag metriä, ja komentaja kulkee lyhintä kuljettavaa reittiä pelaajan luo, kunnes väliä on enää caught metriä.
   * horse = enimmäisvauhti hevosen selässä: 22 km/h, jotta pyöräilijä pysyy mukana.
   */
  pace: { max: 2, horse: 6, lag: 20, caught: 4 },
  /** Kävely kerryttää manaa: 1 mana / näin monta metriä. */
  manaPerMeters: 20,
  /** Kokemus: tappo (palkkion osuus), kylä, valtaus, aarre. */
  xp: { kill: 0.5, village: 25, capture: 20, treasure: 30, building: 10 },
  /**
   * Into 🔥 (0–1): komentajan liikkuminen innostaa valtakuntaa. Kävely nostaa (1 / walk metriä), aika laskee (1 / decay s).
   * Tulo ja keruu kerrotaan (low + span · into). Yli high: joukoille +1 hyökkäys, alle low: −1 puolustus.
   * Näin paikallaan istuminen ei ole koskaan voittava taktiikka (Veikon toive).
   */
  into: { start: 0.5, walk: 400, decay: 600, low: 0.7, span: 0.6, high: 0.75, bad: 0.25 },
};
/** Mistä komentaja saa hevosen (pyöräilijälle), sovitaan aloitusasetuksissa. */
export type HorseMode = 'none' | 'start' | 'map' | 'stable';
export const HORSES: Record<HorseMode, { icon: string; info: string }> = {
  stable: { icon: '🐴', info: 'Talli: rakenna Ratsutalli ja hae hevonen omasta linnasta' },
  map: { icon: '🗺️', info: 'Kartalta: hae hevonen hevoslaitumelta (pyöräparkista)' },
  start: { icon: '🐎', info: 'Heti alusta: aloitat hevosella tai pyörällä' },
  none: { icon: '🚶', info: 'Ei hevosta: kaikki kävelevät' },
};
export const HORSE_MODES = Object.keys(HORSES) as HorseMode[];
/** Valtakunnan värit järjestyksessä, kun rotuja on sama useampi. */
export const EXTRA_COLORS = ['#9333ea', '#ea580c', '#0891b2', '#ca8a04', '#db2777'];
export const MONSTER_COLOR = '#6b7280';

/** Rakennuksen ylin taso. */
export const maxLevel = (type: BuildingType) => 1 + (BUILDINGS[type].ups?.length ?? 0);
/** Taso, jolla rakennus alkaa tuottaa joukkoa (0 = ei tuota). */
export const unitLevel = (type: BuildingType, unit: UnitType) => (BUILDINGS[type].units?.findIndex((l) => l.includes(unit)) ?? -1) + 1;
/** Mitä rakennuksen taso avaa: joukot tai kutsut lueteltuna ("" = ei uusia). */
export function unlocks(type: BuildingType, lvl: number, name: (u: UnitType) => string = (u) => UNITS[u].name): string {
  const list = type === 'circle' ? SPELL_IDS.filter((id) => SPELLS[id].circle === lvl).map((id) => SPELLS[id].name) : (BUILDINGS[type].units?.[lvl - 1] ?? []).map(name);
  return list.length ? `avaa: ${list.join(', ')}` : '';
}
/** Joukot ja kutsut, jotka linnan taso avaa rakennusten kautta. */
export function castleUnits(castle: number): UnitType[] {
  const out: UnitType[] = [];
  for (const t of Object.keys(BUILDINGS) as BuildingType[]) {
    const d = BUILDINGS[t];
    for (let l = 1; l <= maxLevel(t); l++) {
      if ((l === 1 ? d.castle ?? 1 : d.ups![l - 2].castle) !== castle) continue;
      if (t === 'circle') out.push(...SPELL_IDS.filter((id) => SPELLS[id].circle === l).map((id) => SPELLS[id].calls!.unit));
      else out.push(...d.units?.[l - 1] ?? []);
    }
  }
  return out;
}
