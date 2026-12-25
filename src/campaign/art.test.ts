// Rakennusvalikon tuottokuvakkeet pysyvät samassa linjassa moottorin talouden kanssa.
import { assert, test } from 'vitest';
import { makesOf, yieldsOf } from './art';
import { BUILD_MENU, BUILDINGS, Game, newGame, type Building, type BuildingType } from './rules';
import { T } from './terrain';

/** Resurssien tulo sekunnissa, kun valtakunnalla on vain tämä rakennus (puolet kartasta peltoa, puolet metsää). */
function flow(type: BuildingType | null) {
  const cells = new Uint8Array(2500).map((_, i) => (i % 2 ? T.FIELD : T.FOREST));
  const g = new Game(newGame({ lat: 60, lon: 25 }, 500, cells), () => 0.5);
  g.s.sites = [];
  g.s.buildings = type ? [{ id: 1, type, side: 0, x: 0, y: 0, hp: 10, left: 0, lvl: 1, train: 0 } as Building] : [];
  return { gold: g.income(0), ...g.gathering(0) };
}

test('valikon resurssit ovat ne, joiden tuloa rakennus oikeasti kasvattaa', () => {
  const none = flow(null);
  for (const type of BUILD_MENU) {
    const got = flow(type), grew = (Object.keys(got) as (keyof typeof got)[]).filter((r) => got[r] > none[r] + 1e-9);
    assert.sameMembers(yieldsOf(type), grew, type);
  }
});

test('jokaisella valikon rakennuksella on 1–3 kuvaketta, joukoilla rodun oma hahmo', () => {
  for (const type of BUILD_MENU) assert.include([1, 2, 3], makesOf(type).length, type);
  assert.deepEqual(makesOf('barracks').map((m) => m.art), BUILDINGS.barracks.units![0]);
  assert.deepEqual(makesOf('stable', 'orc').map((m) => m.art), ['wolf']);
});
