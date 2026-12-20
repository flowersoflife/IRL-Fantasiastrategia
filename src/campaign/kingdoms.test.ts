import { assert, test } from 'vitest';
import { expectedDamage, magicNeed, need, strike, swarmBonus } from './combat';
import { classifyRelief, RELIEF } from './relief';
import { BUILDINGS, FIREBALL, Game, maxHp, newGame, UNITS } from './rules';
import { placeSites } from './scenario';
import { Grid, T } from './terrain';

const C = { lat: 61.8638, lon: 28.901 };
const seeded = (s = 7) => () => (s = (s * 16807) % 2147483647) / 2147483647;
const start = (cells = new Uint8Array(2500), relief?: Uint8Array, size = 500) => new Game(newGame(C, size, cells, relief), seeded());
const run = (g: Game, sec: number, each?: () => void) => { for (let t = 0; t < sec; t += 0.25) { if (each) each(); g.tick(0.25); } };

test('Kingdomsin osumarajat: 5+ − erotus, kaukohyökkäys 6+, taika spell powerin mukaan', () => {
  assert.equal(need(0), 5);
  assert.equal(need(-1), 6, '3 vs 4: hyökkääjä tarvitsee 6+');
  assert.equal(need(5), 2, 'aina vähintään 2');
  assert.equal(need(-9), 8, 'kahdeksan osuu aina');
  assert.equal(magicNeed(2), 6);
  assert.equal(magicNeed(3), 5);
  assert.equal(magicNeed(2, 1), 7, 'taikasuoja vaikeuttaa');
});

test('panssari torjuu ja elementaalinen taika ohittaa sen', () => {
  const always8 = () => 0.999;
  const r = strike({ atk: 0, def: 0, hits: 4 }, { atk: 0, def: 0, armor: 8 }, always8);
  assert.equal(r.hits, 4);
  assert.equal(r.damage, 0, 'd8 = 8 ≤ panssari 8');
  const m = strike({ atk: 0, def: 0, sp: 2, hits: 2 }, { atk: 0, def: 0, armor: 8 }, always8);
  assert.equal(m.damage, 2);
});

test('voimasuhteet kuten Kingdomsissa: ogre > örkki > miekkamies vs jousimies lähitaistelussa', () => {
  const ogre = expectedDamage(UNITS.troll.stats, UNITS.orc.stats), orc = expectedDamage(UNITS.orc.stats, UNITS.troll.stats);
  assert.ok(ogre > orc * 3, `ogre ${ogre} vs örkki ${orc}`);
  assert.ok(expectedDamage(UNITS.sword.stats, UNITS.archer.stats) > expectedDamage(UNITS.archer.stats, UNITS.sword.stats));
  assert.ok(maxHp('troll') === 4 && maxHp('sword') === 3);
});

test('metsä ja kukkula antavat puolustusta, swarm-bonus häviää haavoittuneelta joukolta', () => {
  const a = UNITS.orc.stats, t = UNITS.sword.stats;
  assert.ok(expectedDamage(a, t) > expectedDamage(a, t, { defBonus: 2 }) * 1.5);
  assert.deepEqual(swarmBonus(UNITS.sword.stats, 3), { atk: 1, def: 1, armor: 0 });
  assert.deepEqual(swarmBonus(UNITS.sword.stats, 2), { atk: 0, def: 0, armor: 0 });
});

test('korkeusmalli: kumpare on kukkula ja jyrkkä huippu vuori, tasainen pysyy tasaisena', () => {
  const n = 60, h = new Float32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    h[y * n + x] = 20 + 6 * Math.exp(-((x - 15) ** 2 + (y - 15) ** 2) / 40) + 30 * Math.exp(-((x - 45) ** 2 + (y - 45) ** 2) / 30);
  }
  const r = classifyRelief(n, h);
  assert.equal(r[15 * n + 15], RELIEF.HILL);
  assert.equal(r[45 * n + 45], RELIEF.MOUNTAIN);
  assert.equal(r[5 * n + 55], RELIEF.FLAT);
  assert.ok(classifyRelief(n, new Float32Array(n * n).fill(50)).every((v) => v === 0));
  assert.ok(classifyRelief(n, new Float32Array(3)).every((v) => v === 0), 'väärä koko = tasainen');
});

test('talous: metsä ja vuoret antavat hakkuja, pellot ja vesi ruokaa', () => {
  const half = new Uint8Array(2500).map((_, i) => (i % 50 < 25 ? T.FOREST : T.FIELD));
  const g = start(half);
  g.build('castle', { x: 0, y: 0 });
  run(g, 9);
  const mixed = g.gathering;
  assert.ok(mixed.hammers > 0.5 && mixed.food > 0.5, JSON.stringify(mixed));
  const bare = start();
  bare.build('castle', { x: 0, y: 0 });
  run(bare, 9);
  assert.ok(bare.gathering.hammers < mixed.hammers / 2, 'avomaalla vain linnan perustuotto');
  const peaks = start(new Uint8Array(2500), new Uint8Array(2500).fill(RELIEF.MOUNTAIN));
  peaks.build('castle', { x: 0, y: 0 });
  run(peaks, 9);
  assert.ok(peaks.gathering.hammers > mixed.hammers, 'vuoret tuottavat eniten hakkuja');
  const water = start(new Uint8Array(2500).map((_, i) => (i % 50 < 25 ? T.WATER : T.OPEN)));
  water.build('castle', { x: 5, y: 0 });
  run(water, 9);
  assert.ok(water.gathering.food > bare.gathering.food * 1.4, 'kalastus');
  Object.assign(g.s, { gold: 999, hammers: 999, food: 999 });
  const before = g.gathering.hammers;
  assert.equal(g.build('lumber', { x: -40, y: 0 }), null);
  run(g, 11);
  assert.ok(g.gathering.hammers > before, 'puunhakkuu tehostaa metsää');
});

test('joukot maksavat ruokaa, ja koulutus odottaa, jos ruoka loppuu', () => {
  const g = start();
  g.build('castle', { x: 0, y: 0 });
  Object.assign(g.s, { gold: 999, hammers: 999 });
  run(g, 9);
  g.build('barracks', { x: 40, y: 0 });
  g.s.warlord.gold = -1e9;
  run(g, 30, () => { g.s.food = 0; });
  assert.equal(g.army('sword').length, 0);
  g.s.food = 100;
  run(g, 1);
  assert.equal(g.army('sword').length, 1);
  assert.ok(g.s.food <= 100 - UNITS.sword.cost.food! + 1);
});

test('skenaario: kohteet pelaajien väliin, kultasuoni kukkulalle', () => {
  const grid = new Grid(1000), relief = grid.relief;
  for (let i = 0; i < relief.length; i++) { const p = grid.center(i); if (Math.hypot(p.x - 150, p.y + 150) < 50) relief[i] = RELIEF.HILL; }
  const a = { x: -300, y: -300 }, b = { x: 300, y: 300 };
  const sites = placeSites(grid, 'goldrush', a, b, () => true, seeded(), 100);
  assert.equal(sites.length, 4);
  for (const s of sites) {
    const da = Math.hypot(s.x - a.x, s.y - a.y), db = Math.hypot(s.x - b.x, s.y - b.y);
    assert.ok(da / (da + db) > 0.27 && da / (da + db) < 0.73, 'välissä');
  }
  assert.ok(sites.filter((s) => s.kind === 'gold').some((s) => grid.level(s) === RELIEF.HILL), 'kultaa kukkulalta');
});

test('kohteen valtaus tuottaa, aarteen noutaa komentaja, vartijat puolustavat', () => {
  const g = start(new Uint8Array(10000), undefined, 1000);
  g.s.scenario = 'mixed';
  g.build('castle', { x: 0, y: 0 });
  Object.assign(g.s.warlord, { gold: -1e9 });
  run(g, 9);
  assert.equal(g.s.sites.length, 4);
  const guarded = g.s.sites.find((s) => s.guards > 0)!;
  assert.equal(g.s.units.filter((u) => u.guard === guarded.id).length, guarded.guards);
  assert.equal(g.horde().length, 0, 'vartijat eivät kuulu Gorakin armeijaan');
  const mana = g.s.sites.find((s) => s.kind === 'mana')!;
  Object.assign(g.spawn('sword', 0, mana), { x: mana.x, y: mana.y });
  g.s.orders.sword = { type: 'move', x: mana.x, y: mana.y };
  run(g, 10);
  assert.equal(mana.owner, 0);
  assert.ok(g.gathering.mana > 0.3);
  const free = g.s.sites.find((s) => s.kind === 'treasure' && s.guards === 0)!;
  const gold = g.s.gold;
  g.moveCommander(free);
  run(g, 2);
  assert.ok(free.taken && g.s.gold > gold + 100);
  g.moveCommander(guarded);
  run(g, 2, () => { g.s.commander.hp = 12; });
  assert.ok(!guarded.taken, 'vartioitua aarretta ei saa ennen kuin vartijat on lyöty');
});

test('tulipallo maksaa manaa, latautuu ja osuu alueen vihollisiin', () => {
  const g = start();
  g.build('castle', { x: 0, y: 0 });
  run(g, 9);
  g.s.warlord.gold = -1e9;
  const foes = [0, 1, 2].map(() => Object.assign(g.spawn('orc', 1, { x: 40, y: 0 }), { x: 40, y: 0 }));
  g.s.mana = 5;
  assert.match(g.whyNotCast('fireball', { x: 40, y: 0 }) ?? '', /Mana/);
  g.s.mana = 100;
  assert.match(g.castFireball({ x: 200, y: 0 }) ?? '', /kaukana/);
  assert.equal(g.castFireball({ x: 40, y: 0 }), null);
  assert.equal(g.s.mana, 100 - FIREBALL.mana);
  assert.match(g.whyNotCast() ?? '', /Latautuu/);
  assert.ok(foes.some((u) => u.hp < maxHp('orc')), 'osui ainakin yhteen');
});

test('linna kukkulalla on vaikeampi valloittaa ja torni näkee kauemmas', () => {
  const flat = start(), hill = start(new Uint8Array(2500), new Uint8Array(2500).fill(RELIEF.HILL));
  for (const g of [flat, hill]) { g.build('castle', { x: 0, y: 0 }); run(g, 9); }
  const reach = (g: Game) => (g as unknown as { reach: (p: { x: number; y: number }, r: number) => number }).reach({ x: 0, y: 0 }, BUILDINGS.tower.range!);
  assert.ok(reach(hill) > reach(flat));
});
