// Fantasiarakennukset oikean talon pohjan päällä. Pohja jaetaan suorakaiteisiin (L-talosta tulee päärakennus ja siipi),
// ja jokainen suorakaide täytetään osilla, joiden määrä kasvaa koon mukana: pylväät, tornit, päädyt ja ikkunat eivät siis veny.
// Tulos on monikulmioita, jotka 3D-näkymä piirtää sellaisinaan ja pergamenttikartta vinosti ylhäältä.
import type { Vec2 } from '../core/geo';
import { chance, ringArea, type Point } from './crag';
import type { LandmarkKind } from './landmarks';

/** Pinta vastapäivään ulkoa katsoen. part = osan järjestysnumero kaukaa lähelle (2D-kartan piirtojärjestys). */
export interface Face { pts: Point[]; color: string; depth: number }

export interface Box { cx: number; cy: number; ux: number; uy: number; long: number; wide: number }

/** Pienin suorakaide jonkin seinän suuntaan: (ux, uy) on pitkän sivun suunta. */
export function fitBox(ring: readonly Vec2[]): Box {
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
    best = spun({ cx: ((a0 + a1) / 2) * ux - ((b0 + b1) / 2) * uy, cy: ((a0 + a1) / 2) * uy + ((b0 + b1) / 2) * ux, ux, uy, long: a1 - a0, wide: b1 - b0 });
  });
  return best ?? { cx: ring[0].x, cy: ring[0].y, ux: 1, uy: 0, long: 1, wide: 1 };
}

/** Pitkä sivu ensin, ja etupuoli (−v) etelään päin. */
function spun(b: Box): Box {
  const r = b.long >= b.wide ? { ...b } : { ...b, ux: -b.uy, uy: b.ux, long: b.wide, wide: b.long };
  if (r.ux < 0) { r.ux = -r.ux; r.uy = -r.uy; }
  return r;
}

const holds = (x: number, y: number, r: readonly Vec2[]) => r.reduce((is, a, i) => {
  const b = r[(i + r.length - 1) % r.length];
  return (a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x ? !is : is;
}, false);

/** Pohjan sisään mahtuvat suorakaiteet, suurin ensin. */
export function wings(ring: readonly Vec2[]): Box[] {
  const b = fitBox(ring), area = Math.abs(ringArea(ring));
  if (area > b.long * b.wide * 0.88) return [b];
  const nu = Math.min(26, Math.max(4, Math.round(b.long / 1.4))), nv = Math.min(26, Math.max(4, Math.round(b.wide / 1.4))), du = b.long / nu, dv = b.wide / nv;
  const free = Array.from({ length: nv }, (_, j) => Array.from({ length: nu }, (_, i) => {
    const u = (i + 0.5) * du - b.long / 2, v = (j + 0.5) * dv - b.wide / 2;
    return holds(b.cx + u * b.ux - v * b.uy, b.cy + u * b.uy + v * b.ux, ring);
  }));
  const out: Box[] = [];
  while (out.length < 4) {
    let top = 0, spot = [0, 0, 0, 0];
    const up = new Array<number>(nu).fill(0);
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) up[i] = free[j][i] ? up[i] + 1 : 0;
      for (let i = 0; i < nu; i++) for (let k = i, h = up[i]; k < nu && (h = Math.min(h, up[k])); k++) {
        const size = h * dv * (k - i + 1) * du;
        if (size > top) { top = size; spot = [i, k + 1, j - h + 1, j + 1]; }
      }
    }
    const [i0, i1, j0, j1] = spot, long = (i1 - i0) * du, wide = (j1 - j0) * dv;
    if (!top || (out.length && (top < Math.max(14, area * 0.07) || Math.min(long, wide) < 3))) break;
    for (let j = j0; j < j1; j++) free[j].fill(false, i0, i1);
    const u = ((i0 + i1) / 2) * du - b.long / 2, v = ((j0 + j1) / 2) * dv - b.wide / 2;
    out.push(spun({ cx: b.cx + u * b.ux - v * b.uy, cy: b.cy + u * b.uy + v * b.ux, ux: b.ux, uy: b.uy, long, wide }));
  }
  return out;
}

/** Osien piirto suorakaiteen omissa koordinaateissa: u pitkin, v poikki (−v = etupuoli), z ylös. */
class Kit {
  constructor(readonly out: Face[], readonly b: Box) {}
  private part(u: number, v: number, z: number, faces: [Point[], string][]): void {
    const { cx, cy, ux, uy } = this.b, at = ([a, c, h]: Point): Point => [cx + a * ux - c * uy, cy + a * uy + c * ux, h];
    const depth = z * 0.5 - at([u, v, 0])[1];
    for (const [pts, color] of faces) this.out.push({ pts: pts.map(at), color, depth });
  }
  box(u0: number, u1: number, v0: number, v1: number, z0: number, z1: number, color: string, lid = color): void {
    const lo: Point[] = [[u0, v0, z0], [u1, v0, z0], [u1, v1, z0], [u0, v1, z0]], hi = lo.map(([u, v]): Point => [u, v, z1]);
    this.part((u0 + u1) / 2, (v0 + v1) / 2, z0, [...lo.map((p, i): [Point[], string] => [[p, lo[(i + 1) % 4], hi[(i + 1) % 4], hi[i]], color]), [hi, lid]]);
  }
  /** Harjakatto, harja pitkin u-akselia (across = poikki). Päädyt seinän väriä. */
  gable(u0: number, u1: number, v0: number, v1: number, z: number, rise: number, roof: string, wall: string, across = false): void {
    const e = 0.45, um = (u0 + u1) / 2, vm = (v0 + v1) / 2, top = z + rise;
    const f: [Point[], string][] = across
      ? [[[[u0 - e, v1 + e, z], [u0 - e, v0 - e, z], [um, v0 - e, top], [um, v1 + e, top]], roof], [[[u1 + e, v0 - e, z], [u1 + e, v1 + e, z], [um, v1 + e, top], [um, v0 - e, top]], roof],
        [[[u0, v0, z], [u1, v0, z], [um, v0, top - 0.3]], wall], [[[u1, v1, z], [u0, v1, z], [um, v1, top - 0.3]], wall]]
      : [[[[u0 - e, v0 - e, z], [u1 + e, v0 - e, z], [u1 + e, vm, top], [u0 - e, vm, top]], roof], [[[u1 + e, v1 + e, z], [u0 - e, v1 + e, z], [u0 - e, vm, top], [u1 + e, vm, top]], roof],
        [[[u1, v0, z], [u1, v1, z], [u1, vm, top - 0.3]], wall], [[[u0, v1, z], [u0, v0, z], [u0, vm, top - 0.3]], wall]];
    this.part(um, vm, z, f);
  }
  /** Pyöreä osa: r0 alhaalla, r1 ylhäällä (0 = kartio). */
  round(u: number, v: number, r0: number, r1: number, z0: number, z1: number, color: string, n = 8): void {
    const ring = (r: number, z: number) => Array.from({ length: n }, (_, i): Point => [u + Math.cos(((i + 0.5) / n) * 6.2832) * r, v + Math.sin(((i + 0.5) / n) * 6.2832) * r, z]);
    const lo = ring(r0, z0), hi = ring(r1, z1), f = lo.map((p, i): [Point[], string] => [r1 ? [p, lo[(i + 1) % n], hi[(i + 1) % n], hi[i]] : [p, lo[(i + 1) % n], [u, v, z1]], color]);
    if (r1) f.push([hi, color]);
    this.part(u, v, z0, f);
  }
  dome(u: number, v: number, r: number, z: number, color: string, gold: string): void {
    this.round(u, v, r, r * 0.86, z, z + r * 0.5, color);
    this.round(u, v, r * 0.86, r * 0.45, z + r * 0.5, z + r * 0.88, color);
    this.round(u, v, r * 0.45, 0, z + r * 0.88, z + r * 1.05, color);
    this.round(u, v, r * 0.1, 0, z + r, z + r * 1.7, gold, 4);
  }
  /** Muurinsakarat suorakaiteen reunoille. */
  teeth(u0: number, u1: number, v0: number, v1: number, z: number, color: string): void {
    const w = 0.8, row = (a: number, b: number, put: (m: number) => void) => { const n = Math.min(9, Math.max(2, Math.round((b - a) / 2.8))); for (let i = 0; i < n; i++) put(a + w / 2 + ((b - a - w) * i) / (n - 1)); };
    for (const v of [v1 - w / 2, v0 + w / 2]) row(u0, u1, (u) => this.box(u - w / 2, u + w / 2, v - w / 2, v + w / 2, z, z + 1.1, color));
    for (const u of [u0 + w / 2, u1 - w / 2]) if (v1 - v0 > 7) row(v0 + 2, v1 - 2, (v) => this.box(u - w / 2, u + w / 2, v - w / 2, v + w / 2, z, z + 1.1, color));
  }
  /** Rivi ikkunoita molemmille pitkille seinille, ja ovi eteen. */
  windows(u0: number, u1: number, v0: number, v1: number, z: number, high: number, color: string, door?: string): void {
    const n = Math.min(9, Math.floor((u1 - u0) / 4)), o = 0.07, w = 0.55;
    for (let i = 0; i < n; i++) {
      const m = u0 + ((i + 0.5) / n) * (u1 - u0), gate = door && i === n >> 1;
      const [half, a, b] = gate ? [0.9, 0.85, 3.2] : [w, z, z + high];
      this.part(m, v0 - o, a, [[[[m - half, v0 - o, a], [m + half, v0 - o, a], [m + half, v0 - o, b], [m - half, v0 - o, b]], gate ? door : color]]);
      this.part(m, v1 + o, z, [[[[m + w, v1 + o, z], [m - w, v1 + o, z], [m - w, v1 + o, z + high], [m + w, v1 + o, z + high]], color]]);
    }
  }
  /** Viiri: salko ja kolmio. */
  flag(u: number, v: number, z: number, color: string): void {
    this.box(u - 0.09, u + 0.09, v - 0.09, v + 0.09, z, z + 3.4, '#5c3a1e');
    this.part(u, v - 0.1, z + 3, [[[[u, v, z + 2], [u + 2.2, v, z + 2.7], [u, v, z + 3.4]], color], [[[u, v, z + 3.4], [u + 2.2, v, z + 2.7], [u, v, z + 2]], color]]);
  }
}

const GLOW = '#ffd98a', GOLD = '#e8b93e', DOOR = '#5a3a22', BASE = '#a89f90';
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
/** Kuinka monta noin step-kokoista osaa mahtuu, rajattuna. */
const fits = (len: number, step: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(len / step)));

/** l, w = puolikkaat sivut, h = seinän korkeus, main = päärakennus, r = arpa 0..1. */
type Design = (k: Kit, l: number, w: number, h: number, main: boolean, r: number) => void;
const F = 0.8;   // jalustan yläpinta

const DESIGNS: Record<LandmarkKind, Design> = {
  /** Marmoritemppeli: pylväsrivi, sisähuone ja kullattu harja. */
  temple(k, l, w, h) {
    const m = '#eee5d2', t = Math.min(0.55, w * 0.12), top = F + h, nu = fits(l * 2, 3.6, 3, 12), nv = fits(w * 2, 3.6, 2, 6);
    k.box(-l + 0.6, l - 0.6, -w + 0.6, w - 0.6, F, F + 0.5, '#d9cdb4');
    const inU = Math.min(2.4, l * 0.3), inV = Math.min(2.4, w * 0.34);
    k.box(-l + inU, l - inU, -w + inV, w - inV, F + 0.5, top, '#cdbf9f');
    k.windows(-l + inU, l - inU, -w + inV, w - inV, F + 1.4, h * 0.5, '#6b5b86', DOOR);
    const pillar = (u: number, v: number) => k.round(u, v, t, t * 0.85, F + 0.5, top, m, 5);
    for (const i of range(nu)) for (const s of [1, -1]) pillar(-l + 1 + ((l * 2 - 2) * i) / (nu - 1), s * (w - 1));
    for (const i of range(nv).slice(1, -1)) for (const s of [1, -1]) pillar(s * (l - 1), -w + 1 + ((w * 2 - 2) * i) / (nv - 1));
    k.box(-l + 0.3, l - 0.3, -w + 0.3, w - 0.3, top, top + 0.8, m);
    const rise = Math.min(6, w * 0.5);
    k.gable(-l + 0.3, l - 0.3, -w + 0.3, w - 0.3, top + 0.8, rise, '#c98a4b', m);
    for (const s of [-1, 1]) k.round(s * (l - 0.4), 0, 0.5, 0, top + 0.6 + rise, top + 2.8 + rise, GOLD, 4);
  },
  /** Velhoakatemia: kivihalli, kulmatornit ja keskellä kupoli tai torni, jossa hehkuu kide. */
  academy(k, l, w, h, main) {
    const stone = '#cfc3d0', roof = '#6a4a9c', r = Math.min(3, Math.max(1.1, w * 0.26)), in1 = r * 0.6, top = F + h, rise = Math.min(8, w * 0.75);
    k.box(-l + in1, l - in1, -w + in1, w - in1, F, top, stone);
    k.windows(-l + r * 1.6, l - r * 1.6, -w + in1, w - in1, F + 1.2, Math.min(3, h * 0.6), GLOW, DOOR);
    k.gable(-l + in1, l - in1, -w + in1, w - in1, top, rise, roof, stone);
    const n = main ? fits(l * 2, 17, 2, 5) : 2;
    for (const i of range(n)) for (const s of [1, -1]) {
      if (!main && s > 0) continue;
      const u = -l + r + ((l * 2 - r * 2) * i) / (n - 1), v = s * (w - r);
      k.round(u, v, r, r * 0.92, F, top + r, stone, 7);
      k.round(u, v, r * 1.25, 0, top + r, top + r * 4.4, roof, 7);
    }
    if (!main || w < 3.5) return;
    const c = Math.min(5, w * 0.5), z = top + rise * 0.45;
    if (w > 7) { k.round(0, 0, c, c, z, z + c * 0.9, stone); k.dome(0, 0, c * 1.08, z + c * 0.9, '#3f8f9a', GOLD); }
    else {
      k.round(0, 0, c, c * 0.9, z, z + c * 2.6, stone);
      k.round(0, 0, c * 1.3, c * 1.3, z + c * 2.6, z + c * 2.9, roof);
      k.round(0, 0, 0.1, c * 0.55, z + c * 3, z + c * 4, '#8fe4f2', 5);
      k.round(0, 0, c * 0.55, 0, z + c * 4, z + c * 5.6, '#8fe4f2', 5);
    }
  },
  /** Linnake: sakaramuurit, päätorni ja viirit. */
  keep(k, l, w, h, main) {
    const stone = '#b3a792', dark = '#94897a', top = F + h, t = Math.min(4.2, Math.max(1.6, w * 0.42));
    k.box(-l, l, -w, w, F, top, stone, dark);
    k.windows(-l, l, -w, w, F + h * 0.45, Math.min(1.6, h * 0.35), '#4a4240', DOOR);
    k.teeth(-l, l, -w, w, top, stone);
    if (!main) return;
    const n = fits(l * 2, 34, 1, 3);
    for (const i of range(n)) {
      const u = n === 1 ? 0 : (-l + t * 1.4) + ((l * 2 - t * 2.8) * i) / (n - 1), high = top + t * (i === n >> 1 ? 2.2 : 1.5);
      k.box(u - t, u + t, -t, t, top, high, stone, dark);
      k.windows(u - t, u + t, -t, t, top + t * 0.8, 1.6, GLOW);
      k.teeth(u - t, u + t, -t, t, high, stone);
      k.round(u, 0, t * 0.8, 0, high, high + t * 1.5, '#8e2f2c', 4);
      if (i === n >> 1) k.flag(u, 0, high + t * 1.4, '#d8432f');
    }
  },
  /** Kauppahalli: rivi päätyjä kirjavin katoin ja kojukatokset edessä. */
  market(k, l, w, h) {
    const n = fits(l * 2, 9, 1, 9), step = (l * 2) / n, roofs = ['#c25b35', '#2f8f80', '#d19a35'], walls = ['#e6d3a6', '#d9bf8c'], top = F + h, deep = Math.min(1.6, w * 0.25);
    range(n).forEach((i) => {
      const u0 = -l + step * i, u1 = u0 + step, wall = walls[i % 2], roof = roofs[i % 3];
      k.box(u0, u1, -w + deep, w, F, top, wall);
      k.windows(u0, u1, -w + deep, w, top - 1.6, 1.1, GLOW);
      k.gable(u0 + 0.45, u1 - 0.45, -w + deep, w, top, Math.min(7, step * 0.55), roof, wall, true);
      for (const j of range(4)) {
        const a = u0 + (step * j) / 4, b = a + step / 4;
        k.box(a, b, -w, -w + deep, F + 2.3, F + 2.5, j % 2 ? '#f3e6c6' : roof);
      }
      k.box(u0 + step * 0.2, u1 - step * 0.2, -w + 0.2, -w + deep, F, F + 1.1, '#8a5a30', ['#d85b3f', '#e3b341', '#7fae4a'][i % 3]);
    });
  },
  /** Majatalo: vaaleat seinät, puupalkit, jyrkkä katto, kattoikkunat ja savupiiput. */
  inn(k, l, w, h, main, r) {
    const wall = '#efe2c2', wood = '#6b4426', roof = ['#a5482c', '#7a5632', '#4f7a4a'][Math.floor(r * 3)], top = F + h, rise = Math.min(9, Math.max(2, w * 0.95)), n = fits(l * 2, 4.5, 1, 9);
    k.box(-l + 0.3, l - 0.3, -w + 0.3, w - 0.3, F, top, wall);
    for (const i of range(n + 1)) { const u = -l + 0.45 + ((l * 2 - 0.9) * i) / n; for (const v of [-w + 0.25, w - 0.25]) k.box(u - 0.16, u + 0.16, v - 0.12, v + 0.12, F, top, wood); }
    k.windows(-l + 0.3, l - 0.3, -w + 0.3, w - 0.3, F + 1, Math.min(1.5, h * 0.4), GLOW, DOOR);
    k.gable(-l + 0.3, l - 0.3, -w + 0.3, w - 0.3, top, rise, roof, wall);
    const d = fits(l * 2, 9, 1, 5), s = Math.min(1.5, w * 0.35);
    if (w > 2.6) for (const i of range(d)) {
      const u = -l + (l * 2 * (i + 0.5)) / d;
      k.box(u - s, u + s, -w * 0.72, -w * 0.2, top + rise * 0.15, top + rise * 0.15 + s, wall);
      k.gable(u - s, u + s, -w * 0.72, -w * 0.1, top + rise * 0.15 + s, s, roof, wall, true);
    }
    k.box(l * 0.55, l * 0.55 + 1, 0.2, 1.2, top + rise * 0.5, top + rise + 1.5, '#8a7a6c');
    if (main && l > 9) k.box(-l * 0.6, -l * 0.6 + 1, 0.2, 1.2, top + rise * 0.5, top + rise + 1.3, '#8a7a6c');
  },
  /** Noidan torni: pyöreä kivitorni, ulkoneva yläkerta ja korkea suippo katto. */
  tower(k, l, w, h, main, r) {
    const stone = '#a99c94', roof = r < 0.5 ? '#3c6e70' : '#7b3f73', c = Math.min(6, w * 0.82), top = F + Math.max(6, h * 1.5);
    if (!main) { DESIGNS.inn(k, l, w, h, main, r); return; }
    if (l - w > 1.5) { k.box(-l, l, -w * 0.7, w * 0.7, F, F + h * 0.7, '#cdb78c'); k.gable(-l, l, -w * 0.7, w * 0.7, F + h * 0.7, w * 0.6, roof, '#cdb78c'); }
    k.round(0, 0, c, c * 0.8, F, top, stone);
    k.round(0, 0, c * 0.8, c * 1.05, top, top + 0.8, '#6b4426');
    k.round(0, 0, c * 1.05, c * 1.05, top + 0.8, top + 3, '#efe2c2');
    k.windows(-2, 2, -c * 0.98, c * 0.98, top + 1.3, 1.1, GLOW);
    k.windows(-2, 2, -c * 0.86, c * 0.86, F + 3.4, 1.1, GLOW);
    k.round(0, 0, c * 1.35, c * 0.5, top + 3, top + 3 + c, roof);
    k.round(0, 0, c * 0.5, 0, top + 3 + c, top + 3 + c * 3, roof);
  },
};

/** Rakennuksen pinnat pohjan päälle. h = oikean talon korkeus. */
export function fantasyBuilding(ring: readonly Vec2[], h: number, kind: LandmarkKind): Face[] {
  const area = ringArea(ring), out: Face[] = [];
  if (ring.length < 3 || Math.abs(area) < 6) return out;
  const base = area < 0 ? [...ring].reverse() : ring, lid = base.map((p): Point => [p.x, p.y, F]);
  // Jalusta on tarkasti oikean talon muotoinen
  base.forEach((p, i) => { const q = base[(i + 1) % base.length]; out.push({ pts: [[p.x, p.y, 0], [q.x, q.y, 0], [q.x, q.y, F], [p.x, p.y, F]], color: BASE, depth: -1e9 }); });
  out.push({ pts: lid, color: '#bdb29c', depth: -1e9 });
  const list = wings(base), r = chance(base[0].x, base[0].y, 41);
  list.forEach((b, i) => {
    const wall = Math.min(14, Math.max(3, Math.min(h, b.wide * 0.9))) * (i ? 0.8 : 1);
    DESIGNS[kind](new Kit(out, b), b.long / 2, b.wide / 2, wall, !i, r);
  });
  return out;
}
