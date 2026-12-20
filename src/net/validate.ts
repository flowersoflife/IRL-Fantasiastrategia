import type { GeoCoordinate } from '../core/geo';
import type { TeamId, Tower } from '../game/tower';

/*
 * Palvelin on julkinen, joten kuka tahansa voi lähettää mitä tahansa. Jokainen saapuva viesti
 * tarkistetaan, ja kelvottomat jätetään huomiotta.
 */
const num = (v: unknown, min = -Infinity, max = Infinity): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const str = (v: unknown, max = 64): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const team = (v: unknown): v is TeamId => v === 'red' || v === 'blue';

export function parseJson(payload: string): unknown {
  if (!payload || payload.length > 4096) return null;
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}

export function asCoord(v: unknown): GeoCoordinate | null {
  const o = v as Record<string, unknown> | null;
  return o && num(o.lat, -90, 90) && num(o.lon, -180, 180) ? { lat: o.lat, lon: o.lon } : null;
}

export function asTower(v: unknown, id: string): Tower | null {
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== 'object') return null;
  const pos = asCoord(o.pos);
  if (!pos || !str(o.ownerId) || !team(o.team) || !num(o.radius, 1, 1000) || !num(o.health, 0, 1e6) || !num(o.createdAt, 0)) return null;
  return { id, ownerId: o.ownerId, team: o.team, pos, radius: o.radius, health: o.health, createdAt: o.createdAt };
}

export interface SharedArea {
  center: GeoCoordinate;
  size: number;
  setBy: string;
  time: number;
}

export function asArea(v: unknown): SharedArea | null {
  const o = v as Record<string, unknown> | null;
  const center = asCoord(o?.center);
  if (!o || !center || !num(o.size, 50, 20000) || !str(o.setBy) || !num(o.time, 0)) return null;
  return { center, size: o.size, setBy: o.setBy, time: o.time };
}

export interface PlayerPresence {
  id: string;
  team: TeamId;
  pos: GeoCoordinate;
  time: number;
}

export function asPresence(v: unknown, id: string): PlayerPresence | null {
  const o = v as Record<string, unknown> | null;
  const pos = asCoord(o?.pos);
  if (!o || !pos || !team(o.team) || !num(o.time, 0)) return null;
  return { id, team: o.team, pos, time: o.time };
}
