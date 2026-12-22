import assert from 'node:assert/strict';
import { test } from 'vitest';
import { applyCanopy } from '../campaign/vectorTiles';
import { Grid, T } from '../campaign/terrain';
import { CANOPY_STEP, canopyShare, findTrees, type Canopy } from './trees';

/** Kartionmuotoisia latvoja: [sarake, rivi pohjoisesta, korkeus m]. */
function crowns(n: number, list: [number, number, number][]): Canopy {
  const h = new Uint8Array(n * n);
  for (const [cx, cy, top] of list) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    h[y * n + x] = Math.max(h[y * n + x], Math.max(0, top - Math.hypot(x - cx, y - cy) * 3) / CANOPY_STEP);
  }
  return { n, size: n, h };
}

test('jokaisesta latvasta tulee yksi puu oikeaan paikkaan ja oikean korkuisena', () => {
  const t = findTrees(crowns(40, [[10, 10, 18], [16, 10, 12], [30, 32, 24]])).sort((a, b) => a.h - b.h);
  assert.equal(t.length, 3);
  assert.deepEqual([t[0].x, t[0].y], [-3.5, 9.5]);
  assert.deepEqual([t[2].x, t[2].y], [10.5, -12.5]);
  assert.ok(Math.abs(t[2].h - 24) < 0.2);
});

test('tasaisesta latvasta tulee yksi puu, ja pensaikko jää pois', () => {
  const flat = crowns(20, []);
  for (let y = 9; y < 12; y++) for (let x = 9; x < 12; x++) flat.h[y * 20 + x] = 100;
  assert.equal(findTrees(flat).length, 1);
  assert.equal(findTrees(crowns(20, [[10, 10, 2.5]])).length, 0);
});

test('metsäruudut seuraavat latvustoa, tiet ja vesi säilyvät', () => {
  const c = crowns(100, []);
  for (let y = 0; y < 50; y++) c.h.fill(150, y * 100, y * 100 + 100);   // pohjoispuoli metsää
  const share = canopyShare(c, 10), g = new Grid(100);
  g.cells.fill(T.FOREST, 0, 10);
  g.cells[95] = T.ROAD;
  g.cells[96] = T.WATER;
  applyCanopy(g, share);
  assert.equal(g.cells[5], T.OPEN);
  assert.equal(g.cells[90], T.FOREST);
  assert.deepEqual([g.cells[95], g.cells[96]], [T.ROAD, T.WATER]);
  assert.ok(g.dense[90] > 0);
});
