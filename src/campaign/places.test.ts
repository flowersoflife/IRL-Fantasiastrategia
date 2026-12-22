// Paikat: fantasiarakennusten valtaus, palvelut, rajat ja botit.
import { assert, test } from 'vitest';
import { Game, newGame, RULES } from './rules';
import { held, makePlaces, placeAt, toPlace, waitFor, type Place } from './places';
import { runMatch, seeded } from './sim';
import type { LandmarkKind } from '../map/landmarks';

const P = RULES.places;
const run = (g: Game, sec: number) => { for (let t = 0; t < sec; t += 0.25) g.tick(0.25); };
const box = (x: number, y: number, kind: LandmarkKind) => ({ kind, ring: [{ x, y }, { x: x + 20, y }, { x: x + 20, y: y + 10 }, { x, y: y + 10 }] });
/** Linna origossa ja talot etelässä, 60 m välein. Ihmisen valtakunta on 0. */
const start = (...kinds: LandmarkKind[]) => {
  const g = new Game(newGame({ lat: 60, lon: 25 }, 1000, new Uint8Array(10000)), seeded(3));
  g.moveCommander(0, { x: 0, y: 0 });
  assert.equal(g.build(0, 'castle', { x: 0, y: 0 }), null);
  run(g, 9);
  g.s.sites = [];
  g.s.units = [];
  g.s.places = makePlaces(kinds.map((k, i) => box(i * 60, -150, k)), g.grid);
  assert.equal(g.s.places.length, kinds.length);
  return g;
};
const visit = (g: Game, p: Place, sec = P.time + 2) => { g.moveCommander(0, { x: p.x, y: p.y - p.w - 5 }); run(g, sec); };

test('komentaja valtaa temppelin, kauppahallin ja linnakkeen käymällä vieressä', () => {
  const g = start('temple', 'market', 'keep'), [temple, market, keep] = g.s.places!;
  const mana = g.gathering(0).mana, gold = g.income(0), cap = g.armyCap(0), eyes = g.eyes(0).length;
  visit(g, temple, 3);
  assert.equal(temple.owner, -1, 'käynti kesken');
  g.moveCommander(0, { x: 0, y: 0 });
  run(g, 2);
  assert.isUndefined(g.f(0).visit, 'poistuminen keskeyttää');
  visit(g, temple); visit(g, market); visit(g, keep);
  assert.deepEqual([temple.owner, market.owner, keep.owner], [0, 0, 0]);
  assert.closeTo(g.gathering(0).mana - mana, P.mana, 1e-9);
  assert.isAbove(g.income(0), gold);
  assert.equal(g.armyCap(0), cap + P.army);
  assert.equal(g.eyes(0).length, eyes + 1);
});

test('samaa lajia voi pitää vain rajan verran, mutta vihollisen rakennuksen voi vapauttaa', () => {
  const g = start('market', 'market', 'market', 'market', 'market'), list = g.s.places!;
  for (const p of list.slice(0, 4)) visit(g, p);
  assert.equal(held(g, 0, 'market'), P.max);
  assert.equal(list[3].owner, -1);
  assert.isNull(waitFor(g, 0, list[3]));
  list[4].owner = 1;
  visit(g, list[4]);
  assert.equal(list[4].owner, -1, 'vapautui');
});

test('vihollinen paikalla estää valtauksen', () => {
  const g = start('temple'), p = g.s.places![0];
  const foe = g.spawn('orc', -1, p.door);
  foe.guard = 999;
  for (let i = 0; i < 40; i++) { foe.x = p.x; foe.y = p.y; foe.hp = 99; g.f(0).commander.hp = 12; g.moveCommander(0, { x: p.x, y: p.y - 14 }); g.tick(0.25); }
  assert.equal(p.owner, -1);
  foe.hp = 0;
  visit(g, p);
  assert.equal(p.owner, 0);
});

test('akatemia, majatalo ja noidan torni palvelevat, ja sama palvelu on tauolla', () => {
  const g = start('academy', 'inn', 'tower', 'academy'), [school, inn, tower, other] = g.s.places!, f = g.f(0);
  const xp = f.xp;
  visit(g, school);
  assert.isAtLeast(f.xp, xp + P.xp);
  assert.isAbove(waitFor(g, 0, other)!, 0, 'toinen akatemia odottaa lajin taukoa');
  assert.isAbove(waitFor(g, 0, school)!, waitFor(g, 0, other)!);
  assert.equal(waitFor(g, 1, school), 0, 'tauko koskee vain kävijää');
  f.commander.hp = 3;
  f.gold = 100;
  const army = g.army(0).length;
  visit(g, inn);
  assert.equal(f.commander.hp, g.commanderMaxHp(0));
  assert.equal(g.army(0).length, army + 1);
  visit(g, tower);
  assert.isTrue(g.s.zones.some((z) => z.kind === 'eye' && z.side === 0));
  run(g, P.pause);
  assert.equal(waitFor(g, 0, other), 0);
  assert.isAbove(waitFor(g, 0, school)!, 0);
});

test('napautus osuu rakennukseen, ja etäisyys lasketaan seinästä vinossakin', () => {
  const g = start('inn'), p = g.s.places![0];
  assert.equal(placeAt(g, p), p);
  assert.isNull(placeAt(g, { x: p.x, y: p.y + 30 }));
  const s = Math.SQRT1_2, tilted: Place = { ...p, x: 0, y: 0, ux: s, uy: s, l: 20, w: 5 };
  assert.closeTo(toPlace(tilted, { x: 30 * s, y: 30 * s }), 10, 1e-9);
  assert.closeTo(toPlace(tilted, { x: -9 * s, y: 9 * s }), 4, 1e-9);
});

test('botit käyvät paikoissa, eikä satojen rakennusten kaupunki riko ottelua', () => {
  let owned = 0, over = 0;
  const r = runMatch({ seed: 5, places: 250, maxTime: 500, factions: [{ race: 'human', style: 'mobile' }, { race: 'orc', style: 'balanced' }], trace: (g) => {
    for (const f of g.s.factions) for (const k of ['temple', 'market', 'keep'] as const) { const n = held(g, f.id, k); owned = Math.max(owned, n); if (n > P.max) over++; }
  } });
  assert.isAbove(owned, 0);
  assert.equal(over, 0);
  assert.equal(r.factions.length, 2);
});
