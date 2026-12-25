// Pelin asioiden 3D-kuvakkeet: rakennukset, joukot (rodun mukaan), taiat, päivitykset, muodostelmat ja ryhmät.
import type { IconName } from '../ui/icons';
import { BUILDINGS, RESOURCES, RULES, UNITS, type BuildingType, type Group, type RaceId, type Resource, type SpellId, type UnitType, type UpgradeId } from './content';
import type { FormationId } from './visualTypes';

export const BUILDING_ICON: Record<BuildingType, IconName> = {
  castle: 'castle', village: 'village', farm: 'farm', lumber: 'lumber', mine: 'mine', barracks: 'barracks', range: 'range', stable: 'stable', mages: 'mages',
  workshop: 'workshop', hive: 'hive', smithy: 'smithy', warschool: 'warschool', circle: 'circle', hall: 'hall', capitol: 'capitol', tower: 'tower',
};
/** Rodun oma hahmo, jos se eroaa ihmisten joukosta. */
const RACE_UNIT: Record<RaceId, Partial<Record<UnitType, IconName>>> = {
  human: {},
  orc: { infantry: 'goblin', longbow: 'orcArcher', paladin: 'wolf', spear: 'orc', sword: 'orc', legion: 'orc', archer: 'orcArcher', rider: 'wolf', knight: 'wolf' },
  elf: { sword: 'infantry', archer: 'scout', rider: 'elfRider' },
};
export const unitIcon = (type: UnitType, race: RaceId = 'human'): IconName => RACE_UNIT[race][type] ?? type;

export const SPELL_ICON: Record<SpellId, IconName> = {
  fireball: 'fireball', heal: 'heal', stoneSkin: 'stoneSkin', lightning: 'bolt', flamingArrows: 'fireArrow', haste: 'boot', stormWall: 'tornado',
  spirit: 'spirit', summon: 'elemental', giant: 'giant', drake: 'drake', chainLightning: 'storm', reveal: 'eye', orb: 'orb', meteor: 'meteor',
};
export const UPGRADE_ICON: Record<UpgradeId, IconName> = { blades: 'swords', armor: 'shield', longbow: 'target', barding: 'barding', siegecraft: 'trebuchet' };
export const FORMATION_ICON: Record<FormationId, IconName> = { loose: 'army', shieldwall: 'shieldwall', legion: 'eagle', wedge: 'wedge' };
export const GROUP_ICON: Record<Group, IconName> = { inf: 'spear', ranged: 'archer', cav: 'rider', magic: 'mage', siege: 'catapult', air: 'wasp' };

/** Kuvake ja sen emoji (ruudunlukijalle ja vihjeeseen). */
export interface Mark { art: IconName; icon: string }
const RESOURCE_ICON: Record<Resource, IconName> = { gold: 'gold', hammers: 'hammer', food: 'wheat', mana: 'mana' };
/** Rakennukset, jotka eivät tuota resurssia tai joukkoja: mitä niistä saa. */
const GIVES: Partial<Record<BuildingType, Mark[]>> = {
  smithy: [{ art: 'swords', icon: '⚔️' }, { art: 'shield', icon: '🛡️' }],
  warschool: [{ art: 'shieldwall', icon: '🧱' }],
  circle: [{ art: 'spirit', icon: '🕯️' }],
  tower: [{ art: 'eye', icon: '👁️' }],
};
/** Resurssit, joita rakennus tuottaa (samat lähteet kuin Game.income ja Game.gathering). */
export function yieldsOf(type: BuildingType): Resource[] {
  const d = BUILDINGS[type], kind = d.gather?.kind, out: Resource[] = [];
  if (d.income) out.push('gold');
  if (kind === 'all' || kind === 'food') out.push('food');
  if (kind === 'all' || kind === 'hammers' || (type === 'mine' && RULES.mineHammers > 0)) out.push('hammers');
  if (type === 'circle' && RULES.circleMana[0] > 0) out.push('mana');
  return out;
}
/** Mitä uusi rakennus tuottaa heti tasolla 1: resurssit, joukot tai muu hyöty. */
export function makesOf(type: BuildingType, race: RaceId = 'human'): Mark[] {
  return [
    ...yieldsOf(type).map((r) => ({ art: RESOURCE_ICON[r], icon: RESOURCES[r].icon })),
    ...(BUILDINGS[type].units?.[0] ?? []).map((u) => ({ art: unitIcon(u, race), icon: UNITS[u].icon })),
    ...(GIVES[type] ?? []),
  ];
}
