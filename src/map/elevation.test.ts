import assert from 'node:assert/strict';
import { test } from 'vitest';
import { shade } from '../campaign/buildingArt';
import { slopes } from './elevation';

test('kaltevuus on metriä metrillä: itään nouseva rinne', () => {
  const w = 16, raw = Float32Array.from({ length: w * w }, (_, i) => (i % w) * 2);
  const { gx, gy } = slopes(raw, w, 20), mid = 8 * w + 8;
  assert.ok(Math.abs(gx[mid] - 0.1) < 1e-6);
  assert.equal(gy[mid], 0);
});

test('päällekkäiset ikkunat antavat saman kaltevuuden, joten tiilien väliin ei tule saumaa', () => {
  const h = (x: number, y: number) => Math.sin(x * 0.7) * 5 + Math.cos(y * 0.5 + x * 0.2) * 4, w = 24;
  const cut = (ox: number) => slopes(Float32Array.from({ length: w * w }, (_, i) => h(ox + (i % w), Math.floor(i / w))), w, 19);
  const a = cut(0), b = cut(12), row = 10 * w;
  for (let x = 16; x < 20; x++) assert.ok(Math.abs(a.gx[row + x] - b.gx[row + x - 12]) < 1e-5);
});

test('sävyn tummennus ja vaalennus', () => {
  assert.equal(shade('#808080', -1), '#000000');
  assert.equal(shade('#808080', 1), '#ffffff');
  assert.equal(shade('#2563eb', 0), '#2563eb');
});
