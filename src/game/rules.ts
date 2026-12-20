import type { GameArea } from '../core/gameArea';
import { distanceMeters, type GeoCoordinate } from '../core/geo';
import type { Tower } from './tower';

export type PlacementResult = 'ok' | 'inaccurate' | 'outside' | 'tooClose';

/** Tornien säännöt. Erillään käyttöliittymästä, jotta niitä voi testata. */
export const TowerRules = {
  /** Isompi kuin GPS-virhe, jotta tornit eivät mene päällekkäin. */
  minDistance: 30,
  /** Epätarkemmalla GPS:llä ei rakenneta (torni menisi väärään paikkaan). */
  maxAccuracy: 30,
  defaultRadius: 75,

  canPlace(area: GameArea, pos: GeoCoordinate, accuracy: number, existing: readonly Tower[]): { result: PlacementResult; nearest: number } {
    let nearest = Infinity;
    for (const t of existing) nearest = Math.min(nearest, distanceMeters(pos, t.pos));
    if (accuracy > this.maxAccuracy) return { result: 'inaccurate', nearest };
    if (!area.contains(pos)) return { result: 'outside', nearest };
    if (nearest < this.minDistance) return { result: 'tooClose', nearest };
    return { result: 'ok', nearest };
  },
};
