// Oikeat rakennukset fantasia-asussa: pohjan muoto, suunta ja koko kartasta. Tavallinen talo on rosoinen kallio (crag.ts),
// ja skenaarion erikoispaikaksi merkitty (special) talo, jossa on harjakatto, tai linnamainen kivitalo.
// Ne yhdistetään lohkoittain (yksi piirtokutsu lohkoa ja lajia kohden), värit pisteväreinä.
import * as THREE from 'three';
import type { Vec2 } from '../core/geo';
import { hash } from '../campaign/squadLayer';
import { chance, crag, facing, ringArea, type Point } from '../map/crag';

/** Rakennus: ulkoreuna paikallisina metreinä (ei toistettua loppupistettä) ja korkeus. */
export interface House { ring: Vec2[]; h: number; /** Erikoispaikka: piirretään talona eikä kalliona. */ special?: boolean }

const WALLS = ['#e9dcbc', '#dccaa4', '#cfc4b0', '#e2d2b8', '#b9a88e'];
const ROOFS = ['#a5482c', '#8f3d28', '#b5673a', '#6a5a4c', '#7c6a3e'];
const STONE = ['#a9a296', '#b7ac9b', '#968f86'];

export interface Box { cx: number; cy: number; ux: number; uy: number; long: number; wide: number }

/** Pienin suorakaide jonkin seinän suuntaan: (ux, uy) on pitkän sivun suunta. */
export function fitBox(ring: Vec2[]): Box {
  let best: Box | null = null, area = Infinity;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length], len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len < 0.5) return;
    const ux = (q.x - p.x) / len, uy = (q.y - p.y) / len;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const r of ring) {
      const a = r.x * ux + r.y * uy, b = r.y * ux - r.x * uy;
      a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b);
    }
    const size = (a1 - a0) * (b1 - b0);
    if (size >= area) return;
    area = size;
    const a = (a0 + a1) / 2, b = (b0 + b1) / 2, cx = a * ux - b * uy, cy = a * uy + b * ux;
    best = a1 - a0 >= b1 - b0 ? { cx, cy, ux, uy, long: a1 - a0, wide: b1 - b0 } : { cx, cy, ux: -uy, uy: ux, long: b1 - b0, wide: a1 - a0 };
  });
  return best ?? { cx: ring[0].x, cy: ring[0].y, ux: 1, uy: 0, long: 1, wide: 1 };
}

export function housesMesh(houses: readonly House[], ground: (x: number, y: number) => number): THREE.Mesh | null {
  if (!houses.length) return null;
  const pos: number[] = [], col: number[] = [], c = new THREE.Color();
  type P = [number, number, number];
  // Pisteet pelin koordinaateissa (itä, pohjoinen, ylös)
  const tri = (a: P, b: P, d: P, color: string, tone: number) => {
    c.set(color).multiplyScalar(tone);
    for (const p of [a, b, d]) { pos.push(p[0], p[2], -p[1]); col.push(c.r, c.g, c.b); }
  };
  const quad = (a: P, b: P, d: P, e: P, color: string, tone: number) => { tri(a, b, d, color, tone); tri(a, d, e, color, tone); };

  /** Seinä vastapäivään kierrettynä, ja siihen ikkunarivit. */
  const wall = (a: Vec2, b: Vec2, y0: number, y1: number, floor: number, color: string, tone: number, seed: number) => {
    quad([a.x, a.y, y0], [b.x, b.y, y0], [b.x, b.y, y1], [a.x, a.y, y1], color, tone);
    const len = Math.hypot(b.x - a.x, b.y - a.y), n = Math.min(12, Math.floor(len / 4.2)), floors = Math.min(8, Math.max(1, Math.round((y1 - floor) / 3.4)));
    if (!n) return;
    const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len, ox = uy * 0.06, oy = -ux * 0.06;
    for (let f = 0; f < floors; f++) for (let k = 0; k < n; k++) {
      const door = f === 0 && k === (seed % n) && seed % 3 === 0, m = ((k + 0.5) / n) * len, w = door ? 0.7 : 0.55;
      const low = floor + (door ? 0 : 1 + f * 3.4), high = Math.min(y1 - 0.3, low + (door ? 2.2 : 1.3));
      if (high - low < 0.6) continue;
      const at = (t: number, y: number): P => [a.x + ux * t + ox, a.y + uy * t + oy, y];
      quad(at(m - w, low), at(m + w, low), at(m + w, high), at(m - w, high), door ? '#5a3a22' : hash(seed * 7 + k + f * 31) < 0.4 ? '#ffd98a' : '#4a4650', 1);
    }
  };

  houses.forEach((house, i) => {
    const ring = ringArea(house.ring) < 0 ? [...house.ring].reverse() : house.ring, area = Math.abs(ringArea(ring));
    if (ring.length < 3 || area < 6) return;
    const seed = Math.abs(Math.round(ring[0].x * 13 + ring[0].y * 7)) + i, box = fitBox(ring), tone = 0.9 + hash(seed) * 0.2;
    let low = Infinity, high = -Infinity;
    for (const p of ring) { const g = ground(p.x, p.y); low = Math.min(low, g); high = Math.max(high, g); }
    const y0 = low - 1, top = high + house.h;
    if (area > box.long * box.wide * 0.8 && box.wide < 18) {
      // Suorakaide: harjakatto pitkän sivun suuntaan, räystäät hieman seinien yli
      const paint = WALLS[Math.floor(hash(seed * 3) * WALLS.length)], roof = ROOFS[Math.floor(hash(seed * 5) * ROOFS.length)];
      const at = (a: number, b: number): Vec2 => ({ x: box.cx + a * box.ux - b * box.uy, y: box.cy + a * box.uy + b * box.ux });
      const l = box.long / 2, w = box.wide / 2, rise = Math.max(1.6, box.wide * 0.55), e = 0.5, drop = (e / w) * rise;
      const corners = [at(-l, -w), at(l, -w), at(l, w), at(-l, w)];
      corners.forEach((p, k) => wall(p, corners[(k + 1) % 4], y0, top, high, paint, tone, seed + k));
      const p3 = (p: Vec2, y: number): P => [p.x, p.y, y];
      for (const s of [-1, 1]) {
        const g = [at(s * l, -w * s), at(s * l, w * s)];
        tri(p3(g[0], top), p3(g[1], top), p3(at(s * l, 0), top + rise), paint, tone * 0.95);
        const a = p3(at(-l * s - e * s, s * (w + e)), top - drop), b = p3(at(l * s + e * s, s * (w + e)), top - drop);
        const ra = p3(at(-l * s - e * s, 0), top + rise + 0.1), rb = p3(at(l * s + e * s, 0), top + rise + 0.1);
        quad(b, a, ra, rb, roof, s < 0 ? tone : tone * 0.88);
      }
    } else {
      // Monimuotoinen tai iso: kivitalo, jossa matala kaide ja tasakatto
      const paint = STONE[Math.floor(hash(seed * 3) * STONE.length)], cap = top - 0.7;
      ring.forEach((p, k) => {
        const q = ring[(k + 1) % ring.length];
        wall(p, q, y0, top, high, paint, tone, seed + k);
        quad([q.x, q.y, cap], [p.x, p.y, cap], [p.x, p.y, top], [q.x, q.y, top], paint, tone * 0.7);
      });
      const flat = ring.map((p) => new THREE.Vector2(p.x, p.y));
      for (const [a, b, d] of THREE.ShapeUtils.triangulateShape(flat, [])) {
        tri([ring[a].x, ring[a].y, cap], [ring[b].x, ring[b].y, cap], [ring[d].x, ring[d].y, cap], '#8a7a66', tone);
      }
    }
  });
  return solid(pos, col);
}

function solid(pos: number[], col: number[]): THREE.Mesh | null {
  if (!pos.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

const ROCK = ['#a89c8e', '#988f88', '#b3a48e', '#8d8780'], MOSS = ['#8fae4c', '#7d9a45', '#a3b45c'];

/** Talot rosoisina kallioina: tyvi tumma, laella sammalta loivissa kohdissa. */
export function rocksMesh(houses: readonly House[], ground: (x: number, y: number) => number): THREE.Mesh | null {
  const pos: number[] = [], col: number[] = [], c = new THREE.Color(), moss = new THREE.Color();
  for (const { ring, h } of houses) {
    if (!ring.length) continue;
    let low = Infinity, high = -Infinity;
    for (const p of ring) { const g = ground(p.x, p.y); low = Math.min(low, g); high = Math.max(high, g); }
    // Tyvi rinteen alareunan alle, laki yläreunan mukaan
    const lift = (p: Point) => (p[2] ? high + p[2] : low - 1.5), stone = ROCK[Math.floor(chance(ring[0].x, ring[0].y, 11) * ROCK.length)];
    for (const f of crag(ring, h * 1.25 + 1)) {
      const mx = (f.a[0] + f.b[0] + f.c[0]) / 3, my = (f.a[1] + f.b[1] + f.c[1]) / 3, r = chance(mx, my, 12), flat = facing(f)[2];
      const green = f.top && flat > 0.72 ? Math.min(0.85, (flat - 0.72) * 3.5) * (chance(Math.round(mx / 7), Math.round(my / 7), 13) < 0.7 ? 1 : 0.15) : 0;
      moss.set(MOSS[Math.floor(r * MOSS.length)]);
      for (const p of [f.a, f.b, f.c]) {
        c.set(stone).multiplyScalar(0.86 + r * 0.26).lerp(moss, green);
        if (!p[2]) c.multiplyScalar(0.62);
        pos.push(p[0], lift(p), -p[1]);
        col.push(c.r, c.g, c.b);
      }
    }
  }
  return solid(pos, col);
}

/** Kalliot ja talot 3 × 3 lohkossa, jotta näkymän ulkopuoliset jäävät piirtämättä. */
export function housesMeshes(houses: readonly House[], size: number, ground: (x: number, y: number) => number): THREE.Mesh[] {
  const lots = new Map<number, House[]>(), lot = (v: number) => Math.min(2, Math.max(0, Math.floor((v / size + 0.5) * 3)));
  for (const h of houses) {
    const key = lot(h.ring[0].x) * 3 + lot(h.ring[0].y), list = lots.get(key);
    if (list) list.push(h); else lots.set(key, [h]);
  }
  return [...lots.values()].flatMap((list) => [rocksMesh(list.filter((h) => !h.special), ground) ?? [], housesMesh(list.filter((h) => h.special), ground) ?? []].flat());
}
