import { fromLocalMeters, toLocalMeters, type GeoCoordinate, type Vec2 } from './geo';

/** Pelialue: keskipiste + neliön muotoinen raja (oletus 1 km × 1 km). */
export class GameArea {
  constructor(public readonly center: GeoCoordinate, public readonly sizeMeters = 1000) {}

  get halfSize(): number {
    return this.sizeMeters / 2;
  }

  toLocal(p: GeoCoordinate): Vec2 {
    return toLocalMeters(this.center, p);
  }

  toGeo(v: Vec2): GeoCoordinate {
    return fromLocalMeters(this.center, v);
  }

  contains(p: GeoCoordinate): boolean {
    const v = this.toLocal(p);
    return Math.abs(v.x) <= this.halfSize && Math.abs(v.y) <= this.halfSize;
  }

  /** Lounais- ja koillisnurkka (Leafletin rajoja varten). */
  bounds(): [GeoCoordinate, GeoCoordinate] {
    const h = this.halfSize;
    return [this.toGeo({ x: -h, y: -h }), this.toGeo({ x: h, y: h })];
  }
}
