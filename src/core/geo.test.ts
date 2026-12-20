import { describe, expect, it } from 'vitest';
import { GameArea } from './gameArea';
import { bearingDegrees, deltaAngleDegrees, distanceMeters, fromLocalMeters, toLocalMeters } from './geo';

const O = { lat: 60.45, lon: 22.27 };

describe('geo', () => {
  it('one minute of latitude ≈ 1853 m', () => {
    expect(distanceMeters(O, { lat: O.lat + 1 / 60, lon: O.lon })).toBeCloseTo(1853, -1);
  });
  it('bearing to east is 90°', () => {
    expect(bearingDegrees(O, fromLocalMeters(O, { x: 500, y: 0 }))).toBeCloseTo(90, 0);
  });
  it('local round trip', () => {
    const v = { x: -321.5, y: 487.25 };
    const b = toLocalMeters(O, fromLocalMeters(O, v));
    expect(Math.hypot(b.x - v.x, b.y - v.y)).toBeLessThan(0.01);
  });
  it('local matches haversine within 1 m', () => {
    expect(distanceMeters(O, fromLocalMeters(O, { x: 400, y: 400 }))).toBeCloseTo(Math.SQRT2 * 400, 0);
  });
  it.each([[350, 10, 20], [10, 350, -20], [0, 180, 180]])('deltaAngle %d→%d = %d', (a, b, e) => {
    expect(deltaAngleDegrees(a, b)).toBeCloseTo(e, 9);
  });
  it('game area contains center but not outside', () => {
    const a = new GameArea(O);
    expect(a.contains(O)).toBe(true);
    expect(a.contains(a.toGeo({ x: 600, y: 0 }))).toBe(false);
  });
});
