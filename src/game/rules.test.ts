import { describe, expect, it } from 'vitest';
import { GameArea } from '../core/gameArea';
import { LocalTowerRepository } from '../net/towerRepository';
import { TowerRules } from './rules';
import type { Tower } from './tower';

const O = { lat: 60.45, lon: 22.27 };
const tower = (pos = O): Tower => ({ id: 'a', ownerId: 'p', team: 'red', pos, radius: 75, health: 100, createdAt: 0 });

describe('TowerRules', () => {
  const area = new GameArea(O);
  it('allows first tower inside area', () => {
    expect(TowerRules.canPlace(area, O, 8, []).result).toBe('ok');
  });
  it('rejects too close', () => {
    const r = TowerRules.canPlace(area, area.toGeo({ x: 10, y: 10 }), 8, [tower()]);
    expect(r.result).toBe('tooClose');
    expect(r.nearest).toBeCloseTo(14.1, 0);
  });
  it('rejects outside and inaccurate', () => {
    expect(TowerRules.canPlace(area, area.toGeo({ x: 0, y: 520 }), 8, []).result).toBe('outside');
    expect(TowerRules.canPlace(area, O, 50, []).result).toBe('inaccurate');
  });
});

describe('LocalTowerRepository', () => {
  it('adds, notifies and removes', async () => {
    const mem = new Map<string, string>();
    const repo = new LocalTowerRepository({ getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) }, false);
    const seen: number[] = [];
    const unsub = repo.subscribe('g', (t) => seen.push(t.length));
    const t = await repo.add('g', { ownerId: 'p', team: 'blue', pos: O, radius: 75, health: 100, createdAt: 1 });
    await repo.remove('g', t.id);
    unsub();
    expect(seen).toEqual([0, 1, 0]);
  });
});
