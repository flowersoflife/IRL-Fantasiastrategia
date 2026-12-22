import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { VectorTile } from '@mapbox/vector-tile';
import { ringArea } from './crag';
import { fantasyBuilding, fitBox, wings } from './fantasyBuildings';
import { footprints, type LandmarkKind } from './landmarks';

const turned = (w: number, h: number, a: number) => [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => ({ x: 40 + (x * Math.cos(a) - y * Math.sin(a)) / 2, y: -7 + (x * Math.sin(a) + y * Math.cos(a)) / 2 }));

const L = [[0, 0], [30, 0], [30, 9], [10, 9], [10, 26], [0, 26]].map(([x, y]) => ({ x, y }));
const KINDS: LandmarkKind[] = ['temple', 'academy', 'keep', 'market', 'inn', 'tower'];

test('talon suunta ja mitat löytyvät vinosta suorakaiteesta', () => {
  const b = fitBox(turned(8, 14, 0.4));
  assert.ok(Math.abs(b.long - 14) < 1e-6 && Math.abs(b.wide - 8) < 1e-6);
  assert.ok(Math.abs(b.cx - 40) < 1e-6 && Math.abs(b.cy + 7) < 1e-6);
  assert.ok(Math.abs(Math.abs(b.ux * Math.cos(0.4) + b.uy * Math.sin(0.4))) < 1e-6 && b.ux >= 0);
});

test('L-talo jakautuu siipiin, jotka täyttävät pohjan eivätkä mene päällekkäin', () => {
  const list = wings(L), sum = list.reduce((s, b) => s + b.long * b.wide, 0);
  assert.equal(list.length, 2);
  assert.ok(sum > ringArea(L) * 0.85 && sum < ringArea(L) * 1.1, String(sum));
  assert.equal(wings(turned(8, 14, 0.4)).length, 1);
});

test('jokainen laji pysyy oikean talon pohjalla kaikissa ko\'oissa', () => {
  for (const kind of KINDS) for (const [w, h] of [[5, 7], [9, 14], [18, 60], [70, 110]]) {
    const ring = turned(w, h, 0.4), faces = fantasyBuilding(ring, 6, kind), xs = ring.map((p) => p.x), ys = ring.map((p) => p.y);
    assert.ok(faces.length > 15 && faces.length < 1500, `${kind} ${w}: ${faces.length}`);
    for (const f of faces) for (const [x, y, z] of f.pts) {
      assert.ok(x > Math.min(...xs) - 1.6 && x < Math.max(...xs) + 1.6 && y > Math.min(...ys) - 1.6 && y < Math.max(...ys) + 1.6, `${kind} ${w}`);
      assert.ok(Number.isFinite(z) && z >= 0 && z < 45, `${kind} ${w}: ${z}`);
    }
  }
});

test('kirkosta tulee temppeli, vaikka samassa talossa olisi kahvila, ja vaja jää kallioksi', () => {
  const layer = (list: { type: number; cls?: string; geo: number[][][] }[]) => ({ extent: 4096, length: list.length, feature: (i: number) => ({ type: list[i].type, properties: { class: list[i].cls }, loadGeometry: () => list[i].geo.map((l) => l.map(([x, y]) => ({ x, y }))) }) });
  const box = (x: number, s: number) => [[x, 100], [x + s, 100], [x + s, 100 + s], [x, 100 + s], [x, 100]];
  const tile = { layers: { building: layer([{ type: 3, geo: [box(100, 60), box(400, 12)] }]), poi: layer([{ type: 1, cls: 'cafe', geo: [[[120, 120]]] }, { type: 1, cls: 'place_of_worship', geo: [[[130, 130]]] }, { type: 1, cls: 'shop', geo: [[[405, 105]]] }]) } };
  const kinds = () => footprints(tile as unknown as VectorTile, 1, 1, 0.3).map((f) => f.kind);
  assert.deepEqual(kinds(), ['temple', null]);
  // Sama talo osana isompaa: koko talo on temppeli eikä osaa piirretä erikseen. Tiilen reunan leikkaama jää kallioksi.
  tile.layers.building = layer([{ type: 3, geo: [box(100, 60)] }, { type: 3, geo: [box(90, 100)] }, { type: 3, geo: [box(4060, 100)] }]);
  assert.deepEqual(kinds(), ['temple', null]);
});
