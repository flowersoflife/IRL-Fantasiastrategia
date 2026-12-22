// Ihmettelytilan muodot: linna tai taikatuli minkä tahansa oikean talon pohjan päälle. Pelkkää geometriaa ilman piirtoa.
// Ulkomuuri kulkee talon seinän ulkopuolella ja nousee räystään yli, joten oikea talo jää kokonaan piiloon.
// Osat tehdään metreinä ja niiden määrä kasvaa talon koon mukana, joten mikään ei veny.
import earcut from 'earcut';
import * as THREE from 'three';
import type { Vec2 } from '../core/geo';
import { chance, crag, ringArea } from '../map/crag';
import { wings, type Box } from '../map/fantasyBuildings';

/** Pinnan aine varjostimelle (wonder.ts). */
export const M = { STONE: 0, ROOF: 1, WINDOW: 2, GOLD: 3, CLOTH: 4, CRYSTAL: 5, LAVA: 6 } as const;
type Matter = (typeof M)[keyof typeof M];
type P3 = [number, number, number];
type UV = [number, number];

export interface Palette { stone: string; trim: string; roof: string; cloth: string; magic: string }
/** Valkoinen satulinna, obsidiaani, hiekkakivi, punainen linnake ja jäälinna. */
export const PALETTES: Palette[] = [
  { stone: '#e9e2d4', trim: '#c9bda6', roof: '#2f5f9e', cloth: '#c23a3a', magic: '#7fd4ff' },
  { stone: '#5d5a6e', trim: '#3f3c50', roof: '#5a2a86', cloth: '#8a3fd1', magic: '#c77bff' },
  { stone: '#dcc08e', trim: '#b8945c', roof: '#1f7f78', cloth: '#e09a2c', magic: '#5dffd0' },
  { stone: '#b3aaa0', trim: '#857b72', roof: '#9c2f2a', cloth: '#d8a93a', magic: '#ffb14a' },
  { stone: '#cfdcea', trim: '#9db4cc', roof: '#4a6f9c', cloth: '#5fb7e8', magic: '#a8f0ff' },
];

/** Hohtava kohta tehostekerrokselle: suuri kristalli, portti tai liekin sydän. */
export interface Glow { x: number; y: number; z: number; size: number; beam?: boolean }
/** Paikka = pohjan keskipiste. Korkeudet talon maanpinnasta. */
export interface Wonder { geo: THREE.BufferGeometry; center: Vec2; top: number; radius: number; glows: Glow[]; magic: string }

/** Pintojen kerääjä: (x, y) pohjakartalla ja z ylös, kulmat vastapäivään ulkoa katsoen. */
class Mold {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly uv: number[] = [];
  private readonly col: number[] = [];
  private readonly idx: number[] = [];
  private readonly tint = new THREE.Color();
  constructor(private readonly o: Vec2) {}

  private put(p: P3, n: P3, uv: UV, rgb: P3, m: Matter): void {
    this.pos.push(p[0] - this.o.x, p[2], this.o.y - p[1]);
    this.nor.push(n[0] * 127, n[2] * 127, -n[1] * 127, 0);
    this.uv.push(uv[0], uv[1]);
    this.col.push(...rgb, m);
  }
  private rgb(color: string): P3 {
    const h = this.tint.set(color).getHex(THREE.SRGBColorSpace);
    return [h >> 16, (h >> 8) & 255, h & 255];
  }
  /** Tasopinta. Ilman uv:tä tekstuuri kulkee metreinä: u pitkin alareunaa, v ylös. */
  face(pts: P3[], color: string, m: Matter, uv?: UV[]): void {
    const [a, b] = pts, c = pts[pts.length - 1], n = unit(cross(sub(b, a), sub(c, a))), k = this.pos.length / 3, rgb = this.rgb(color);
    const u = unit(sub(b, a)), v = cross(n, u);
    pts.forEach((p, i) => this.put(p, n, uv?.[i] ?? [dot(sub(p, a), u) + a[0] * 0.37, dot(sub(p, a), v) + a[2]], rgb, m));
    for (let i = 2; i < pts.length; i++) this.idx.push(k, k + i - 1, k + i);
  }
  /** Vaakasuora kansi mille tahansa pohjalle. */
  lid(ring: readonly Vec2[], z: number, color: string): void {
    const k = this.pos.length / 3, rgb = this.rgb(color);
    for (const p of ring) this.put([p.x, p.y, z], [0, 0, 1], [p.x, p.y], rgb, M.STONE);
    const t = earcut(ring.flatMap((p) => [p.x, p.y]));
    for (let i = 0; i < t.length; i += 3) {
      const [a, b, c] = [ring[t[i]], ring[t[i + 1]], ring[t[i + 2]]], up = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) > 0;
      this.idx.push(k + t[i], k + t[i + (up ? 1 : 2)], k + t[i + (up ? 2 : 1)]);
    }
  }
  /** Laatikko: (ux, uy) pitkän sivun suunta, l ja w puolikkaat sivut. Pohjaa ei piirretä. */
  box(x: number, y: number, ux: number, uy: number, l: number, w: number, z0: number, z1: number, color: string, m: Matter = M.STONE): void {
    const at = (a: number, b: number): Vec2 => ({ x: x + a * ux - b * uy, y: y + a * uy + b * ux }), q = [at(-l, -w), at(l, -w), at(l, w), at(-l, w)];
    q.forEach((p, i) => { const r = q[(i + 1) % 4]; this.face([[p.x, p.y, z0], [r.x, r.y, z0], [r.x, r.y, z1], [p.x, p.y, z1]], color, m); });
    this.face(q.map((p): P3 => [p.x, p.y, z1]), color, m);
  }
  /** Pyörähdyskappale: profiili alhaalta ylös [säde, korkeus, väri ja aine seuraavaan pisteeseen asti]. */
  lathe(x: number, y: number, n: number, prof: [number, number, string?, Matter?][]): void {
    for (let s = 0; s + 1 < prof.length; s++) {
      const [r0, z0, color = '#ffffff', m = M.STONE] = prof[s], [r1, z1] = prof[s + 1], len = Math.hypot(r1 - r0, z1 - z0);
      if (len < 1e-4) continue;
      const nr = (z1 - z0) / len, nz = (r0 - r1) / len, k = this.pos.length / 3, rgb = this.rgb(color), wide = Math.max(r0, r1), flat = Math.abs(nr) < 0.3;
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2, c = Math.cos(a), t = Math.sin(a), u = a * wide;
        this.put([x + c * r0, y + t * r0, z0], [c * nr, t * nr, nz], [u, flat ? 0 : z0], rgb, m);
        this.put([x + c * r1, y + t * r1, z1], [c * nr, t * nr, nz], [u, flat ? len : z0 + len], rgb, m);
      }
      for (let i = 0; i < n; i++) { const a = k + i * 2; this.idx.push(a, a + 2, a + 3, a, a + 3, a + 1); }
    }
  }
  /** Seinään kiinnitetty kuva (ikkuna, portti, viiri): keskikohta, ulospäin osoittava normaali, leveys ja korkeus. */
  plate(x: number, y: number, nx: number, ny: number, wide: number, z0: number, z1: number, color: string, m: Matter): void {
    const hx = -ny * wide * 0.5, hy = nx * wide * 0.5;
    this.face([[x - hx, y - hy, z0], [x + hx, y + hy, z0], [x + hx, y + hy, z1], [x - hx, y - hy, z1]], color, m, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  }
  /** Aumakatto suorakaiteelle. */
  hip(b: Box, l: number, w: number, z: number, rise: number, color: string): void {
    const e = Math.min(l, w) * 0.85, at = (u: number, v: number, h: number): P3 => [b.cx + u * b.ux - v * b.uy, b.cy + u * b.uy + v * b.ux, h];
    const c = [at(-l, -w, z), at(l, -w, z), at(l, w, z), at(-l, w, z)], r0 = at(-l + e, 0, z + rise), r1 = at(l - e, 0, z + rise);
    this.face([c[0], c[1], r1, r0], color, M.ROOF);
    this.face([c[2], c[3], r0, r1], color, M.ROOF);
    this.face([c[1], c[2], r1], color, M.ROOF);
    this.face([c[3], c[0], r0], color, M.ROOF);
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(this.nor), 4, true));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aTint', new THREE.BufferAttribute(new Uint8Array(this.col), 4, false));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: P3, b: P3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: P3): P3 => { const d = Math.hypot(...a) || 1; return [a[0] / d, a[1] / d, a[2] / d]; };
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const GOLD = '#f0c04a';
const range = (n: number) => Array.from({ length: Math.max(0, n) }, (_, i) => i);

/** Vastapäivään ilman päällekkäisiä ja suoralla olevia kulmia. */
export function clean(ring: readonly Vec2[]): Vec2[] {
  const r = ringArea(ring) < 0 ? [...ring].reverse() : [...ring];
  const apart = r.filter((p, i) => { const q = r[(i + 1) % r.length]; return Math.hypot(p.x - q.x, p.y - q.y) > 0.3; });
  const out = apart.filter((p, i) => {
    const a = apart[(i + apart.length - 1) % apart.length], b = apart[(i + 1) % apart.length];
    const ax = p.x - a.x, ay = p.y - a.y, bx = b.x - p.x, by = b.y - p.y;
    return Math.abs(ax * by - ay * bx) > 0.03 * Math.hypot(ax, ay) * Math.hypot(bx, by);
  });
  return out.length > 2 ? out : r;
}

/** Pohja d metriä suurempana. Terävä kulma ei karkaa kauas. */
export function grow(ring: readonly Vec2[], d: number): Vec2[] {
  const n = ring.length;
  return ring.map((p, i) => {
    const a = ring[(i + n - 1) % n], b = ring[(i + 1) % n];
    const l1 = Math.hypot(p.x - a.x, p.y - a.y) || 1, l2 = Math.hypot(b.x - p.x, b.y - p.y) || 1;
    const x1 = (p.y - a.y) / l1, y1 = -(p.x - a.x) / l1, x2 = (b.y - p.y) / l2, y2 = -(b.x - p.x) / l2, k = d / Math.max(0.35, 1 + x1 * x2 + y1 * y2);
    return { x: p.x + (x1 + x2) * k, y: p.y + (y1 + y2) * k };
  });
}

function middle(ring: readonly Vec2[]): Vec2 {
  const xs = ring.map((p) => p.x), ys = ring.map((p) => p.y);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}

/** Pyöreä torni: jalusta, vyöt, ulkoneva hoitotaso sakaroineen, suippo katto ja kultainen huippu. Palauttaa huipun korkeuden. */
function tower(k: Mold, x: number, y: number, r: number, z0: number, z1: number, pal: Palette, fine: boolean, r0: number): number {
  const n = fine ? 16 : 8, S = pal.stone, T = pal.trim, high = z1 - z0, g = r * 1.28, lip = Math.min(1.3, r * 0.6), roof = r * (3 + r0 * 1.1);
  const prof: [number, number, string?, Matter?][] = [[r * 1.12, z0, T], [r * 1.02, z0 + r * 0.5, S]];
  if (fine && high > r * 6) for (const f of [0.4, 0.7]) prof.push([r * (1.02 - f * 0.08), z0 + high * f, T], [r * 1.1, z0 + high * f + 0.12, T], [r * 1.1, z0 + high * f + 0.42, T], [r * (1.02 - f * 0.08), z0 + high * f + 0.54, S]);
  prof.push([r * 0.94, z1 - r * 0.7, T], [g, z1, S], [g, z1 + lip * 0.6, T], [r * 0.86, z1 + lip * 0.6, S], [r * 0.82, z1 + lip + r * 0.9, T], [r * 1.12, z1 + lip + r * 0.9, pal.roof, M.ROOF]);
  const e = z1 + lip + r * 0.9;
  prof.push([r * 0.72, e + roof * 0.26, pal.roof, M.ROOF]);
  if (fine) prof.push([r * 0.36, e + roof * 0.6, pal.roof, M.ROOF], [r * 0.05, e + roof, GOLD, M.GOLD], [r * 0.05 + 0.03, e + roof + r * 0.2, GOLD, M.GOLD], [r * 0.17 + 0.04, e + roof + r * 0.4, GOLD, M.GOLD], [0.03, e + roof + r * 0.62, GOLD, M.GOLD], [0, e + roof + r * 1.3]);
  else prof.push([r * 0.06, e + roof, GOLD, M.GOLD], [0, e + roof + r * 1.3]);
  k.lathe(x, y, n, prof);
  if (fine) {
    const teeth = clamp(Math.round((g * 6.28) / 1.25), 6, 18), w = Math.min(0.34, (g * 6.28) / teeth / 3.6);
    for (const i of range(teeth)) { const a = (i / teeth) * 6.2832, c = Math.cos(a), s = Math.sin(a); k.box(x + c * (g - 0.18), y + s * (g - 0.18), -s, c, w, 0.18, z1 + lip * 0.6, z1 + lip * 0.6 + Math.min(0.9, r * 0.5), S); }
  }
  // Ikkunat kiertävät tornia ylöspäin, ja kattohuone hehkuu joka suuntaan
  const wide = clamp(r * 0.42, 0.35, 0.95), tall = wide * 2.2, levels = fine ? clamp(Math.floor(high / 4.2), 1, 8) : clamp(Math.floor(high / 8), 1, 3), sides = fine ? 3 : 2;
  for (const i of range(levels)) for (const j of range(sides)) {
    const a = r0 * 6 + i * 0.75 + (j / sides) * 6.2832, rr = r * 1.03 * Math.cos(Math.PI / n) + 0.07;
    let z = z0 + r * 0.8 + ((i + 0.4) / levels) * (high - r * 2.2);
    for (const f of [0.4, 0.7]) if (z < z0 + high * f + 0.6 && z + tall > z0 + high * f - 0.1) z = z0 + high * f + 0.65;   // ei vyön päälle
    if (z + tall < z1 - r * 0.7) k.plate(x + Math.cos(a) * rr, y + Math.sin(a) * rr, Math.cos(a), Math.sin(a), wide, z, z + tall, '#ffc766', M.WINDOW);
  }
  for (const j of range(fine ? 6 : 4)) {
    const a = r0 * 5 + (j / (fine ? 6 : 4)) * 6.2832, rr = r * 0.86 + 0.05;
    k.plate(x + Math.cos(a) * rr, y + Math.sin(a) * rr, Math.cos(a), Math.sin(a), wide * 0.8, z1 + lip * 0.65, z1 + lip + r * 0.75, '#ffc766', M.WINDOW);
  }
  return e + roof + r * 1.3;
}

/** Viiri tornin huipussa: varjostin heiluttaa kangasta u:n mukaan. */
function pennant(k: Mold, x: number, y: number, z: number, size: number, color: string): void {
  for (const s of [1, -1]) {
    const p: P3[] = [[x, y, z - size * 0.6], [x + size * 1.9, y + size * 0.5, z - size * 0.28], [x, y, z]], uv: UV[] = [[0, 0], [1, 0.5], [0, 1]];
    if (s > 0) k.face(p, color, M.CLOTH, uv); else k.face([p[0], p[2], p[1]], color, M.CLOTH, [uv[0], uv[2], uv[1]]);
  }
}

/** Kaksoiskartio eli leijuva kristalli. */
function crystal(k: Mold, x: number, y: number, z: number, r: number, color: string): void {
  k.lathe(x, y, 6, [[0, z - r * 1.9, color, M.CRYSTAL], [r, z, color, M.CRYSTAL], [0, z + r * 2.4]]);
}

/**
 * Linna talon päälle. h = talon korkeus, low = pohjan alin maanpinta suhteessa lattiatasoon (muuri jatkuu sinne asti),
 * fine = lähellä oleva: enemmän osia ja pyöreämmät tornit.
 */
export function wonderCastle(outline: readonly Vec2[], h: number, low: number, fine: boolean, style?: number): Wonder {
  const ring = clean(outline), o = middle(ring), rnd = (i: number) => chance(ring[0].x, ring[0].y, 70 + i), k = new Mold(o);
  const pal = PALETTES[style ?? Math.floor(rnd(0) * PALETTES.length)], area = Math.abs(ringArea(ring)), s = Math.sqrt(area), S = pal.stone, T = pal.trim, glows: Glow[] = [];
  const wall = Math.max(3.2, h + 1), out = grow(ring, 0.6), foot = grow(ring, 1.15), n = ring.length, small = area < 45;
  let top = wall;

  // Ulkomuuri: viisto juuri, seinä, vyö, sakarat, ikkunat ja viirit
  const edges = out.map((p, i) => { const q = out[(i + 1) % n], len = Math.hypot(q.x - p.x, q.y - p.y) || 1; return { p, q, len, ux: (q.x - p.x) / len, uy: (q.y - p.y) / len, i }; });
  const front = edges.reduce((a, b) => (b.len > a.len ? b : a));
  for (const { p, q, len, ux, uy, i } of edges) {
    const a = foot[i], b = foot[(i + 1) % n], nx = uy, ny = -ux;
    k.face([[a.x, a.y, low - 1.5], [b.x, b.y, low - 1.5], [b.x, b.y, 0.5], [a.x, a.y, 0.5]], T, M.STONE);
    k.face([[a.x, a.y, 0.5], [b.x, b.y, 0.5], [q.x, q.y, 1.4], [p.x, p.y, 1.4]], T, M.STONE);
    k.face([[p.x, p.y, 1.4], [q.x, q.y, 1.4], [q.x, q.y, wall], [p.x, p.y, wall]], S, M.STONE);
    if (len < 1.5) continue;
    const at = (t: number, d: number): Vec2 => ({ x: p.x + ux * t + nx * d, y: p.y + uy * t + ny * d }), mid = at(len / 2, 0.02);
    k.box(mid.x, mid.y, ux, uy, len / 2, 0.24, wall - 0.65, wall, T);
    if (fine || len > 6) {
      const c = clamp(Math.round(len / (fine ? 1.7 : 3.4)), 2, 40);
      for (const j of range(c)) { const m = at(((j + 0.5) / c) * len, 0); k.box(m.x, m.y, ux, uy, (len / c) * 0.29, 0.22, wall, wall + 0.95, S); }
    }
    const gate = edges[i] === front && len > 4.5, cols = Math.floor(len / 3.3), rows = clamp(Math.floor((wall - 2) / 3), 1, fine ? 8 : 4), step = (wall - 2.2) / rows;
    for (const c of range(cols)) {
      const t = ((c + 0.5) / cols) * len;
      if (gate && Math.abs(t - len / 2) < 2.6) continue;
      const cloth = fine && cols > 3 && c % 4 === 1, m = at(t, 0.07);
      if (cloth && wall > 5) { const b = at(t, 0.3); k.plate(b.x, b.y, nx, ny, 1.25, Math.max(1.8, wall - 6), wall - 0.7, pal.cloth, M.CLOTH); }
      else for (const r of range(rows)) k.plate(m.x, m.y, nx, ny, 0.85, 1.9 + r * step, 1.9 + r * step + Math.min(1.9, step * 0.72), '#ffc766', M.WINDOW);
      if (fine && c && wall > 4) { const b = at((c / cols) * len, 0.25); k.box(b.x, b.y, ux, uy, 0.28, 0.4, 0.5, wall * 0.72, T); }
    }
    if (gate) {
      const g = at(len / 2, 0.45), d = at(len / 2, 1.0), high = Math.min(4.4, wall - 0.9);
      k.box(g.x, g.y, ux, uy, 2.1, 0.5, 0, high + 0.8, T);
      k.plate(d.x, d.y, nx, ny, 2.7, 0.1, high, pal.magic, M.WINDOW);
      glows.push({ x: at(len / 2, 1.4).x, y: at(len / 2, 1.4).y, z: 2, size: 5 });
    }
  }
  k.lid(out, wall, T);

  // Kulmatornit ulkokulmiin
  const cr = clamp(s * 0.105, 0.75, 3.1), used: Vec2[] = [];
  if (!small) edges.forEach(({ p, ux, uy, i }) => {
    const e = edges[(i + n - 1) % n], turn = e.ux * uy - e.uy * ux;
    if (turn < 0.5 || used.length >= 9 || used.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < cr * 3.4)) return;
    used.push(p);
    top = Math.max(top, tower(k, p.x, p.y, cr, Math.min(0, low) - 1.5, wall + cr * (1.6 + rnd(i + 5) * 1.8), pal, fine, rnd(i + 20)));
  });

  // Sisälinna: jokaiseen siipeen korkea sali jyrkin katoin ja torniryhmä, joka nousee keskeltä korkeimmalle
  wings(ring).forEach((b, wi) => {
    const main = !wi, bl = b.long / 2, bw = b.wide / 2, at = (u: number, v: number): Vec2 => ({ x: b.cx + u * b.ux - v * b.uy, y: b.cy + u * b.uy + v * b.ux });
    if (small) {
      if (main) top = Math.max(top, tower(k, b.cx, b.cy, clamp(bw * 0.62, 0.8, 2.4), wall - 0.2, wall + s * 0.9, pal, fine, rnd(3)));
      return;
    }
    const parts = clamp(Math.round(b.long / 27), 1, 5), half = bl / parts;
    for (const j of range(parts)) {
      const off = -bl + half * (2 * j + 1), mid = main && j === parts >> 1, q: Box = { ...b, cx: at(off, 0).x, cy: at(off, 0).y };
      const l = half * 0.74, w = bw * 0.68, hall = wall + clamp(w * 1.15, 2.5, 13) * (mid ? 1 : 0.7), rise = clamp(w * 1.9, 2.5, 20);
      if (w < 1.2) continue;
      k.box(q.cx, q.cy, b.ux, b.uy, l, w, wall - 0.1, hall, S);
      k.box(q.cx, q.cy, b.ux, b.uy, l + 0.25, w + 0.25, hall - 0.5, hall, T);
      k.hip(q, l + 0.5, w + 0.5, hall, rise, pal.roof);
      const cols = clamp(Math.floor((l * 2) / 2.6), 1, 12);
      for (const c of range(cols)) for (const side of [1, -1]) {
        const p = at(off - l + ((c + 0.5) / cols) * l * 2, side * (w + 0.06));
        k.plate(p.x, p.y, -side * b.uy, side * b.ux, 0.95, wall + 1.1, hall - 0.8, '#ffc766', M.WINDOW);
      }
      const tr = clamp(w * 0.24, 0.6, 1.9);
      for (const [a, c] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        if (!fine && a * c < 0) continue;
        const p = at(off + a * l, c * w);
        top = Math.max(top, tower(k, p.x, p.y, tr, wall - 0.1, hall + tr * (1.5 + rnd(j * 9 + a * 2 + c + 40) * 2.4), pal, fine, rnd(j * 7 + a + c * 3 + 50)));
      }
      // Päätorni salin toiseen päähän, sivutorni toiseen
      const big = clamp(Math.min(w * 0.55, l * 0.42), 1.1, 5), high = clamp(s * 1.35, 9, 44) * (mid ? 1 : 0.55 + rnd(j + 60) * 0.18), p = at(off - l * 0.3, 0), t = tower(k, p.x, p.y, big, wall, wall + high, pal, fine, rnd(j + 80));
      const m = at(off + l * 0.52, 0), z2 = wall + high * 0.62;
      top = Math.max(top, t, tower(k, m.x, m.y, big * 0.66, wall, z2, pal, fine, rnd(j + 90)));
      if (fine) {
        const c = at(off + l * 0.11, 0), z = wall + high * 0.5;   // silta tornien välissä
        k.box(c.x, c.y, b.ux, b.uy, l * 0.42, big * 0.24, z - 0.5, z + 0.35, T);
        for (const side of [1, -1]) { const e = at(off + l * 0.11, side * big * 0.24); k.box(e.x, e.y, b.ux, b.uy, l * 0.42, 0.12, z + 0.35, z + 1, S); }
        pennant(k, p.x, p.y, t - big * 0.1, big * 1.5, pal.cloth);
      }
      if (mid) {
        const r = big * 0.62, z = t + r * 2.6;
        crystal(k, p.x, p.y, z, r, pal.magic);
        for (const i of range(fine ? 5 : 0)) { const a = (i / 5) * 6.2832; crystal(k, p.x + Math.cos(a) * r * 2.6, p.y + Math.sin(a) * r * 2.6, z - r * (0.4 + (i % 2) * 0.8), r * 0.26, pal.magic); }
        glows.push({ x: p.x, y: p.y, z, size: r * 9, beam: area > 220 });
        top = z + r * 2.4;
      }
    }
  });
  return { geo: k.build(), center: o, top, radius: reach(foot, o), glows: glows.map((g) => ({ ...g, x: g.x - o.x, y: g.y - o.y })), magic: pal.magic };
}

const reach = (ring: readonly Vec2[], o: Vec2) => Math.max(...ring.map((p) => Math.hypot(p.x - o.x, p.y - o.y)));

/** Liekkien värit: reuna, keskiosa ja kuuma sydän. */
export const FLAMES: [string, string, string][] = [['#3a1cff', '#19b7ff', '#e8fbff'], ['#7a10e0', '#ff3fd0', '#ffe6fb'], ['#067a55', '#2cff9a', '#f0ffe0'], ['#c81e00', '#ff9a1f', '#fff3c4']];

/** Taikatuli: talo sulana kalliona ja sen ympärillä sisäkkäiset liekkiseinät, jotka nousevat keskellä korkeimmalle. */
export function wonderFire(outline: readonly Vec2[], h: number, low: number, fine: boolean, style?: number): Wonder & { flames: THREE.BufferGeometry; colors: [string, string, string] } {
  const ring = clean(outline), o = middle(ring), k = new Mold(o), area = Math.abs(ringArea(ring)), s = Math.sqrt(area);
  const colors = FLAMES[style ?? Math.floor(chance(ring[0].x, ring[0].y, 71) * FLAMES.length)], body = grow(ring, 0.5);
  for (const f of crag(body, h * 1.15 + 1.5)) k.face([f.a, f.b, f.c].map((p): P3 => [p[0], p[1], p[2] || low - 1.5]), '#2a2430', M.LAVA);
  const top = h * 1.5 + clamp(s * 0.95, 8, 34);

  // Liekkiseinä: u = matka seinää pitkin (m), v = 0 juuressa ja 1 huipulla, layer = kerroksen siemen
  const pos: number[] = [], flame: number[] = [], idx: number[] = [], rows = fine ? 7 : 4;
  const shell = (base: readonly Vec2[], z0: number, z1: number, close: number, layer: number) => {
    const pts: Vec2[] = [], us: number[] = [];
    let u = 0;
    base.forEach((p, i) => {
      const q = base[(i + 1) % base.length], len = Math.hypot(q.x - p.x, q.y - p.y), c = Math.max(1, Math.round(len / (fine ? 3 : 7)));
      for (const j of range(c)) { pts.push({ x: p.x + ((q.x - p.x) * j) / c - o.x, y: p.y + ((q.y - p.y) * j) / c - o.y }); us.push(u + (len * j) / c); }
      u += len;
    });
    pts.push(pts[0]); us.push(u);
    const at = pos.length / 3, m = pts.length;
    for (const r of range(rows + 1)) {
      const v = r / rows, t = 1 - close * v * v;
      pts.forEach((p, i) => { pos.push(p.x * t, z0 + (z1 - z0) * v, -p.y * t); flame.push(us[i], v, layer, z1 - z0); });
    }
    for (const r of range(rows)) for (const i of range(m - 1)) { const a = at + r * m + i; idx.push(a, a + 1, a + m + 1, a, a + m + 1, a + m); }
  };
  const scaled = (f: number) => ring.map((p) => ({ x: o.x + (p.x - o.x) * f, y: o.y + (p.y - o.y) * f }));
  shell(grow(ring, 1.1), low - 0.6, top * 0.62, 0.25, 0);
  shell(grow(ring, 2), low - 0.6, top * 0.4, 0.1, 1);
  if (fine) shell(grow(ring, 0.7), low - 0.6, top * 0.8, 0.4, 2);
  shell(scaled(0.62), h * 0.5, top, 0.6, 3);
  if (fine) shell(scaled(0.3), h * 0.7, top * 1.2, 0.7, 4);
  const flames = new THREE.BufferGeometry();
  flames.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  flames.setAttribute('aFlame', new THREE.Float32BufferAttribute(flame, 4));
  flames.setIndex(idx);
  flames.computeBoundingSphere();
  return { geo: k.build(), flames, colors, center: o, top: top * 1.2, radius: reach(body, o), glows: [{ x: 0, y: 0, z: h * 0.7, size: s * 1.5 + 5 }], magic: colors[1] };
}
