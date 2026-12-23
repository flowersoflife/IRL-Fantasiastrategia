// Oikeat rakennukset fantasia-asussa: pohjan muoto, suunta ja koko kartasta. Useimmat talot ovat rosoisia kallioita (crag.ts),
// ja osa fantasiarakennuksia (landmarks.ts valitsee, fantasyBuildings.ts muotoilee).
// Ne yhdistetään lohkoittain (yksi piirtokutsu lohkoa ja lajia kohden), värit pisteväreinä.
import earcut from 'earcut';
import * as THREE from 'three';
import type { Vec2 } from '../core/geo';
import { chance, crag, facing, toEdge, type Point } from '../map/crag';
import { fantasyBuilding } from '../map/fantasyBuildings';
import type { LandmarkKind } from '../map/landmarks';

/** Rakennus: ulkoreuna paikallisina metreinä (ei toistettua loppupistettä), korkeus ja fantasiarakennuksen laji (ilman sitä kallio). */
export interface House { ring: Vec2[]; h: number; kind?: LandmarkKind | null }

/** Korkeudet maastoon: tyvi rinteen alareunan alle, muu yläreunan mukaan (level = true: kulmien keskikorkeuden, kuten oikea talo rinteessä). */
function onGround(ring: readonly Vec2[], ground: (x: number, y: number) => number, level = false): (p: Point) => number {
  const hs = ring.map((p) => ground(p.x, p.y)), low = Math.min(...hs), floor = level ? mean(hs) : Math.max(...hs);
  return (p) => (p[2] ? floor + p[2] : low - 1.5);
}
export const mean = (v: readonly number[]): number => v.reduce((s, x) => s + x, 0) / v.length;

/** Fantasiarakennukset oikeiden talojen pohjilla. */
export function housesMesh(houses: readonly House[], ground: (x: number, y: number) => number, level = false): THREE.Mesh | null {
  const pos: number[] = [], col: number[] = [], c = new THREE.Color();
  for (const { ring, h, kind } of houses) {
    if (!kind || !ring.length) continue;
    const lift = onGround(ring, ground, level), tone = 0.92 + chance(ring[0].x, ring[0].y, 14) * 0.16;
    for (const { pts, color } of fantasyBuilding(ring, h, kind)) {
      // Vain jalustan kansi voi olla kovera
      const index = pts.length > 8 || (pts.length > 4 && pts.every((p) => p[2] === pts[0][2])) ? earcut(pts.flatMap((p) => [p[0], p[1]])) : pts.slice(2).flatMap((_, i) => [0, i + 1, i + 2]);
      c.set(color).multiplyScalar(tone);
      for (const i of index) { pos.push(pts[i][0], lift(pts[i]), -pts[i][1]); col.push(c.r, c.g, c.b); }
    }
  }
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
    const lift = onGround(ring, ground), stone = ROCK[Math.floor(chance(ring[0].x, ring[0].y, 11) * ROCK.length)];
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

/** Kameranäkymän fantasiarakennus oikean talon päällä. top = katon huippu (m). */
export interface Landmark {
  mesh: THREE.Mesh; shade: THREE.Mesh; ring: readonly Vec2[]; x: number; y: number; top: number;
  /** Oikean talon korkeus ja lattian korkeus (m) sekä pohjan mitat pisimmän seinän suunnassa, leijuvaa saarta varten. */
  h: number; floor: number; base: Footprint;
}
/** Leijuvan rakennuksen seinät loppuvat lattiaan. Maassa ne jatkuvat rinteen alareunan alle, mikä pistäisi saaren läpi. */
export function trimBase({ mesh, floor }: Pick<Landmark, 'mesh' | 'floor'>, trim: boolean): void {
  const geo = mesh.geometry, d = geo.userData as { full?: THREE.BufferAttribute; cut?: THREE.BufferAttribute };
  d.full ??= geo.getAttribute('position') as THREE.BufferAttribute;
  if (trim && !d.cut) {
    d.cut = d.full.clone();
    for (let i = 0; i < d.cut.count; i++) d.cut.setY(i, Math.max(floor - 0.2, d.cut.getY(i)));
  }
  const want = trim ? d.cut! : d.full;
  if (geo.getAttribute('position') !== want) geo.setAttribute('position', want);
}
/** Pohjan keskikohta, puolikkaat mitat (m) ja pisimmän seinän suunta (rad). */
export interface Footprint { x: number; y: number; a: number; b: number; turn: number }

export function footprint(ring: readonly Vec2[]): Footprint {
  let turn = 0, longest = 0;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length], len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len > longest) { longest = len; turn = Math.atan2(q.y - p.y, q.x - p.x); }
  });
  const c = Math.cos(turn), s = Math.sin(turn), us = ring.map((p) => p.x * c + p.y * s), vs = ring.map((p) => p.y * c - p.x * s);
  const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs), u = (u0 + u1) / 2, v = (v0 + v1) / 2;
  return { x: u * c - v * s, y: u * s + v * c, a: (u1 - u0) / 2, b: (v1 - v0) / 2, turn };
}

/** Fantasiarakennukset yksitellen, jotta pelaajan vieressä oleva voidaan piilottaa. */
export function landmarks(houses: readonly House[], ground: (x: number, y: number) => number): Landmark[] {
  let shared: THREE.Material | null = null;
  return houses.flatMap((house) => {
    const mesh = house.kind ? housesMesh([house], ground, true) : null;
    if (!mesh) return [];
    // Yksi yhteinen materiaali
    if (shared) { (mesh.material as THREE.Material).dispose(); mesh.material = shared; } else shared = mesh.material as THREE.Material;
    mesh.geometry.computeBoundingBox();
    const b = mesh.geometry.boundingBox!, shade = contactShade(house.ring, ground);
    mesh.add(shade);
    return { mesh, shade, ring: house.ring, x: (b.min.x + b.max.x) / 2, y: -(b.min.z + b.max.z) / 2, top: b.max.y, h: house.h, floor: mean(house.ring.map((p) => ground(p.x, p.y))), base: footprint(house.ring) };
  });
}

const SHADE = new THREE.MeshBasicMaterial({ color: '#000000', vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });

/** Pehmeä varjo maassa seinän juuressa: ilman sitä rakennus näyttää kameran kuvassa leijuvan. */
export function contactShade(ring: readonly Vec2[], ground: (x: number, y: number) => number): THREE.Mesh {
  const cx = mean(ring.map((p) => p.x)), cy = mean(ring.map((p) => p.y)), pos: number[] = [], col: number[] = [];
  const out = ring.map((p) => { const d = Math.hypot(p.x - cx, p.y - cy) || 1; return { x: p.x + ((p.x - cx) / d) * 1.6, y: p.y + ((p.y - cy) / d) * 1.6 }; });
  const put = (p: Vec2, a: number) => { pos.push(p.x, ground(p.x, p.y) + 0.05, -p.y); col.push(0, 0, 0, a); };
  ring.forEach((p, i) => {
    const j = (i + 1) % ring.length;
    put(p, 0.6); put(ring[j], 0.6); put(out[j], 0);
    put(p, 0.6); put(out[j], 0); put(out[i], 0);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  return new THREE.Mesh(geo, SHADE);
}

/** Etäisyys talon seinään (m), sisällä 0. */
export function toWall(ring: readonly Vec2[], p: Vec2): number {
  let inside = false;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  });
  return inside ? 0 : toEdge(p, ring);
}

/** Kalliot ja rakennukset 3 × 3 lohkossa, jotta näkymän ulkopuoliset jäävät piirtämättä. */
export function housesMeshes(houses: readonly House[], size: number, ground: (x: number, y: number) => number): THREE.Mesh[] {
  const lots = new Map<number, House[]>(), lot = (v: number) => Math.min(2, Math.max(0, Math.floor((v / size + 0.5) * 3)));
  for (const h of houses) {
    const key = lot(h.ring[0].x) * 3 + lot(h.ring[0].y), list = lots.get(key);
    if (list) list.push(h); else lots.set(key, [h]);
  }
  return [...lots.values()].flatMap((list) => [rocksMesh(list.filter((h) => !h.kind), ground) ?? [], housesMesh(list.filter((h) => h.kind), ground) ?? []].flat());
}
