/**
 * Geomatematiikka pelialueen mittakaavassa (~1 km).
 * Paikallinen tasokoordinaatisto: x = itä (m), y = pohjoinen (m), origona pelialueen keskipiste.
 * Tasapintalikiarvo on alle 1 km etäisyyksillä senttien tarkka, reilusti alle GPS-virheen.
 */
export interface GeoCoordinate {
  lat: number;
  lon: number;
}

export interface Vec2 {
  x: number;
  y: number;
}

export const EARTH_RADIUS_M = 6371008.8;
const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

/** Isoympyräetäisyys metreinä (haversine). */
export function distanceMeters(a: GeoCoordinate, b: GeoCoordinate): number {
  const dLat = (b.lat - a.lat) * D2R;
  const dLon = (b.lon - a.lon) * D2R;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * D2R) * Math.cos(b.lat * D2R) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Suuntakulma a → b asteina 0..360 (0 = pohjoinen, 90 = itä). */
export function bearingDegrees(a: GeoCoordinate, b: GeoCoordinate): number {
  const lat1 = a.lat * D2R, lat2 = b.lat * D2R;
  const dLon = (b.lon - a.lon) * D2R;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return normalizeDegrees(Math.atan2(y, x) * R2D);
}

export function toLocalMeters(origin: GeoCoordinate, p: GeoCoordinate): Vec2 {
  return {
    x: (p.lon - origin.lon) * D2R * EARTH_RADIUS_M * Math.cos(origin.lat * D2R),
    y: (p.lat - origin.lat) * D2R * EARTH_RADIUS_M,
  };
}

export function fromLocalMeters(origin: GeoCoordinate, v: Vec2): GeoCoordinate {
  return {
    lat: origin.lat + (v.y / EARTH_RADIUS_M) * R2D,
    lon: origin.lon + (v.x / (EARTH_RADIUS_M * Math.cos(origin.lat * D2R))) * R2D,
  };
}

/** Kulma välille [0, 360). */
export function normalizeDegrees(d: number): number {
  const r = d % 360;
  return r < 0 ? r + 360 : r;
}

/** Lyhin kulmaero a → b välillä (-180, 180]. */
export function deltaAngleDegrees(a: number, b: number): number {
  const d = normalizeDegrees(b - a);
  return d > 180 ? d - 360 : d;
}
