import { expect, test } from 'vitest';
import { DECK, deckOf, drift, FLAT, islandGeometry, overHouse, spiritLift, WIDE } from './floating';

test('saari on ehjä, kapenee alas ja jää silmien yläpuolelle linnan levyisenäkin', () => {
  const p = islandGeometry(34).getAttribute('position');
  let low = 0, high = 0, wide = 0;
  for (let i = 0; i < p.count; i++) {
    expect(Number.isFinite(p.getX(i) + p.getY(i) + p.getZ(i))).toBe(true);
    low = Math.min(low, p.getY(i));
    high = Math.max(high, p.getY(i));
    if (p.getY(i) < -0.45) wide = Math.max(wide, Math.hypot(p.getX(i), p.getZ(i)));
  }
  expect(high).toBeLessThan(0.05);
  expect(wide).toBeLessThan(0.6);
  // Linnan säde kulmineen 14,3 m
  expect(DECK + low * 14.3 * WIDE).toBeGreaterThan(4);
});

test('henget eivät keinuessaankaan kosketa maata', () => {
  for (const size of [0.9, 1.2, 2.4]) for (let t = 0; t < 60; t += 0.5) {
    const d = drift(t, 2);
    expect(spiritLift(size) + d.up).toBeGreaterThan(1);
    expect(Math.hypot(d.x, d.y)).toBeLessThan(0.3);
  }
});

test('pienempi saari jää silmien yläpuolelle ja talon päällä leijuva katon yläpuolelle', () => {
  const p = islandGeometry(18).getAttribute('position');
  let low = 0;
  for (let i = 0; i < p.count; i++) low = Math.min(low, p.getY(i));
  for (const r of [3, 6, 8, 10.5, 15]) {
    expect(deckOf(r) + low * r * WIDE * FLAT).toBeGreaterThan(2);
    for (const h of [3, 8, 25]) expect(overHouse(h, r) + low * r * WIDE * FLAT).toBeGreaterThan(h);
  }
});
