// @vitest-environment jsdom
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { photoZoom, pieceOf } from './aerial';
import { mercatorPx } from './mercator';

const missing = (from: number) => async (z: number, x: number, y: number) => {
  if (z >= from) throw new Error('404');
  return { at: [z, x, y] } as unknown as CanvasImageSource;
};

test('puuttuva tiili leikataan karkeammasta tiilestä oikeasta kohdasta', async () => {
  const p = await pieceOf(missing(17), 18, 1003, 2006);
  assert.deepEqual((p.img as unknown as { at: number[] }).at, [16, 250, 501]);
  assert.deepEqual([p.x, p.y, p.size], [192, 128, 64]);
});

test('olemassa oleva tiili käytetään kokonaan, ja täysin puuttuva alue on virhe', async () => {
  const p = await pieceOf(missing(19), 18, 5, 6);
  assert.deepEqual([p.x, p.y, p.size], [0, 0, 256]);
  await assert.rejects(pieceOf(missing(0), 18, 5, 6));
});

test('zoom valitaan pinnan tarkkuuden mukaan eikä ylitä lähteen rajaa', () => {
  assert.equal(photoZoom(60.5, 1000, 3072, 19), 18);
  assert.equal(photoZoom(60.5, 2000, 3072, 19), 17);
  assert.equal(photoZoom(60.5, 1000, 3072, 16), 16);
});

test('Web Mercator: nollapiste on kartan keskellä', () => {
  const p = mercatorPx({ lat: 0, lon: 0 }, 1);
  assert.ok(Math.abs(p.x - 256) < 1e-6 && Math.abs(p.y - 256) < 1e-6);
});
