// Pelin asioiden 3D-kuvakkeet: rakennukset, joukot (rodun mukaan), taiat, päivitykset, muodostelmat ja ryhmät.
import type { IconName } from '../ui/icons';
import type { BuildingType, Group, RaceId, SpellId, UnitType, UpgradeId } from './content';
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
