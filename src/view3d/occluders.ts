// AR-näkymän peittäjät: oikea maanpinta, talot ja puut näkymättöminä muotoina, jotka piirtyvät vain syvyyspuskuriin.
// Niiden takana olevat pelin hahmot jäävät piirtymättä, joten kameran kuvan metsä, talo tai mäki peittää ne.
// Kohdistuksen aikana samat talot ja puut näytetään läpikuultavina, jotta ne voi asettaa oikeiden päälle.
import earcut from 'earcut';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Vec2 } from '../core/geo';
import { CELL, T, type Grid } from '../campaign/terrain';
import { hash } from '../campaign/squadLayer';
import type { Tree } from '../map/trees';
import { mean, type House } from './houses';

type Ground = (x: number, y: number) => number;
/** Puut lohkoittain, jotta näkymän ulkopuoliset jäävät piirtämättä. */
const LOTS = 6;

/**
 * Peittäjän materiaali. near = tätä lähempänä oleva pinta ei peitä: GPS heittää metrejä, joten vieressä oleva puu
 * tai seinä voisi muuten osua kameran kohdalle ja peittää kaiken. sink = pinta painetaan alemmas, kauempana enemmän: korkeusmalli
 * heittää talojen vieressä jopa metrin, ja liian ylhäällä oleva maa leikkaisi rakennuksen tyven pois, jolloin se näyttää leijuvan.
 */
export function occluderMaterial(near: { value: number }, tint: string, sink = false): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uNear: near, uTint: { value: new THREE.Color(tint) } },
    vertexShader: `
      varying vec3 vP;
      void main() {
        vec4 p = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          p = instanceMatrix * p;
        #endif
        ${sink ? 'p.y -= 0.4 + 0.015 * length((modelViewMatrix * p).xyz);' : ''}
        p = modelViewMatrix * p;
        vP = p.xyz;
        gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: `
      uniform float uNear;
      uniform vec3 uTint;
      varying vec3 vP;
      void main() {
        if (length(vP) < uNear) discard;
        gl_FragColor = vec4(uTint, 0.38);
      }`,
    // Hahmon jalat ja talon reunaviiva ovat tasan pinnassa: peittäjä hieman kauemmas, jotta ne eivät katkeile
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 4,
  });
  mat.colorWrite = false;
  return mat;
}

/** Näkyviin kohdistuksen ajaksi tai takaisin näkymättömäksi. */
export function showOccluder(mat: THREE.ShaderMaterial, on: boolean): void {
  mat.colorWrite = on;
  mat.transparent = on;
  mat.needsUpdate = true;
}

/** Myötäpäivään kiertävä pohja käännetään, jotta seinien ulkopuoli on aina ulospäin. */
const ccw = (ring: readonly Vec2[]): Vec2[] => {
  let a = 0;
  ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]; a += p.x * q.y - q.x * p.y; });
  return a < 0 ? [...ring].reverse() : [...ring];
};

/** Talot suorina lohkoina oikeilla pohjilla ja korkeuksilla (solidIf valitsee talot), sekä kaikkien talojen reunaviivat kohdistusta varten. */
export function houseOccluders(houses: readonly House[], ground: Ground, solidIf: (h: House) => boolean = () => true): { solid: THREE.BufferGeometry; edges: THREE.BufferGeometry } {
  const pos: number[] = [], line: number[] = [];
  for (const house of houses) {
    if (house.ring.length < 3) continue;
    const ring = ccw(house.ring), hs = ring.map((p) => ground(p.x, p.y)), low = Math.min(...hs) - 1, top = mean(hs) + house.h;
    const full = solidIf(house);
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length];
      if (full) pos.push(p.x, low, -p.y, q.x, low, -q.y, q.x, top, -q.y, p.x, low, -p.y, q.x, top, -q.y, p.x, top, -p.y);
      line.push(p.x, top, -p.y, q.x, top, -q.y, p.x, hs[i], -p.y, p.x, top, -p.y, p.x, hs[i], -p.y, q.x, hs[(i + 1) % ring.length], -q.y);
    });
    if (full) for (const i of earcut(ring.flatMap((p) => [p.x, p.y]))) pos.push(ring[i].x, top, -ring[i].y);
  }
  const solid = new THREE.BufferGeometry(), edges = new THREE.BufferGeometry();
  solid.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  edges.setAttribute('position', new THREE.Float32BufferAttribute(line, 3));
  return { solid, edges };
}

/** Ilman talotietoa: pelin taloruudut lohkoina. */
export function gridHouses(grid: Grid): House[] {
  const out: House[] = [], r = CELL / 2;
  grid.cells.forEach((c, i) => {
    if (c !== T.HOUSE) return;
    const p = grid.center(i);
    out.push({ ring: [{ x: p.x - r, y: p.y - r }, { x: p.x + r, y: p.y - r }, { x: p.x + r, y: p.y + r }, { x: p.x - r, y: p.y + r }], h: 6 });
  });
  return out;
}

/** Ilman laserkeilausta: puut arvotaan pelin metsäruutuihin (noin 400 puuta hehtaarilla). */
export function gridTrees(grid: Grid): Tree[] {
  const out: Tree[] = [];
  grid.cells.forEach((c, i) => {
    if (c !== T.FOREST) return;
    const p = grid.center(i);
    for (let k = 0; k < 4; k++) out.push({
      x: p.x + ((k & 1) - 0.5 + (hash(i * 13 + k) - 0.5) * 0.9) * CELL * 0.5, y: p.y + ((k >> 1) - 0.5 + (hash(i * 19 + k) - 0.5) * 0.9) * CELL * 0.5, h: 11 + hash(i * 23 + k) * 9,
    });
  });
  return out;
}

/**
 * Puun muoto, 1 korkea ja 1 leveä. Latvus peittää kokonaan. Sen alla on runkoa leveämpi pylväs, joka vastaa runkoa,
 * alaoksia ja aluskasvillisuutta, joten metsään näkee silmän korkeudella noin 25 metriä eikä läpi asti.
 */
function treeGeometry(): THREE.BufferGeometry {
  const crown = new THREE.IcosahedronGeometry(0.5, 1).scale(1, 0.72, 1).translate(0, 0.64, 0);
  const stem = new THREE.CylinderGeometry(0.1, 0.1, 0.5, 5, 1, true).translate(0, 0.25, 0).toNonIndexed();
  for (const g of [crown, stem]) { g.deleteAttribute('uv'); g.deleteAttribute('normal'); }
  return mergeGeometries([crown, stem])!;
}

export function treeOccluders(trees: readonly Tree[], size: number, ground: Ground, mat: THREE.Material): THREE.InstancedMesh[] {
  const lots = new Map<number, Tree[]>(), lot = (v: number) => Math.min(LOTS - 1, Math.max(0, Math.floor((v / size + 0.5) * LOTS)));
  for (const t of trees) {
    const k = lot(t.x) * LOTS + lot(t.y), list = lots.get(k);
    if (list) list.push(t); else lots.set(k, [t]);
  }
  const geo = treeGeometry(), m = new THREE.Matrix4();
  return [...lots.values()].map((list) => {
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((t, i) => {
      const w = 2.2 + 0.17 * t.h;   // latvuksen leveys kuten 3D-näkymässä
      mesh.setMatrixAt(i, m.makeScale(w, t.h, w).setPosition(t.x, ground(t.x, t.y) - 0.2, -t.y));
    });
    mesh.computeBoundingSphere();
    return mesh;
  });
}
