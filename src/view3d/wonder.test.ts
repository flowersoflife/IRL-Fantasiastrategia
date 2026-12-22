import { describe, expect, it } from 'vitest';
import type { Vec2 } from '../core/geo';
import { clean, grow, PALETTES, wonderCastle, wonderFire, type Wonder } from './wonderShapes';

const rect = (w: number, d: number, x = 0, y = 0): Vec2[] => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + d }, { x, y: y + d }];
const L: Vec2[] = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 10 }, { x: 12, y: 10 }, { x: 12, y: 28 }, { x: 0, y: 28 }];
const HOUSES: [string, Vec2[], number][] = [['vaja', rect(4, 5), 3], ['omakotitalo', rect(12, 9, 200, -80), 6], ['L-talo', L, 7], ['myötäpäivään', [...L].reverse(), 7], ['kerrostalo', rect(70, 14), 18], ['halli', rect(120, 80), 10], ['kolmio', [{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 4, y: 8 }], 5]];

const box = (w: Wonder) => { w.geo.computeBoundingBox(); return w.geo.boundingBox!; };
const sane = (w: Wonder) => {
  const p = w.geo.getAttribute('position').array as Float32Array, idx = w.geo.index!.array;
  expect(p.every(Number.isFinite)).toBe(true);
  expect(Math.max(...Array.from(idx).filter((_, i) => i % 3 === 0))).toBeLessThan(p.length / 3);
};

describe('ihmettelytilan rakennukset', () => {
  it.each(HOUSES)('%s: linna peittää oikean talon joka suunnasta', (_, ring, h) => {
    for (const fine of [true, false]) {
      const w = wonderCastle(ring, h, -0.8, fine), b = box(w), c = w.center;
      sane(w);
      for (const p of ring) {
        expect(p.x - c.x).toBeGreaterThan(b.min.x); expect(p.x - c.x).toBeLessThan(b.max.x);
        expect(c.y - p.y).toBeGreaterThan(b.min.z); expect(c.y - p.y).toBeLessThan(b.max.z);
      }
      expect(b.max.y).toBeGreaterThan(h * 1.3);
      expect(b.min.y).toBeLessThan(-0.8);   // muuri jatkuu rinteen alareunaan asti
      expect(w.top).toBeGreaterThanOrEqual(b.max.y - 3);
    }
  });
  it.each(HOUSES)('%s: taikatuli nousee talon yli', (_, ring, h) => {
    const w = wonderFire(ring, h, 0, true);
    sane(w);
    expect(box(w).max.y).toBeGreaterThan(h);
    w.flames.computeBoundingBox();
    expect(w.flames.boundingBox!.max.y).toBeGreaterThan(h * 1.5);
  });
  it('kaukainen linna on selvästi kevyempi', () => {
    const tri = (fine: boolean) => wonderCastle(rect(14, 10), 6, 0, fine).geo.index!.count / 3;
    expect(tri(false)).toBeLessThan(2000);
    expect(tri(true)).toBeLessThan(12000);
    expect(tri(true)).toBeGreaterThan(tri(false) * 3);
  });
  it('sama talo saa aina saman linnan, ja kaikki tyylit toimivat', () => {
    expect(wonderCastle(L, 6, 0, true).top).toBe(wonderCastle(L, 6, 0, true).top);
    PALETTES.forEach((p, i) => expect(wonderCastle(L, 6, 0, false, i).magic).toBe(p.magic));
  });
  it('pohja siistiytyy ja kasvaa ulospäin', () => {
    expect(clean([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 10, y: 10.1 }, { x: 0, y: 10 }])).toHaveLength(4);
    const g = grow(rect(10, 10), 1);
    expect(g[0].x).toBeCloseTo(-1); expect(g[0].y).toBeCloseTo(-1); expect(g[2].x).toBeCloseTo(11);
  });
});
