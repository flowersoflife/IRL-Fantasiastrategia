// @vitest-environment jsdom
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { housesMesh, housesMeshes, rocksMesh } from './houses';

const ring = [[36, -14], [44, -14], [44, 0], [36, 0]].map(([x, y]) => ({ x, y }));

test('rakennus seisoo maassa: tyvi maan alla, katto seinien yläpuolella', () => {
  const m = housesMesh([{ ring, h: 4, kind: 'inn' }], (x) => 10 + (x - 36) / 8)!;
  m.geometry.computeBoundingBox();
  const b = m.geometry.boundingBox!;
  assert.ok(b.min.y < 10 && b.max.y > 15 && b.max.y < 24);
  assert.equal(housesMesh([], () => 0), null);
});

test('tavallinen talo on kallio ja valittu talo fantasiarakennus', () => {
  const plain = { ring, h: 4 }, inn = { ...plain, kind: 'inn' as const };
  const count = (m: { geometry: { attributes: Record<string, { count: number }> } }[]) => m.map((x) => x.geometry.attributes.position.count);
  assert.deepEqual(count(housesMeshes([inn], 1000, () => 0)), count([housesMesh([inn], () => 0)!]));
  assert.deepEqual(count(housesMeshes([plain], 1000, () => 0)), count([rocksMesh([plain], () => 0)!]));
  assert.equal(housesMeshes([plain, inn], 1000, () => 0).length, 2);
});
