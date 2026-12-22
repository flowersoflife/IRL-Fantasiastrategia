// 3D-maailman pinta: maaston tekstuuri ja materiaali, taivas ja meri alueen ympärillä.
// Kaikki lasketaan kerran, kun maasto vaihtuu. Kuvaa kohden työtä tekee vain varjostin (kaksi tekstuurihakua pikseliä kohden).
import * as THREE from 'three';
import { hash } from '../campaign/squadLayer';
import { T, type Grid } from '../campaign/terrain';

export const HAZE = '#e6d3b1';

const PALETTE: number[][] = [];
PALETTE[T.OPEN] = [136, 160, 74];
PALETTE[T.ROAD] = [206, 172, 112];
PALETTE[T.PATH] = [178, 146, 92];
PALETTE[T.FIELD] = [198, 172, 88];
PALETTE[T.FOREST] = [58, 88, 44];
PALETTE[T.WETLAND] = [92, 112, 78];
PALETTE[T.DITCH] = PALETTE[T.OPEN];
PALETTE[T.WATER] = [36, 104, 122];
PALETTE[T.HOUSE] = [118, 108, 92];
PALETTE[T.OUT] = [70, 84, 58];
const SAND = [222, 200, 142];

/** Pehmeä kohina 0..1. */
function noise(x: number, y: number): number {
  const i = Math.floor(x), j = Math.floor(y), s = (t: number) => t * t * (3 - 2 * t), u = s(x - i), v = s(y - j);
  const h = (a: number, b: number) => hash((a & 1023) * 1031 + (b & 1023) * 7 + 13);
  return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v;
}

/** Tiet, polut ja purot yhtenäisinä viivoina: jokainen ruutu yhdistetään naapureihinsa. */
function lines(grid: Grid, W: number): Uint8ClampedArray {
  const n = grid.n, px = W / n, canvas = document.createElement('canvas');
  canvas.width = canvas.height = W;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  c.lineCap = 'round';
  // Punainen = tie, vihreä = polku, sininen = puro. Rivit etelästä pohjoiseen kuten ruudukossa.
  for (const [type, color, width] of [[T.DITCH, '#00f', 0.42], [T.PATH, '#0f0', 0.36], [T.ROAD, '#f00', 0.62]] as const) {
    c.strokeStyle = color;
    c.lineWidth = width * px;
    c.beginPath();
    // Ruudun piste siirtyy lähiruutujen painopisteeseen, joten portaikosta tulee kaarre
    const spot = (x: number, y: number): [number, number] => {
      let sx = 0, sy = 0, k = 0;
      for (let b = Math.max(0, y - 2); b <= Math.min(n - 1, y + 2); b++) for (let a = Math.max(0, x - 2); a <= Math.min(n - 1, x + 2); a++) {
        if (grid.cells[b * n + a] === type) { sx += a; sy += b; k++; }
      }
      return [(sx / k + 0.5) * px, (sy / k + 0.5) * px];
    };
    grid.cells.forEach((cell, i) => {
      if (cell !== type) return;
      const x = i % n, y = Math.floor(i / n), at = (a: number, b: number) => a >= 0 && b >= 0 && a < n && b < n && grid.cells[b * n + a] === type;
      const to = (a: number, b: number) => { c.moveTo(...spot(x, y)); c.lineTo(...spot(a, b)); };
      to(x, y);
      if (at(x + 1, y)) to(x + 1, y);
      if (at(x, y + 1)) to(x, y + 1);
      // Kulmittain vain, jos suoraa yhteyttä ei ole
      if (at(x + 1, y + 1) && !at(x + 1, y) && !at(x, y + 1)) to(x + 1, y + 1);
      if (at(x - 1, y + 1) && !at(x - 1, y) && !at(x, y + 1)) to(x - 1, y + 1);
    });
    c.stroke();
  }
  return c.getImageData(0, 0, W, W).data;
}

/** Maaston väri. Alfakanava kertoo veden (0 = vettä), ja varjostin elävöittää sen. */
export function terrainTexture(grid: Grid): THREE.DataTexture {
  const n = grid.n, W = Math.min(1536, n * 10), px = W / n, road = lines(grid, W), out = new Uint8Array(W * W * 4);
  const type = (x: number, y: number) => grid.cells[Math.min(n - 1, Math.max(0, y)) * n + Math.min(n - 1, Math.max(0, x))];
  const mix = [0, 0, 0];
  for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
    const cx = i / px, cy = j / px;
    // Maaston rajat mutkittelevat kohinan mukaan, joten 10 m ruudut eivät erotu.
    const x = cx - 0.5 + (noise(cx * 0.9, cy * 0.9) - 0.5) * 1.1, y = cy - 0.5 + (noise(cx * 0.9 + 40, cy * 0.9 + 9) - 0.5) * 1.1;
    const x0 = Math.floor(x), y0 = Math.floor(y), u = x - x0, v = y - y0;
    let wet = 0;
    mix[0] = mix[1] = mix[2] = 0;
    for (let k = 0; k < 4; k++) {
      const t = type(x0 + (k & 1), y0 + (k >> 1)), a = (k & 1 ? u : 1 - u) * (k >> 1 ? v : 1 - v);
      if (t === T.WATER) { wet += a; continue; }
      const p = PALETTE[t] ?? PALETTE[T.OPEN];
      mix[0] += p[0] * a; mix[1] += p[1] * a; mix[2] += p[2] * a;
    }
    const land = 1 - wet, tone = 0.86 + noise(cx * 0.35 + 3, cy * 0.35) * 0.28, o = (j * W + i) * 4;
    let water = 0;
    if (wet > 0.5) {
      // Matala ranta vaalenee turkoosiksi
      const deep = Math.min(1, (wet - 0.5) * 2.2), p = PALETTE[T.WATER];
      mix[0] = 122 + (p[0] - 122) * deep; mix[1] = 190 + (p[1] - 190) * deep; mix[2] = 176 + (p[2] - 176) * deep;
      water = 1;
    } else {
      const sand = Math.min(1, wet * 3.2);
      for (let q = 0; q < 3; q++) mix[q] = (mix[q] / Math.max(land, 1e-3)) * tone * (1 - sand) + SAND[q] * sand;
      const r = road[o] / 255, g = road[o + 1] / 255, b = road[o + 2] / 255;
      for (let q = 0; q < 3; q++) {
        mix[q] += (PALETTE[T.ROAD][q] - mix[q]) * r;
        mix[q] += (PALETTE[T.PATH][q] - mix[q]) * g * 0.85;
        mix[q] += ([70, 138, 146][q] - mix[q]) * b;
      }
      if (b > 0.6) water = 1;
    }
    out[o] = mix[0]; out[o + 1] = mix[1]; out[o + 2] = mix[2]; out[o + 3] = water ? 0 : 255;
  }
  const tex = new THREE.DataTexture(out, W, W, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** Toistuva yksityiskohtakohina: ruohon ja maan rakeisuus sekä veden väreet. */
function detailTexture(): THREE.DataTexture {
  const S = 128, data = new Uint8Array(S * S * 4);
  const wrap = (x: number, y: number, f: number) => {
    // Saumaton: kohina haetaan toistuvasta hilasta
    const gx = (x / S) * f, gy = (y / S) * f, i = Math.floor(gx), j = Math.floor(gy), s = (t: number) => t * t * (3 - 2 * t), u = s(gx - i), v = s(gy - j);
    const h = (a: number, b: number) => hash((a % f) * 131 + (b % f) * 17 + f * 1009);
    return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v;
  };
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const soft = wrap(x, y, 8) * 0.6 + wrap(x, y, 16) * 0.4, grain = wrap(x, y, 32) * 0.5 + wrap(x, y, 64) * 0.5;
    data.set([soft * 255, grain * 255, wrap(x, y, 12) * 255, 255], (y * S + x) * 4);
  }
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** Maaston materiaali: rakeisuus läheltä ja vedessä liikkuva kimallus. time päivitetään joka kuvassa. */
export function terrainMaterial(map: THREE.Texture, size: number, time: { value: number }): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ map, vertexColors: true }), detail = detailTexture();
  mat.addEventListener('dispose', () => { map.dispose(); detail.dispose(); });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = time;
    sh.uniforms.uDetail = { value: detail };
    sh.uniforms.uSize = { value: size };
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uSize;\nuniform sampler2D uDetail;')
      .replace('#include <map_fragment>', `
        vec4 ground = texture2D(map, vMapUv);
        float wet = 1.0 - ground.a;
        vec2 m = vMapUv * uSize;
        vec3 fine = texture2D(uDetail, mix(m / 34.0, m / 60.0 + vec2(uTime * 0.018, uTime * 0.011), step(0.5, wet))).rgb;
        vec3 wide = texture2D(uDetail, mix(m / 150.0, m / 41.0 - vec2(uTime * 0.013, -uTime * 0.017), step(0.5, wet))).rgb;
        ground.rgb *= mix(0.72 + 0.3 * fine.g + 0.28 * wide.r, 0.86 + 0.24 * wide.r, wet);
        ground.rgb += wet * vec3(0.75, 0.85, 0.75) * smoothstep(0.6, 0.86, fine.b * 0.55 + wide.b * 0.5) * 0.22;
        diffuseColor.rgb *= ground.rgb;`)
      .replace('#include <color_fragment>', 'diffuseColor.rgb *= mix(vColor.rgb, vec3(1.0), wet);');
  };
  return mat;
}

/** Jyrkät rinteet kalliota ja laaksot hieman tummempia: kertoimet maaston kulmapisteille. */
export function slopeColors(normals: ArrayLike<number>): Float32Array {
  const out = new Float32Array(normals.length);
  for (let i = 0; i < out.length; i += 3) {
    const steep = Math.min(1, Math.max(0, (0.97 - normals[i + 1]) / 0.16));
    out[i] = 1 + steep * 0.02; out[i + 1] = 1 - steep * 0.24; out[i + 2] = 1 + steep * 0.12;
  }
  return out;
}

/** Taivas: ilta-auringon väri horisontissa ja pilviä. Piirretään kerran kuvaksi pallon sisäpintaan. */
export function sky(radius: number): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 256;
  const x = c.getContext('2d')!, g = x.createLinearGradient(0, 0, 0, 256);
  for (const [at, color] of [[0, '#2f69a8'], [0.3, '#5c97c6'], [0.455, '#8fbad0'], [0.485, '#ecd9b2'], [0.5, HAZE], [1, HAZE]] as const) g.addColorStop(at, color);
  x.fillStyle = g;
  x.fillRect(0, 0, 1024, 256);
  for (let i = 0; i < 26; i++) {
    const cx = hash(i * 3 + 1) * 1024, cy = 92 + hash(i * 5 + 2) * 28, w = 30 + hash(i * 7 + 3) * 60;
    for (let k = 0; k < 9; k++) {
      const px = cx + (hash(i * 31 + k) - 0.5) * w * 2, r = (0.25 + hash(i * 17 + k) * 0.3) * w * 0.6, py = cy - hash(i * 13 + k) * 7;
      for (const wrap of [-1024, 0, 1024]) {
        x.save();
        x.translate(px + wrap, py);
        x.scale(1, 0.32);
        const p = x.createRadialGradient(0, 0, 0, 0, 0, r);
        p.addColorStop(0, 'rgba(255,246,228,.5)');
        p.addColorStop(1, 'rgba(255,236,205,0)');
        x.fillStyle = p;
        x.fillRect(-r, -r, 2 * r, 2 * r);
        x.restore();
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false, depthWrite: false, toneMapped: false });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 24, 12), mat);
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return mesh;
}

/** Meri alueen ympärillä: reunoilla se sulaa taivaanrannan utuun. */
export function sea(size: number, y: number): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const x = c.getContext('2d')!;
  x.fillStyle = '#2f6f7e';
  x.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 900; i++) {
    x.fillStyle = i % 3 ? 'rgba(190,225,215,.1)' : 'rgba(12,44,58,.14)';
    x.fillRect(hash(i * 3) * 512, hash(i * 5 + 1) * 512, 3 + hash(i) * 12, 1);
  }
  const g = x.createRadialGradient(256, 256, 70, 256, 256, 250);
  g.addColorStop(0, 'rgba(230,211,177,0)');
  g.addColorStop(1, HAZE);
  x.fillStyle = g;
  x.fillRect(0, 0, 512, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(size * 4, 48), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = y;
  return mesh;
}
