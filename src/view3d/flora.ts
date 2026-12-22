// 3D-maailman kasvit: kerroksittaiset kuuset, pyöreälatvaiset lehtipuut, pensaat, kukat ja heinäpaalit.
// Muodot ovat kevyitä (20–60 kolmiota) ja valo on laskettu valmiiksi pisteiden väreihin: latva on vaalea ja helma tumma.
// Siksi metsä näyttää samalta puhelimella ja tietokoneella eikä tarvitse omia varjoja.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash } from '../campaign/squadLayer';

export type Plant = 'conifer' | 'round' | 'bush' | 'flower' | 'hay' | 'stone';

/** Pisteiden väri korkeuden mukaan: alhaalla low, ylhäällä high. */
function shade(geo: THREE.BufferGeometry, low: string, high: string): THREE.BufferGeometry {
  const g = geo.index ? geo : geo.clone(), p = g.attributes.position, a = new THREE.Color(low), b = new THREE.Color(high), c = new THREE.Color();
  let y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < p.count; i++) { y0 = Math.min(y0, p.getY(i)); y1 = Math.max(y1, p.getY(i)); }
  const out = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) c.lerpColors(a, b, (p.getY(i) - y0) / Math.max(1e-6, y1 - y0)).toArray(out, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(out, 3));
  g.deleteAttribute('uv');
  return g;
}

/** Oksakerros: kartio, jonka helma on tähtimäinen kuin kuusen oksat. */
function tier(y: number, r: number, h: number, turn: number, low: string, high: string): THREE.BufferGeometry {
  const n = 10, pos: number[] = [], nor: number[] = [], idx: number[] = [];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2 + turn, out = k % 2 ? 0.68 : 1;
    pos.push(Math.cos(a) * r * out, y + (k % 2 ? 0.05 : 0), Math.sin(a) * r * out);
    nor.push(Math.cos(a) * 0.8, 0.6, Math.sin(a) * 0.8);
    idx.push(k, n, (k + 1) % n);
  }
  pos.push(0, y + h, 0);
  nor.push(0, 1, 0);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return shade(g, low, high);
}

const blob = (r: number, x: number, y: number, z: number, w: number, h: number, low: string, high: string) =>
  shade(new THREE.SphereGeometry(r, w, h).scale(1, 0.86, 1).translate(x, y, z), low, high);

/** Kasvin muoto, 1 korkea (kukat, pensaat ja paalit: 1 = tyypillinen leveys). */
export function plantGeometry(kind: Plant): THREE.BufferGeometry {
  switch (kind) {
    case 'conifer':
      return mergeGeometries([
        shade(new THREE.CylinderGeometry(0.035, 0.05, 0.2, 4, 1, true).translate(0, 0.1, 0), '#3a2417', '#6b472c'),
        tier(0.13, 0.36, 0.42, 0, '#56707a', '#c4d6b8'),
        tier(0.36, 0.28, 0.36, 0.5, '#6d8480', '#dcebc4'),
        tier(0.57, 0.2, 0.43, 0.2, '#8a9c88', '#ffffe0'),
      ])!;
    case 'round':
      return mergeGeometries([
        shade(new THREE.CylinderGeometry(0.035, 0.055, 0.4, 4, 1, true).translate(0, 0.2, 0), '#4a3322', '#b39a7c'),
        blob(0.31, 0, 0.62, 0, 8, 5, '#5b7078', '#ffffe6'),
        blob(0.2, 0.2, 0.46, 0.1, 6, 4, '#5b7078', '#dfe8c4'),
        blob(0.18, -0.19, 0.5, -0.08, 6, 4, '#5b7078', '#dfe8c4'),
      ])!;
    case 'bush':
      return mergeGeometries([
        blob(0.42, 0, 0.26, 0, 7, 4, '#64787a', '#ffffe0'),
        blob(0.28, 0.36, 0.16, 0.12, 6, 3, '#64787a', '#e6efc8'),
      ])!;
    case 'flower': {
      const heads: THREE.BufferGeometry[] = [];
      for (let k = 0; k < 7; k++) {
        const a = k * 2.4, r = 0.12 + k * 0.075;
        heads.push(shade(new THREE.OctahedronGeometry(0.1 + hash(k + 3) * 0.05).translate(Math.cos(a) * r, 0.18 + hash(k) * 0.12, Math.sin(a) * r), '#a8a8a8', '#ffffff'));
      }
      return mergeGeometries(heads)!;
    }
    case 'hay':
      return shade(new THREE.CylinderGeometry(0.42, 0.42, 0.75, 10).rotateZ(Math.PI / 2).translate(0, 0.4, 0), '#8a7a66', '#ffffff');
    case 'stone':
      return shade(new THREE.IcosahedronGeometry(0.5, 0).scale(1.2, 0.7, 1).translate(0, 0.2, 0), '#6a645e', '#ffffff');
  }
}

/** Kasvien yhteinen materiaali. Latvat huojuvat tuulessa pistevarjostimessa (ei työtä prosessorille). */
export function plantMaterial(time: { value: number }): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = time;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          float gust = instanceMatrix[3].x * 0.05 + instanceMatrix[3].z * 0.035;
          transformed.x += (sin(uTime * 1.3 + gust) + 0.4 * sin(uTime * 3.1 + gust * 5.0)) * 0.018 * position.y * position.y;
        #endif`);
    // Alapinta saa saman valon kuin yläpinta, joten latvojen alle ei jää mustia läiskiä.
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;');
  };
  return mat;
}
