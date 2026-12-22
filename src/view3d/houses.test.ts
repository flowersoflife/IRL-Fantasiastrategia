// @vitest-environment jsdom
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { fitBox, housesMesh, housesMeshes, rocksMesh } from './houses';

const turned = (w: number, h: number, a: number) => [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => ({ x: 40 + (x * Math.cos(a) - y * Math.sin(a)) / 2, y: -7 + (x * Math.sin(a) + y * Math.cos(a)) / 2 }));

test('talon suunta ja mitat löytyvät vinosta suorakaiteesta', () => {
  const b = fitBox(turned(8, 14, 0.4));
  assert.ok(Math.abs(b.long - 14) < 1e-6 && Math.abs(b.wide - 8) < 1e-6);
  assert.ok(Math.abs(b.cx - 40) < 1e-6 && Math.abs(b.cy + 7) < 1e-6);
  assert.ok(Math.abs(Math.abs(b.ux * Math.cos(0.4) + b.uy * Math.sin(0.4))) < 1e-6);
});

test('talo seisoo maassa ja katto on seinien yläpuolella, seinät katsovat ulos', () => {
  const m = housesMesh([{ ring: turned(8, 14, 0), h: 4 }], () => 10)!;
  m.geometry.computeBoundingBox();
  const b = m.geometry.boundingBox!;
  assert.ok(b.min.y < 10 && b.max.y > 14 && b.max.y < 20);
  const p = m.geometry.attributes.position, n = m.geometry.attributes.normal;
  for (let i = 0; i < 24; i++) assert.ok((p.getX(i) - 40) * n.getX(i) + (p.getZ(i) - 7) * n.getZ(i) > 0);
  assert.equal(housesMesh([], () => 0), null);
});

test('tavallinen talo on kallio ja erikoispaikaksi merkitty talo', () => {
  const plain = { ring: turned(8, 14, 0), h: 4 }, special = { ...plain, special: true };
  const count = (m: { geometry: { attributes: Record<string, { count: number }> } }[]) => m.map((x) => x.geometry.attributes.position.count);
  assert.deepEqual(count(housesMeshes([special], 1000, () => 0)), count([housesMesh([plain], () => 0)!]));
  assert.deepEqual(count(housesMeshes([plain], 1000, () => 0)), count([rocksMesh([plain], () => 0)!]));
  assert.equal(housesMeshes([plain, special], 1000, () => 0).length, 2);
});
