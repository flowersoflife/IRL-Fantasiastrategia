import { fromLocalMeters, toLocalMeters, type GeoCoordinate, type Vec2 } from './geo';

/** Alueen muoto: neliö, leveä (2:1), korkea (1:2) tai pyöreä. Ruudukko on aina neliö; muodon ulkopuoli on reunaa. */
export type AreaShape = 'square' | 'wide' | 'tall' | 'round' | 'custom';
export const AREA_SHAPES: AreaShape[] = ['square', 'wide', 'tall', 'round', 'custom'];

/** Muodon puolileveys ja -korkeus (m) neliön sivusta. */
export function shapeHalf(shape: AreaShape, size: number): { hx: number; hy: number } {
  return shape === 'wide' ? { hx: size / 2, hy: size / 4 } : shape === 'tall' ? { hx: size / 4, hy: size / 2 } : { hx: size / 2, hy: size / 2 };
}

/** Onko piste monikulmion sisällä (parillinen–pariton-sääntö). */
export function insidePolygon(poly: Vec2[], p: Vec2): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Onko paikallinen piste alueen muodon sisällä. Oma muoto (custom) = piirretty monikulmio. */
export function insideShape(shape: AreaShape, size: number, p: Vec2, poly?: Vec2[] | null): boolean {
  if (shape === 'custom') return poly && poly.length >= 3 ? insidePolygon(poly, p) : Math.abs(p.x) <= size / 2 && Math.abs(p.y) <= size / 2;
  if (shape === 'round') return Math.hypot(p.x, p.y) <= size / 2;
  const { hx, hy } = shapeHalf(shape, size);
  return Math.abs(p.x) <= hx && Math.abs(p.y) <= hy;
}

/** Pelialue: keskipiste + raja (oletus 1 km × 1 km neliö). */
export class GameArea {
  constructor(
    public readonly center: GeoCoordinate,
    public readonly sizeMeters = 1000,
    public readonly shape: AreaShape = 'square',
    /** Oman muodon kulmapisteet paikallisina metreinä keskipisteestä. */
    public readonly poly: Vec2[] | null = null,
  ) {}

  /** Rajan kulkureitti paikallisina metreinä (vastapäivään). */
  outlineLocal(): Vec2[] {
    if (this.shape === 'custom' && this.poly && this.poly.length >= 3) return this.poly;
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
    return insideShape(this.shape, this.sizeMeters, this.toLocal(p), this.poly);
  }

  /** Alueen sisällä oleva piste, mahdollisimman lähellä keskipistettä (oma muoto voi olla kovera). */
  innerPoint(): GeoCoordinate {
    if (this.contains(this.center)) return this.center;
    const h = this.halfSize, inside = (v: Vec2) => insideShape(this.shape, this.sizeMeters, v, this.poly);
    for (let r = 20; r <= h; r += 20) {
      for (let k = 0; k < 24; k++) {
        const v = { x: Math.cos((k / 24) * Math.PI * 2) * r, y: Math.sin((k / 24) * Math.PI * 2) * r };
        if (inside(v)) return this.toGeo(v);
      }
    }
    return this.center;
  }

  /** Lounais- ja koillisnurkka (Leafletin rajoja varten). */
  bounds(): [GeoCoordinate, GeoCoordinate] {
    const h = this.halfSize;
    return [this.toGeo({ x: -h, y: -h }), this.toGeo({ x: h, y: h })];
  }
}
