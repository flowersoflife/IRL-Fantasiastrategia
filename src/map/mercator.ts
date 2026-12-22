import type { GeoCoordinate } from '../core/geo';

/** Pikselikoordinaatit zoomilla z (Web Mercator, 256 px tiilet). */
export function mercatorPx(c: GeoCoordinate, z: number): { x: number; y: number } {
  const world = 256 * 2 ** z;
  return { x: ((c.lon + 180) / 360) * world, y: ((1 - Math.asinh(Math.tan((c.lat * Math.PI) / 180)) / Math.PI) / 2) * world };
}
