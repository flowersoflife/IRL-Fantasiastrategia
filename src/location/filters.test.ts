import { describe, expect, it } from 'vitest';
import { deltaAngleDegrees, distanceMeters, fromLocalMeters } from '../core/geo';
import { FixWatch } from './fixWatch';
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
  it('ei jää jälkeen kävelijästä heikollakaan GPS:llä, kun laite kertoo vauhdin', () => {
    const f = new GpsKalmanFilter();
    for (let t = 0; t <= 60; t++) f.process(fromLocalMeters(O, { x: 1.2 * t, y: 0 }), 25, t, 1.2, 90);
    expect(distanceMeters(fromLocalMeters(O, { x: 72, y: 0 }), f.estimate)).toBeLessThan(2);
  });
  it('ei arvaa pitkää matkaa tauon jälkeen', () => {
    const f = new GpsKalmanFilter();
    f.process(O, 5, 0, 1.4, 0);
    f.process(O, 5, 60, 1.4, 0);
    expect(distanceMeters(O, f.estimate)).toBeLessThan(1);
  });
  it('rejects very inaccurate sample', () => {
    const f = new GpsKalmanFilter();
    f.process(O, 5, 0);
    expect(f.process(fromLocalMeters(O, { x: 300, y: 0 }), 200, 1)).toBe(false);
    expect(distanceMeters(O, f.estimate)).toBeLessThan(0.01);
  });
});

describe('FixWatch', () => {
  it('huomaa vaienneen GPS:n ja käynnistää seurannan harvenevin välein', () => {
    const w = new FixWatch(), at: number[] = [];
    w.sample(0, 5, true);
    for (let t = 1; t <= 120; t++) if (w.shouldRestart(t)) at.push(t);
    expect(at).toEqual([10, 30, 70]);
    expect(w.trouble(15)).toBeNull();
    expect(w.trouble(25)).toEqual({ kind: 'silent', seconds: 25 });
    w.sample(121, 5, true);
    expect(w.trouble(122)).toBeNull();
    expect(w.shouldRestart(130)).toBe(false);
    expect(w.shouldRestart(131)).toBe(true);
  });
  it('kertoo liian epätarkasta GPS:stä vasta, kun hyviä näytteitä ei ole tullut hetkeen', () => {
    const w = new FixWatch();
    w.sample(0, 5, true);
    for (let t = 1; t <= 5; t++) w.sample(t, 90, false);
    expect(w.trouble(5)).toBeNull();
    for (let t = 6; t <= 12; t++) w.sample(t, 90, false);
    expect(w.trouble(12)).toEqual({ kind: 'weak', accuracy: 90 });
    expect(w.shouldRestart(12)).toBe(false);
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
