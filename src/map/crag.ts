// Oikea rakennus rosoisena kalliona: pohja on talon muotoinen, seinät lohkeilevat ja laki on epätasainen.
// Sama muoto piirretään sekä 3D-näkymään että pergamenttikartalle.
import earcut from 'earcut';
import type { Vec2 } from '../core/geo';

/** Piste: itä, pohjoinen ja korkeus maasta metreinä. */
export type Point = [number, number, number];
export interface Facet { a: Point; b: Point; c: Point; /** Laki (sammalta) vai seinä. */ top: boolean }

export const ringArea = (r: readonly Vec2[]): number => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p.x * q.y - q.x * p.y; }, 0) / 2;

/** Toistettava satunnaisluku 0..1 paikalle. */
export function chance(x: number, y: number, salt: number): number {
  let h = Math.imul(Math.round(x * 8), 374761393) ^ Math.imul(Math.round(y * 8), 668265263) ^ Math.imul(salt, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const mid = (a: Vec2, b: Vec2): Vec2 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const gap = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

/** Sivu puolitettuna, kunnes osat ovat enintään max pitkiä (ilman loppupistettä). */
function split(a: Vec2, b: Vec2, max: number): Vec2[] {
  if (gap(a, b) <= max) return [a];
  const m = mid(a, b);
  return [...split(a, m, max), ...split(m, b, max)];
}

/** Kolmio pienempinä. Jako riippuu vain sivun pituudesta, joten naapurit jakavat yhteisen sivun samoin eikä rakoja synny. */
function shatter(a: Vec2, b: Vec2, c: Vec2, max: number, out: [Vec2, Vec2, Vec2][]): void {
  const ab = gap(a, b) > max, bc = gap(b, c) > max, ca = gap(c, a) > max, n = +ab + +bc + +ca;
  if (!n) { out.push([a, b, c]); return; }
  // Kierretään niin, että jaettavat sivut ovat ensin
  if (n < 3 && (!ab || (n === 2 && !bc))) { shatter(b, c, a, max, out); return; }
  const p = mid(a, b), q = mid(b, c);
  if (n === 1) { shatter(a, p, c, max, out); shatter(p, b, c, max, out); return; }
  shatter(p, b, q, max, out);
  if (n === 2) { shatter(a, p, q, max, out); shatter(a, q, c, max, out); return; }
  const r = mid(c, a);
  shatter(a, p, r, max, out); shatter(r, q, c, max, out); shatter(p, q, r, max, out);
}

/** Etäisyys lähimpään reunaan. */
export function toEdge(p: Vec2, ring: readonly Vec2[]): number {
  let best = Infinity;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length], dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t));
  });
  return best;
}

/**
 * Kallion pinnat. h = talon korkeus; laki on reunoilta matalampi ja keskeltä korkeampi.
 * Kierto on vastapäivään ulkoa katsoen.
 */
export function crag(outline: readonly Vec2[], h: number): Facet[] {
  const area = Math.abs(ringArea(outline));
  if (outline.length < 3 || area < 6) return [];
  const ring = ringArea(outline) < 0 ? [...outline].reverse() : outline;
  let around = 0;
  ring.forEach((p, i) => { around += gap(p, ring[(i + 1) % ring.length]); });
  const max = Math.min(8, Math.max(3.6, Math.sqrt(area) / 5)), deep = area / around, rough = Math.min(0.8, deep * 0.3), lean = Math.min(1.2, deep * 0.4);
  const crest = new Map<Vec2, Point>();
  const shift = (p: Vec2, salt: number) => (chance(p.x, p.y, salt) - 0.5) * 2 * rough;
  const summit = (p: Vec2): Point => {
    const inner = Math.min(1, toEdge(p, ring) / Math.max(1.5, deep)), r = chance(p.x, p.y, 3);
    return [p.x + shift(p, 1), p.y + shift(p, 2), h * (0.68 + r * 0.36 + inner * (0.12 + 0.42 * chance(p.x, p.y, 4)))];
  };
  const out: Facet[] = [], edge = ring.flatMap((p, i) => split(p, ring[(i + 1) % ring.length], max)), n = edge.length;

  // Seinä kahdessa kerroksessa: tyvi levenee ulos ja keskikohdassa on lohkeama
  const rows = edge.map((p, i) => {
    const a = edge[(i + n - 1) % n], b = edge[(i + 1) % n], len = gap(a, b) || 1, nx = (b.y - a.y) / len, ny = (a.x - b.x) / len;
    const top = summit(p), out1 = lean * (0.1 + chance(p.x, p.y, 5) * 0.7), out0 = lean * (0.6 + chance(p.x, p.y, 6) * 0.6);
    top[0] -= nx * lean * 0.3; top[1] -= ny * lean * 0.3;
    crest.set(p, top);
    return [
      [p.x + nx * out0 + shift(p, 9) * 0.7, p.y + ny * out0 + shift(p, 10) * 0.7, 0] as Point,
      [p.x + nx * out1, p.y + ny * out1, top[2] * (0.4 + chance(p.x, p.y, 7) * 0.3)] as Point,
      top,
    ];
  });
  rows.forEach((lo, i) => {
    const hi = rows[(i + 1) % n];
    for (const k of [0, 1]) {
      // Lävistäjän suunta vaihtelee, jotta seinä ei näytä ruudukolta
      if (chance(lo[k][0], lo[k][1], 8) < 0.5) out.push({ a: lo[k], b: hi[k], c: hi[k + 1], top: false }, { a: lo[k], b: hi[k + 1], c: lo[k + 1], top: false });
      else out.push({ a: lo[k], b: hi[k], c: lo[k + 1], top: false }, { a: hi[k], b: hi[k + 1], c: lo[k + 1], top: false });
    }
  });

  const key = (p: Vec2) => `${p.x},${p.y}`, named = new Map([...crest].map(([p, q]) => [key(p), q]));
  const up = (p: Vec2): Point => { let q = named.get(key(p)); if (!q) named.set(key(p), (q = summit(p))); return q; };
  const parts: [Vec2, Vec2, Vec2][] = [], index = earcut(ring.flatMap((p) => [p.x, p.y]));
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [ring[index[i]], ring[index[i + 1]], ring[index[i + 2]]];
    if (ringArea([a, b, c]) < 0) shatter(a, c, b, max, parts); else shatter(a, b, c, max, parts);
  }
  for (const [a, b, c] of parts) out.push({ a: up(a), b: up(b), c: up(c), top: true });
  return out;
}

/** Pinnan yksikkönormaali (itä, pohjoinen, ylös). */
export function facing({ a, b, c }: Facet): Point {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}
