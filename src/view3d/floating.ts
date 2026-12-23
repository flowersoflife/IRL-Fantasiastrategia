// Leijuva tyyli kameranäkymään 🪽: maassa seisova linna tai kävelevä joukko näyttää väärältä heti, kun GPS heittää, mutta leijuvalla ei ole
// kosketuskohtaa, josta heiton huomaisi. Linnat, rakennukset ja kohteet ovat siksi kivisaarilla ilmassa ja joukot jalattomia henkiä, joiden yllä liehuu sotalippu.
// Vain ulkoasu: säännöt, paikat ja kartta eivät muutu.
import * as THREE from 'three';
import { modelMaterial, type Model } from './models';

/** Linnan pihan korkeus maasta (m). Saaren alakärki jää silmien yläpuolelle. */
export const DECK = 16;
/** Saaren paksuus säteeseen verrattuna. */
const DEPTH = 0.6;
/** Saaren säde linnan säteeseen verrattuna. */
export const WIDE = 1.04;

const wobble = (n: number) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };

/** Muut saaret ovat linnan saarta litteämpiä, jotta rakennus näkyy maasta eikä jää saarensa taakse. */
export const FLAT = 0.5;
/** Muun rakennuksen pihan korkeus maasta (m), kun saaren säde on r: alakärki jää silmien yläpuolelle. */
export const deckOf = (r: number) => 2.8 + (DEPTH * FLAT + 0.03) * r;
/** Oikean talon päällä leijuvan rakennuksen nosto (m): saaren alakärki jää talon katon (h) yläpuolelle. */
export const overHouse = (h: number, r: number) => Math.max(6, h + 1 + (DEPTH * FLAT + 0.03) * r);

/** Hahmon jalkojen korkeus maasta (m): isompi hahmo leijuu korkeammalla. */
export const spiritLift = (size: number) => 0.8 + 0.7 * size;

/** Hidas keinunta: korkeus (m) ja sivuheilunta (m) ajan t (s) ja hahmon oman vaiheen mukaan. */
export function drift(t: number, phase: number): { up: number; x: number; y: number } {
  return { up: Math.sin(t * 1.3 + phase) * 0.22, x: Math.sin(t * 0.55 + phase * 2) * 0.2, y: Math.cos(t * 0.47 + phase * 3) * 0.2 };
}

/** Kivisaari: nurmi päällä, repaleinen kallio kapenee alas. Säde 1, yläpinta korkeudella 0. */
export function islandGeometry(seed: number): THREE.BufferGeometry {
  const around = 22, rows = [[0.62, 0.03], [1, 0], [1.03, -0.07], [0.88, -0.14], [0.66, -0.26], [0.4, -0.4], [0.16, -0.51]];
  const at = (r: number, a: number): THREE.Vector3 => {
    const k = a % around, [rad, y] = rows[r], n = wobble(seed + k * 3.7 + r * 11.3), ang = (k / around) * Math.PI * 2;
    const R = rad * (r === 0 ? 1 : 0.92 + 0.16 * wobble(seed + k * 5.1)) * (r > 2 ? 0.75 + 0.5 * n : 1);
    return new THREE.Vector3(Math.cos(ang) * R, y - (r > 2 ? n * 0.09 : 0), Math.sin(ang) * R);
  };
  const pos: number[] = [], col: number[] = [], c = new THREE.Color();
  const tri = (a: THREE.Vector3, b: THREE.Vector3, d: THREE.Vector3, color: string, shade: number) => {
    c.set(color).multiplyScalar(shade);
    for (const v of [a, b, d]) { pos.push(v.x, v.y, v.z); col.push(c.r, c.g, c.b); }
  };
  const top = new THREE.Vector3(0, 0.03, 0), tip = new THREE.Vector3(0.05, -DEPTH, -0.04);
  for (let a = 0; a < around; a++) {
    const g = 0.9 + 0.2 * wobble(seed + a);
    tri(top, at(0, a + 1), at(0, a), '#6fa045', g);
    for (let r = 0; r < rows.length - 1; r++) {
      const color = r < 2 ? '#649340' : r === 2 ? '#94714c' : '#a39cae', s = 0.8 + 0.35 * wobble(seed + a * 7 + r * 13);
      tri(at(r, a), at(r, a + 1), at(r + 1, a), color, s);
      tri(at(r, a + 1), at(r + 1, a + 1), at(r + 1, a), color, s * 0.94);
    }
    tri(at(rows.length - 1, a), at(rows.length - 1, a + 1), tip, '#8d869b', 0.9);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  return geo;
}

interface Island { group: THREE.Group; rocks: THREE.Object3D[]; mist: THREE.Sprite[]; phase: number }
interface Banner { mesh: THREE.Mesh; key: string }

export class Floating {
  /** Leijuva tyyli on päällä. */
  on = false;
  readonly group = new THREE.Group();
  private readonly time = { value: 0 };
  private readonly rock = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide, emissive: '#3a3648' }); // alapinta ei jää mustaksi taivasta vasten
  private readonly mistMat = new THREE.SpriteMaterial({ map: mistTexture(), transparent: true, opacity: 0.5, depthWrite: false });
  private readonly islands = new Map<number, Island>();
  /** Saarten muodot, joita saaret jakavat. */
  private readonly shapes = new Map<number, THREE.BufferGeometry>();
  private readonly banners = new Map<number, Banner>();
  private readonly cloths = new Map<string, THREE.MeshBasicMaterial>();
  private readonly cloth = new THREE.PlaneGeometry(1, 1.5, 8, 12).translate(0, -0.75, 0);

  setOn(on: boolean): void {
    this.on = this.group.visible = on;
    if (!on) { this.keepIslands(new Set()); this.keepBanners(new Set()); }
  }

  tick(now: number): void { this.time.value = (now / 1000) % 3600; }

  /** Hidas keinunta (m), kokoon suhteutettu. */
  sway(id: number, r: number): number { return Math.sin(this.time.value * 0.7 + id) * Math.min(0.7, r * 0.05); }

  /** Saari rakennuksen alle: x, y, z = pihan keskikohta, rx ja rz = säteet (m), turn = kierto, flat = paksuus. Linnan saarella (flat 1) on irtokiviä ja enemmän sumua. */
  island(id: number, x: number, y: number, z: number, rx: number, rz = rx, turn = 0, flat = FLAT): void {
    let v = this.islands.get(id);
    if (!v) {
      const group = new THREE.Group(), rocks: THREE.Object3D[] = [], mist: THREE.Sprite[] = [];
      const main = new THREE.Mesh(this.shape(id), this.rock), big = flat === 1;
      group.add(main);
      for (let k = 0; k < (big ? 5 : 0); k++) {
        const m = new THREE.Mesh(this.shape(id + k + 1), this.rock);
        m.scale.setScalar(0.07 + 0.08 * wobble(id + k * 3));
        rocks.push(m);
        group.add(m);
      }
      for (let k = 0; k < (big ? 7 : 1); k++) {
        const s = new THREE.Sprite(this.mistMat);
        s.scale.set(1.3, 0.55, 1);
        s.renderOrder = 3;
        mist.push(s);
        group.add(s);
      }
      v = { group, rocks, mist, phase: id };
      this.islands.set(id, v);
      this.group.add(group);
    }
    const t = this.time.value;
    v.group.position.set(x, y, z);
    v.group.rotation.y = turn;
    v.group.scale.set(rx * WIDE, Math.min(rx, rz) * WIDE * flat, rz * WIDE);
    v.rocks.forEach((o, k) => {
      const a = k * 1.256 + t * 0.03 + v.phase, far = 1.15 + 0.25 * wobble(k + v.phase);
      o.position.set(Math.cos(a) * far, -0.12 - 0.35 * wobble(k * 2 + v.phase) + Math.sin(t * 0.8 + k * 2) * 0.03, Math.sin(a) * far);
    });
    v.mist.forEach((o, k) => {
      const a = k * 0.9 - t * 0.05, far = 0.25 + 0.4 * wobble(k * 5 + 1);
      o.position.set(Math.cos(a) * far, -0.36 - 0.22 * wobble(k * 9 + 2), Math.sin(a) * far);
    });
  }
  keepIslands(ids: Set<number>): void {
    for (const [id, v] of this.islands) if (!ids.has(id)) {
      this.group.remove(v.group);
      this.islands.delete(id);
    }
  }

  private shape(seed: number): THREE.BufferGeometry {
    const k = seed % 7;
    let g = this.shapes.get(k);
    if (!g) { g = islandGeometry(k * 17 + 1); this.shapes.set(k, g); }
    return g;
  }

  /** Joukon sotalippu: pos = yläreunan keskikohta, eye = katsoja, johon lippu kääntyy. draw piirtää merkin (96 × 96). */
  banner(id: number, key: string, color: string, draw: () => HTMLCanvasElement, pos: THREE.Vector3, size: number, eye: THREE.Vector3): void {
    let b = this.banners.get(id);
    if (!b || b.key !== key) {
      let mat = this.cloths.get(key);
      if (!mat) { mat = this.clothMaterial(bannerCanvas(color, draw())); this.cloths.set(key, mat); }
      if (b) { b.mesh.material = mat; b.key = key; } else {
        b = { mesh: new THREE.Mesh(this.cloth, mat), key };
        b.mesh.renderOrder = 4;
        this.banners.set(id, b);
        this.group.add(b.mesh);
      }
    }
    b.mesh.position.copy(pos);
    b.mesh.scale.setScalar(size);
    b.mesh.rotation.y = Math.atan2(eye.x - pos.x, eye.z - pos.z) + Math.sin(this.time.value * 0.6 + id) * 0.25;
  }
  keepBanners(ids: Set<number>): void {
    for (const [id, b] of this.banners) if (!ids.has(id)) { this.group.remove(b.mesh); this.banners.delete(id); }
  }

  /** Henkisoturi: hahmon oma malli, jonka alaosa haihtuu ja reunat hehkuvat valtakunnan väriä (instanssin väri). */
  spiritMaterial(m: Model): THREE.Material {
    const mat = modelMaterial(m), base = mat.onBeforeCompile;
    mat.transparent = true;
    mat.forceSinglePass = true;
    mat.onBeforeCompile = (sh, r) => {
      base.call(mat, sh, r);
      sh.uniforms.uTime = this.time;
      sh.vertexShader = sh.vertexShader.replace('void main() {', 'varying vec3 vLocal;\nvoid main() {\nvLocal = position;');
      sh.fragmentShader = sh.fragmentShader
        .replace('void main() {', 'varying vec3 vLocal;\nuniform float uTime;\nvoid main() {')
        .replace('#include <opaque_fragment>', `
          float wisp = 0.05 * sin(vLocal.x * 14.0 + uTime * 2.3) + 0.04 * sin(vLocal.z * 19.0 - uTime * 1.7);
          float solid = smoothstep(0.08, 0.55, vLocal.y + wisp);
          float rim = pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 2.0);
          vec3 glow = mix(vColor.rgb, vec3(1.0), 0.3);
          outgoingLight = mix(glow * (0.35 + dot(outgoingLight, vec3(0.4))), outgoingLight, 0.35 + 0.4 * solid) + glow * rim * 0.55;
          diffuseColor.a = 0.94 * solid;
          if (diffuseColor.a < 0.03) discard;
          #include <opaque_fragment>`);
    };
    mat.customProgramCacheKey = () => 'spirit';
    return mat;
  }

  /** Hengen häntä: valosuikale, joka kapenee alas ja aaltoilee. Yläpää origossa, pituus 1. */
  tail(): { geo: THREE.BufferGeometry; mat: THREE.Material } {
    const pts = [[0.02, -1], [0.07, -0.8], [0.15, -0.55], [0.24, -0.28], [0.28, -0.05], [0.2, 0.15], [0.02, 0.25]].map(([x, y]) => new THREE.Vector2(x, y));
    const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = this.time;
      sh.vertexShader = sh.vertexShader
        .replace('void main() {', 'varying float vDown;\nuniform float uTime;\nvoid main() {')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vDown = clamp(-position.y, 0.0, 1.0);
          float ph = instanceMatrix[3].x * 1.7 + instanceMatrix[3].z * 2.3;
          transformed.x += (sin(uTime * 2.2 + position.y * 5.0 + ph) * 0.16 - 0.25 * vDown) * vDown;
          transformed.z += cos(uTime * 1.8 + position.y * 4.0 + ph) * 0.14 * vDown;`);
      sh.fragmentShader = sh.fragmentShader
        .replace('void main() {', 'varying float vDown;\nvoid main() {')
        .replace('#include <opaque_fragment>', `
          outgoingLight = mix(outgoingLight, vec3(1.0), 0.45 * (1.0 - vDown));
          diffuseColor.a = 0.5 * (1.0 - vDown) * (1.0 - vDown);
          #include <opaque_fragment>`);
    };
    mat.customProgramCacheKey = () => 'spiritTail';
    return { geo: new THREE.LatheGeometry(pts, 9), mat };
  }

  dispose(): void {
    this.setOn(false);
    for (const m of this.cloths.values()) { m.map?.dispose(); m.dispose(); }
    for (const g of this.shapes.values()) g.dispose();
    this.cloth.dispose();
    this.rock.dispose();
    this.mistMat.map?.dispose();
    this.mistMat.dispose();
  }

  private clothMaterial(c: HTMLCanvasElement): THREE.MeshBasicMaterial {
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map, transparent: true, alphaTest: 0.1, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = this.time;
      sh.vertexShader = sh.vertexShader
        .replace('void main() {', 'varying float vFold;\nuniform float uTime;\nvoid main() {')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          float low = -position.y / 1.5;
          vFold = sin(position.y * 5.0 + position.x * 3.0 + uTime * 2.6 + modelMatrix[3].x);
          transformed.z += vFold * 0.11 * low;
          transformed.x += sin(uTime * 1.4 + position.y * 2.0 + modelMatrix[3].z) * 0.06 * low;`);
      sh.fragmentShader = sh.fragmentShader
        .replace('void main() {', 'varying float vFold;\nvoid main() {')
        .replace('#include <opaque_fragment>', 'outgoingLight *= 0.92 + 0.12 * vFold;\n#include <opaque_fragment>');
    };
    mat.customProgramCacheKey = () => 'banner';
    return mat;
  }
}

/** Lippukangas valtakunnan värillä: kultareunus, pääskynpyrstö ja joukon merkki. */
function bannerCanvas(color: string, emblem: HTMLCanvasElement): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 192; c.height = 288;
  const ctx = c.getContext('2d')!;
  const cut = (inset: number) => {
    ctx.beginPath();
    ctx.moveTo(18 + inset, 14);
    ctx.lineTo(174 - inset, 14);
    ctx.lineTo(174 - inset, 280 - inset * 2.2);
    ctx.lineTo(96, 226 - inset);
    ctx.lineTo(18 + inset, 280 - inset * 2.2);
    ctx.closePath();
  };
  cut(0); ctx.fillStyle = '#e0b04a'; ctx.fill();
  cut(8); ctx.fillStyle = color; ctx.fill();
  const g = ctx.createLinearGradient(0, 0, 0, 280);
  g.addColorStop(0, 'rgba(255,255,255,.22)');
  g.addColorStop(1, 'rgba(0,0,0,.35)');
  ctx.fillStyle = g; ctx.fill();
  ctx.fillStyle = '#6b4423'; ctx.fillRect(4, 4, 184, 14);
  ctx.fillStyle = '#ffd97a';
  for (const x of [8, 184]) { ctx.beginPath(); ctx.arc(x, 11, 8, 0, Math.PI * 2); ctx.fill(); }
  ctx.drawImage(emblem, 32, 52, 128, 128);
  return c;
}

function mistTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!, g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(240,244,255,.9)');
  g.addColorStop(0.5, 'rgba(230,236,255,.4)');
  g.addColorStop(1, 'rgba(225,232,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
