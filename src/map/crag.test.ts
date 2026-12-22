import assert from 'node:assert/strict';
import { test } from 'vitest';
import { crag, ringArea, type Point } from './crag';

// L-kirjaimen muotoinen talo
const L = [[0, 0], [24, 0], [24, 9], [10, 9], [10, 30], [0, 30]].map(([x, y]) => ({ x, y }));

test('kallio on umpinainen: jokainen sivu on kahden pinnan yhteinen, paitsi maassa', () => {
  const sides = new Map<string, number>(), name = (p: Point) => p.map((v) => v.toFixed(6)).join();
  for (const f of crag(L, 6)) for (const [a, b] of [[f.a, f.b], [f.b, f.c], [f.c, f.a]]) {
    if (!a[2] && !b[2]) continue;
    const forth = `${name(a)}|${name(b)}`, back = `${name(b)}|${name(a)}`;
    if (sides.has(back)) sides.set(back, sides.get(back)! - 1); else sides.set(forth, (sides.get(forth) ?? 0) + 1);
  }
  assert.ok([...sides.values()].every((n) => n === 0));
});

test('kallio peittää talon pohjan, ei leviä kauas ja on sama joka kerta', () => {
  const list = crag(L, 6), tops = list.filter((f) => f.top);
  const area = tops.reduce((s, f) => s + ringArea([f.a, f.b, f.c].map(([x, y]) => ({ x, y }))), 0);
  assert.ok(area > ringArea(L) * 0.7 && area < ringArea(L) * 1.1, String(area));
  for (const f of list) for (const [x, y, z] of [f.a, f.b, f.c]) assert.ok(x > -2.5 && x < 26.5 && y > -2.5 && y < 32.5 && z >= 0 && z < 6 * 1.6);
  assert.ok(new Set(tops.map((f) => f.a[2].toFixed(2))).size > 10);
  // Reunan kapeat suikaleet voivat taittua lohkeamiksi, mutta niitä on lakea vain hiven
  const folded = tops.reduce((s, f) => s + Math.max(0, -ringArea([f.a, f.b, f.c].map(([x, y]) => ({ x, y })))), 0);
  assert.ok(folded < area * 0.03, String(folded));
  assert.deepEqual(crag([...L].reverse(), 6).length, list.length);
  assert.deepEqual(crag(L, 6), list);
  assert.equal(crag(L.slice(0, 2), 6).length, 0);
});
