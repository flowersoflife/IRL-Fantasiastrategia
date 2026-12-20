import { describe, expect, it } from 'vitest';
import { deltaAngleDegrees, distanceMeters, fromLocalMeters } from '../core/geo';
import { HeadingFilter } from './headingFilter';
import { GpsKalmanFilter } from './kalman';

const O = { lat: 60.45, lon: 22.27 };

function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
}
function gauss(r: () => number) {
  return Math.sqrt(-2 * Math.log(1 - r())) * Math.sin(2 * Math.PI * r());
}

describe('GpsKalmanFilter', () => {
  it('reduces error of stationary noisy GPS', () => {
    const r = rng(42), f = new GpsKalmanFilter();
    let raw = 0, filt = 0;
    for (let i = 0; i < 120; i++) {
      const p = fromLocalMeters(O, { x: gauss(r) * 8, y: gauss(r) * 8 });
      f.process(p, 8, i);
      if (i < 20) continue;
      raw += distanceMeters(O, p);
      filt += distanceMeters(O, f.estimate);
    }
    expect(filt).toBeLessThan(raw * 0.5);
  });
  it('follows a walking player', () => {
    const f = new GpsKalmanFilter();
    for (let t = 0; t <= 60; t++) f.process(fromLocalMeters(O, { x: 0, y: 1.4 * t }), 5, t);
    expect(distanceMeters(fromLocalMeters(O, { x: 0, y: 84 }), f.estimate)).toBeLessThan(6);
  });
  it('rejects very inaccurate sample', () => {
    const f = new GpsKalmanFilter();
    f.process(O, 5, 0);
    expect(f.process(fromLocalMeters(O, { x: 300, y: 0 }), 200, 1)).toBe(false);
    expect(distanceMeters(O, f.estimate)).toBeLessThan(0.01);
  });
});

describe('HeadingFilter', () => {
  it('wraps across north', () => {
    const f = new HeadingFilter();
    f.process(350, 0);
    for (let i = 1; i <= 40; i++) f.process(10, i * 0.05);
    expect(Math.abs(deltaAngleDegrees(f.value, 10))).toBeLessThan(1);
  });
  it('smooths jitter', () => {
    const r = rng(1), f = new HeadingFilter();
    let max = 0;
    for (let i = 0; i < 200; i++) {
      f.process(90 + gauss(r) * 8, i * 0.05);
      if (i > 40) max = Math.max(max, Math.abs(deltaAngleDegrees(90, f.value)));
    }
    expect(max).toBeLessThan(8);
  });
});
