// @vitest-environment jsdom
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { housesMesh, housesMeshes, landmarks, rocksMesh, toWall } from './houses';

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

test('kameranäkymän rakennukset: vain valitut talot, talon kohdalla ja huippu katossa', () => {
  const list = landmarks([{ ring, h: 4 }, { ring, h: 4, kind: 'inn' }, { ring: ring.map((p) => ({ x: p.x + 50, y: p.y })), h: 6, kind: 'temple' }], () => 10);
  assert.equal(list.length, 2);
  assert.ok(Math.abs(list[0].x - 40) < 2 && Math.abs(list[0].y + 7) < 2 && list[0].top > 14);
  assert.equal(list[0].mesh.material, list[1].mesh.material);
});

test('etäisyys seinään', () => {
  assert.equal(toWall(ring, { x: 40, y: -7 }), 0);
  assert.equal(toWall(ring, { x: 30, y: -7 }), 6);
  assert.equal(toWall([...ring].reverse(), { x: 47, y: 4 }), 5);
});

test('rinteessä kameranäkymän rakennus on kulmien keskikorkeudella ja tyvi ulottuu maan alle', () => {
  const slope = (x: number) => 10 + (x - 36) / 4, house = { ring, h: 4, kind: 'inn' as const }, [l] = landmarks([house], slope), map = housesMesh([house], slope)!;
  map.geometry.computeBoundingBox();
  assert.ok(Math.abs(map.geometry.boundingBox!.max.y - l.top - 1) < 1e-3);
  assert.ok(l.mesh.geometry.boundingBox!.min.y < 9);
  assert.equal(l.mesh.children[0], l.shade);
});
