import { assert, test, vi } from 'vitest';
import { fromLocalMeters } from '../core/geo';
import { buildGrid, fetchFromOverpass, Grid, joinRings, overpassQuery, T, type OsmElement } from './terrain';
import { Cover, coverOfColor } from '../map/landCover';
import { tilesFor } from './vectorTiles';

const C = { lat: 61.8638, lon: 28.901 };
type P = number[];
const way = (tags: Record<string, string>, ...p: P[]): OsmElement => ({ type: 'way', tags, geometry: p.map(([x, y]) => fromLocalMeters(C, { x, y })) });
const box = (x0: number, y0: number, x1: number, y1: number): P[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const at = (g: Grid, x: number, y: number) => g.type({ x, y });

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
