import { assert, test, vi } from 'vitest';
import { fromLocalMeters } from '../core/geo';
import { buildGrid, fetchFromOverpass, Grid, joinRings, overpassQuery, T, type OsmElement } from './terrain';
import { Game, newGame, PLAYER_UNITS, UNITS } from './rules';
import { Cover, coverOfColor } from '../map/landCover';
import { tilesFor } from './vectorTiles';

const C = { lat: 61.8638, lon: 28.901 };
type P = number[];
const way = (tags: Record<string, string>, ...p: P[]): OsmElement => ({ type: 'way', tags, geometry: p.map(([x, y]) => fromLocalMeters(C, { x, y })) });
const box = (x0: number, y0: number, x1: number, y1: number): P[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const at = (g: Grid, x: number, y: number) => g.type({ x, y });
const seeded = () => { let s = 7; return () => (s = s * 16807 % 2147483647) / 2147483647; };
const start = (cells = new Uint8Array(2500), size = 500) => new Game(newGame(C, size, cells), seeded());
const run = (g: Game, sec: number, each?: () => void) => { for (let t = 0; t < sec; t += 0.25) { if (each) each(); g.tick(0.25); } };

test('maasto: alueet, ojat ja silta', () => {
  const g = buildGrid(C, 400, [
    way({ landuse: 'forest' }, ...box(-200, 0, 0, 200)), way({ landuse: 'farmland' }, ...box(0, 0, 200, 200)),
    way({ waterway: 'river' }, [-200, -55], [200, -55]), way({ waterway: 'ditch' }, [-200, -105], [200, -105]),
    way({ highway: 'residential' }, [55, -200], [55, 190]),
  ]);
  assert.equal(at(g, -105, 105), T.FOREST);
  assert.equal(at(g, 105, 105), T.FIELD);
  assert.equal(at(g, -105, -55), T.WATER);
  assert.equal(at(g, -105, -105), T.DITCH);
  assert.equal(at(g, 55, -55), T.ROAD, 'tie menee joen yli');
});

test('meri täyttyy rantaviivan oikealta puolelta', () => {
  const g = buildGrid(C, 400, [way({ natural: 'coastline' }, [-300, 0], [300, 0])]);   // itään kuljettaessa oikea = etelä
  assert.equal(at(g, 0, -150), T.WATER);
  assert.equal(at(g, 0, 150), T.OPEN);
  const island = buildGrid(C, 400, [way({ natural: 'coastline' }, ...box(-100, -100, 100, 100))]);   // vastapäivään: maa sisällä
  assert.equal(at(island, 0, 0), T.OPEN);
  assert.equal(at(island, 170, 170), T.WATER);
});

test('relaation osat ja saari järvessä', () => {
  const p = (x: number, y: number) => ({ x, y });
  const r = joinRings([[p(0, 0), p(9, 0)], [p(0, 9), p(9, 0)], [p(0, 9), p(0, 0)]]);
  assert.equal(r.length, 1);
  assert.equal(r[0].length, 4);
  const m = (q: P[]) => ({ type: 'way', geometry: way({}, ...q).geometry });
  const g = buildGrid(C, 400, [{ type: 'relation', tags: { natural: 'water' }, members: [m(box(-150, -150, 150, 150)), m(box(-40, -40, 40, 40))] }]);
  assert.equal(at(g, 100, 100), T.WATER);
  assert.equal(at(g, 0, 0), T.OPEN);
});

test('vesi estää kulun, silta avaa sen', () => {
  const g = new Grid(200);
  for (let x = 0; x < 20; x++) g.cells[10 * 20 + x] = T.WATER;
  const a = g.index({ x: 0, y: -95 }), b = g.index({ x: 0, y: 95 });
  assert.equal(g.distanceField(b)[a], Infinity);
  g.cells[10 * 20 + 19] = T.ROAD;
  assert.ok(isFinite(g.distanceField(b)[a]));
});

test('rakentaminen vaatii, että komentaja on lähellä', () => {
  const g = start();
  assert.match(g.build('tower', { x: 0, y: 0 }) ?? '', /linna/i);
  assert.match(g.build('castle', { x: 200, y: 0 }) ?? '', /kaukana/);
  g.grid.cells[g.grid.index({ x: 30, y: 0 })] = T.WATER;
  assert.match(g.build('castle', { x: 30, y: 0 }) ?? '', /vesi/);
  assert.equal(g.build('castle', { x: 0, y: 0 }), null);
  assert.ok(g.fortress && g.s.phase === 'play');
  Object.assign(g.s, { gold: 1000, hammers: 1000 });
  run(g, 11);
  assert.match(g.build('tower', { x: 0, y: 90 }) ?? '', /kaukana/);
  assert.equal(g.upgradeRange(), null);
  assert.equal(g.build('tower', { x: 0, y: 90 }), null);
});

test('tie on nopeampi kuin metsä', () => {
  const time = (type: number) => {
    const g = start(new Uint8Array(2500).fill(type)), u = g.spawn('sword', 0, { x: -200, y: 5 });
    let t = 0;
    while (u.x < 100 && t < 2000) { g.stepTowards(u, { x: 195, y: 5 }, UNITS.sword.speed * 0.25); t += 0.25; }
    return t;
  };
  assert.ok(time(T.ROAD) * 2 < time(T.FOREST));
});

test('joukot kiertävät veden eivätkä koskaan mene siihen', () => {
  const g = start();
  for (let y = 0; y < 45; y++) g.grid.cells[y * 50 + 25] = T.WATER;
  g.build('castle', { x: -30, y: 0 });
  run(g, 11);
  const u = g.spawn('sword', 0, { x: -30, y: 0 });
  g.s.buildings = g.s.buildings.map(b => b.type === 'fortress' ? { ...b, x: -240, y: -240 } : b);
  Object.assign(g.s.warlord, { x: -240, y: -240, goal: { x: -240, y: -240 } });
  g.command({ type: 'move', x: 150, y: -100 });
  g.s.warlord.gold = -1e9;
  run(g, 500, () => { for (const q of g.s.units) assert.ok(g.grid.passable(g.grid.index(q))); });
  assert.ok(Math.hypot(u.x - 150, u.y + 100) < 40, 'pääsi perille');
});

test('puolustamaton linna häviää lopulta', () => {
  const g = start();
  g.build('castle', { x: 0, y: 0 });
  run(g, 3000);
  assert.equal(g.s.phase, 'lost');
});

test('rakennukset tuottavat joukkoja itsestään, ja armeija voittaa linnakkeen', () => {
  const g = start();
  g.build('castle', { x: 0, y: 0 });
  Object.assign(g.s, { gold: 5000, hammers: 5000, food: 5000, mana: 5000 });
  run(g, 9);
  for (const [type, x, y] of [['barracks', 40, 0], ['range', -40, 0], ['stable', 0, 40], ['mages', 0, -40], ['barracks', 40, 40]] as const) assert.equal(g.build(type, { x, y }), null);
  run(g, 110);
  assert.ok(PLAYER_UNITS.every((t) => g.army(t).length > 0), 'jokaista lajia syntyi');
  assert.ok(g.army('sword').length <= 12, 'katto pitää');
  g.command({ type: 'attack' });
  run(g, 1500);
  assert.equal(g.s.phase, 'won');
});

test('käsky koskee vain valittua joukkolajia', () => {
  const g = start();
  g.build('castle', { x: 0, y: 0 });
  g.s.warlord.gold = -1e9;
  run(g, 9);
  const sword = g.spawn('sword', 0, { x: 0, y: 0 }), archer = g.spawn('archer', 0, { x: 0, y: 0 });
  const away = { x: -Math.sign(g.fortress!.x || 1) * 100, y: -Math.sign(g.fortress!.y || 1) * 100 };
  g.command({ type: 'move', ...away }, 'sword');
  run(g, 120);
  assert.ok(Math.hypot(sword.x - away.x, sword.y - away.y) < 40);
  assert.ok(Math.hypot(archer.x, archer.y) < 60);
});

test('komentajan kaatuminen on aina häviö', () => {
  const g = start();
  g.build('castle', { x: 0, y: 0 });
  run(g, 9);
  g.s.commander.hp = 0.1;
  const orc = g.spawn('orc', 1, g.s.commander);
  Object.assign(orc, { x: g.s.commander.x, y: g.s.commander.y, hp: 1e6 });
  run(g, 3);
  assert.equal(g.s.phase, 'lost');
  assert.match(g.s.reason ?? '', /Komentaja/);
});

test('Gorak liikkuu, rakennuttaa ja hyökkää, ja hänen kaatumisensa on voitto', () => {
  const g = start(), seen: string[] = [];
  g.build('castle', { x: 0, y: 0 });
  run(g, 9);
  g.castle!.hp = 1e9;
  const w = g.s.warlord, from = { x: w.x, y: w.y };
  let moved = 0;
  run(g, 260, () => { g.s.commander.hp = 12; moved = Math.max(moved, Math.hypot(w.x - from.x, w.y - from.y)); seen.push(...g.events.splice(0)); assert.ok(g.grid.passable(g.grid.index(w))); });
  assert.ok(moved > 25);
  assert.ok(g.s.buildings.filter((b) => b.side === 1).length >= 3);
  assert.ok(seen.some((e) => /Gorak hyökkää/.test(e)));
  g.s.units = [];
  w.hp = 0.1;
  for (let k = 0; k < 4; k++) Object.assign(g.spawn('sword', 0, w), { x: w.x, y: w.y, hp: 1e6 });
  run(g, 30);
  assert.equal(w.down, true);
  assert.equal(g.s.phase, 'won');
  assert.match(g.s.reason ?? '', /Gorak/);
});

test('tallennettua peliä voi jatkaa', () => {
  const g = start();
  g.build('castle', { x: 0, y: 0 });
  run(g, 130);
  const h = new Game(JSON.parse(JSON.stringify(g.s)), seeded());
  run(h, 10);
  assert.ok(h.s.time > g.s.time && h.s.units.length > 0);
});

test('karttakysely rajataan alueeseen', () => assert.match(overpassQuery(C, 1000), /\(61\.\d{5},28\.\d{5},61\.\d{5},28\.\d{5}\).*out geom;$/));

test('maaston haku: virheellinen ja jumittava palvelin ohitetaan', async () => {
  const elements = [way({ highway: 'residential' }, [-400, 0], [400, 0])];
  let calls = 0;
  vi.stubGlobal('fetch', () => {
    calls++;
    if (calls === 1) return Promise.resolve(new Response('<?xml virhe', { status: 200 }));
    if (calls === 2) return new Promise(() => {});
    return Promise.resolve(new Response(JSON.stringify({ elements })));
  });
  const g = await fetchFromOverpass(C, 1000, 30);
  assert.equal(calls, 3);
  assert.equal(at(g, 0, 0), T.ROAD);
  vi.stubGlobal('fetch', () => Promise.resolve(new Response('ruuhka', { status: 502 })));
  assert.equal(await fetchFromOverpass(C, 1000, 6).then(() => 'ok', () => 'virhe'), 'virhe');
  vi.unstubAllGlobals();
});

test('vektoritiilet: 1 km alue osuu muutamaan tiileen', () => {
  const tiles = tilesFor({ lat: 60.4518, lon: 22.2666 }, 1000);
  assert.ok(tiles.length >= 1 && tiles.length <= 4);
  assert.deepEqual(tilesFor({ lat: 0.001, lon: 0.001 }, 10), [{ x: 8192, y: 8191 }]);
});

test('maanpeite: metsä tulee pohjalle ja tie sen päälle', () => {
  const g = buildGrid(C, 1000, [way({ highway: 'residential' }, [-400, 0], [400, 0])], () => T.FOREST);
  assert.equal(at(g, 0, 0), T.ROAD);
  assert.equal(at(g, 0, 200), T.FOREST);
  assert.equal(coverOfColor(0x00, 0xa5, 0x00), Cover.FOREST);
  assert.equal(coverOfColor(0xe4, 0xf1, 0xfd), Cover.NONE);
});
