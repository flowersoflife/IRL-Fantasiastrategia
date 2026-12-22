import assert from 'node:assert/strict';
import { test } from 'vitest';
import { duel, worth } from './arena';
import { BUILDINGS, castleUnits, maxLevel, SPELLS, UNITS, type BuildingType, type UnitType } from './rules';

/** Joukkojen polut: sama rakennus, ylempi taso. */
const LADDERS: UnitType[][] = [['infantry', 'sword', 'legion'], ['archer', 'longbow'], ['rider', 'knight', 'paladin'], ['mage', 'warcaster', 'pyro'], ['catapult', 'trebuchet']];

test('ylempi taso on aina selvästi parempi samalla määrällä joukkoja, ja maksaa enemmän', () => {
  for (const l of LADDERS) for (let i = 1; i < l.length; i++) {
    assert.ok(worth(UNITS[l[i]].cost) > worth(UNITS[l[i - 1]].cost), `${l[i]} maksaa enemmän`);
    const v = duel(l[i], l[i - 1], 'count', 4);
    assert.ok(v > 0.3, `${l[i]} voittaa: ${l[i - 1]} (${v.toFixed(2)})`);
  }
});

test('vastavoimat samalla hinnalla: keihäs voittaa ratsut, ratsut jouset, maagit panssarin', () => {
  for (const [a, b] of [['spear', 'rider'], ['rider', 'archer'], ['mage', 'sword'], ['longbow', 'mage']] as [UnitType, UnitType][]) {
    const v = duel(a, b, 'cost', 8);
    assert.ok(v > 0.15, `${a} voittaa: ${b} (${v.toFixed(2)})`);
  }
});

test('linnan jokainen taso avaa uusia joukkoja ja kutsuja', () => {
  for (const castle of [2, 3]) assert.ok(castleUnits(castle).length >= 4, `taso ${castle}`);
  const all = [1, 2, 3].flatMap(castleUnits);
  assert.equal(new Set(all).size, all.length, 'jokainen kerran');
  for (const t of Object.keys(BUILDINGS) as BuildingType[]) for (const u of (BUILDINGS[t].units ?? []).flat()) assert.ok(all.includes(u), u);
  for (const t of Object.keys(BUILDINGS) as BuildingType[]) assert.ok((BUILDINGS[t].units?.length ?? 1) <= maxLevel(t), t);
  for (const s of Object.values(SPELLS)) assert.equal(!!s.calls, s.kind === 'summon');
});
