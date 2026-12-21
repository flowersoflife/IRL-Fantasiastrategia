import { fromLocalMeters, toLocalMeters, type GeoCoordinate, type Vec2 } from './geo';

/** Alueen muoto: neliö, leveä (2:1), korkea (1:2) tai pyöreä. Ruudukko on aina neliö; muodon ulkopuoli on reunaa. */
export type AreaShape = 'square' | 'wide' | 'tall' | 'round';
export const AREA_SHAPES: AreaShape[] = ['square', 'wide', 'tall', 'round'];

/** Muodon puolileveys ja -korkeus (m) neliön sivusta. */
export function shapeHalf(shape: AreaShape, size: number): { hx: number; hy: number } {
  return shape === 'wide' ? { hx: size / 2, hy: size / 4 } : shape === 'tall' ? { hx: size / 4, hy: size / 2 } : { hx: size / 2, hy: size / 2 };
}

/** Onko paikallinen piste alueen muodon sisällä. */
export function insideShape(shape: AreaShape, size: number, p: Vec2): boolean {
  if (shape === 'round') return Math.hypot(p.x, p.y) <= size / 2;
  const { hx, hy } = shapeHalf(shape, size);
  return Math.abs(p.x) <= hx && Math.abs(p.y) <= hy;
}

/** Pelialue: keskipiste + raja (oletus 1 km × 1 km neliö). */
export class GameArea {
  constructor(public readonly center: GeoCoordinate, public readonly sizeMeters = 1000, public readonly shape: AreaShape = 'square') {}

  /** Rajan kulkureitti paikallisina metreinä (vastapäivään). */
  outlineLocal(): Vec2[] {
    if (this.shape === 'round') return Array.from({ length: 64 }, (_, k) => ({ x: Math.cos((k / 64) * Math.PI * 2) * this.halfSize, y: Math.sin((k / 64) * Math.PI * 2) * this.halfSize }));
    const { hx, hy } = shapeHalf(this.shape, this.sizeMeters);
    return [{ x: -hx, y: -hy }, { x: hx, y: -hy }, { x: hx, y: hy }, { x: -hx, y: hy }];
  }

  outline(): GeoCoordinate[] {
    return this.outlineLocal().map((p) => this.toGeo(p));
  }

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
    return insideShape(this.shape, this.sizeMeters, this.toLocal(p));
  }

  /** Lounais- ja koillisnurkka (Leafletin rajoja varten). */
  bounds(): [GeoCoordinate, GeoCoordinate] {
    const h = this.halfSize;
    return [this.toGeo({ x: -h, y: -h }), this.toGeo({ x: h, y: h })];
  }
}
