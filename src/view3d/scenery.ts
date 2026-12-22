// 3D-maailman pinta: maaston tekstuuri ja materiaali, taivas ja meri alueen ympärillä.
// Kaikki lasketaan kerran, kun maasto vaihtuu. Kuvaa kohden työtä tekee vain varjostin (kaksi tekstuurihakua pikseliä kohden).
import * as THREE from 'three';
import { hash } from '../campaign/squadLayer';
import { T, type Grid } from '../campaign/terrain';
import type { Dem } from '../map/dem';

export const HAZE = '#e6d3b1';

const PALETTE: number[][] = [];
PALETTE[T.OPEN] = [122, 168, 66];
PALETTE[T.ROAD] = [222, 190, 132];
PALETTE[T.PATH] = [196, 160, 100];
PALETTE[T.FIELD] = [198, 172, 88];
PALETTE[T.FOREST] = [62, 104, 46];
PALETTE[T.WETLAND] = [92, 112, 78];
PALETTE[T.DITCH] = PALETTE[T.OPEN];
PALETTE[T.WATER] = [30, 118, 142];
PALETTE[T.HOUSE] = [118, 108, 92];
PALETTE[T.OUT] = [70, 84, 58];
const SAND = [236, 214, 156];
/** Tien ja polun reuna. */
const EDGE = [112, 92, 52];
/** Peltolohkojen värit: vilja, heinä, kynnös, laidun ja rypsi. */
const CROPS = [[226, 184, 78], [160, 178, 70], [158, 116, 72], [128, 168, 70], [236, 206, 74], [206, 166, 84]];
/** Peltolohkon keskimääräinen leveys (m, ruutuina). */
const PLOT = 7;

/** Pellon tilkkutäkki: lohkon väri, kyntövaot lohkon suuntaan ja vihreä piennar lohkojen välissä. */
function field(x: number, y: number, out: number[]): void {
  const gx = Math.floor(x / PLOT), gy = Math.floor(y / PLOT);
  let d1 = Infinity, d2 = Infinity, id = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const a = gx + i, b = gy + j, h = (a & 255) * 257 + (b & 255) * 3 + 77;
    const d = Math.hypot((a + 0.15 + hash(h) * 0.7) * PLOT - x, (b + 0.15 + hash(h + 1) * 0.7) * PLOT - y);
    if (d < d1) { d2 = d1; d1 = d; id = h; } else if (d < d2) d2 = d;
  }
  const c = CROPS[Math.floor(hash(id * 5 + 2) * CROPS.length)], a = hash(id * 7 + 4) * Math.PI;
  const row = 0.88 + 0.2 * (0.5 + 0.5 * Math.sin((x * Math.cos(a) + y * Math.sin(a)) * Math.PI * 2 * 1.7));
  const bank = Math.min(1, Math.max(0, (0.62 - (d2 - d1)) * 3.5));
  for (let q = 0; q < 3; q++) out[q] = c[q] * row * (1 - bank) + [84, 122, 48][q] * bank;
}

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
  c.lineCap = c.lineJoin = 'round';
  // Punainen = tie, vihreä = polku, sininen = puro; puolikas väri = reuna. Rivit etelästä pohjoiseen kuten ruudukossa.
  for (const [type, color, width] of [
    [T.DITCH, '#000080', 0.74], [T.DITCH, '#0000ff', 0.44], [T.PATH, '#008000', 0.6], [T.PATH, '#00ff00', 0.36], [T.ROAD, '#800000', 0.96], [T.ROAD, '#ff0000', 0.66],
  ] as const) {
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
  const mix = [0, 0, 0], crop = [0, 0, 0];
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
      let p = PALETTE[t] ?? PALETTE[T.OPEN];
      if (t === T.FIELD) { field(cx, cy, crop); p = crop; }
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
      const edge = (v: number) => Math.min(1, v * 2), core = (v: number) => Math.max(0, v * 2 - 1);
      for (let q = 0; q < 3; q++) {
        mix[q] += (SAND[q] * 0.8 - mix[q]) * edge(b) * 0.7;
        mix[q] += ([64, 160, 176][q] - mix[q]) * core(b);
        mix[q] += (EDGE[q] - mix[q]) * edge(g) * 0.45;
        mix[q] += (PALETTE[T.PATH][q] - mix[q]) * core(g) * 0.9;
        mix[q] += (EDGE[q] - mix[q]) * edge(r) * 0.6;
        mix[q] += (PALETTE[T.ROAD][q] - mix[q]) * core(r);
      }
      if (b > 0.75) water = 1;
    }
    // Uint8Array pyörähtää yli 255:stä ympäri, jolloin kirkkaaseen viljaan tulisi vihreitä läiskiä
    for (let q = 0; q < 3; q++) out[o + q] = Math.min(255, mix[q]); out[o + 3] = water ? 0 : 255;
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
        // Läheltä näkyvä ruohon karkeus: häviää itsestään kauempana, kun mipmap tasoittaa sen
        float blades = texture2D(uDetail, m / 9.0).g;
        ground.rgb *= mix(0.42 + 0.34 * fine.g + 0.4 * wide.r + 0.42 * blades, 0.86 + 0.24 * wide.r, wet);
        ground.rgb += wet * vec3(0.75, 0.85, 0.75) * smoothstep(0.6, 0.86, fine.b * 0.55 + wide.b * 0.5) * 0.22;
        diffuseColor.rgb *= ground.rgb;`)
      .replace('#include <color_fragment>', 'diffuseColor.rgb *= mix(vColor.rgb, vec3(1.0), wet);');
  };
  return mat;
}

/** Maanpinnan pienet muodot (ojat, kivet, penkereet) valaistusta varten: tarkkuus ei lisää kolmioita. */
export function normalTexture(dem: Dem, size: number, scale: number): THREE.DataTexture {
  const W = Math.min(1024, Math.round(size / 1.5)), out = new Uint8Array(W * W * 4), d = Math.max(2, size / W);
  for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
    const x = ((i + 0.5) / W - 0.5) * size, y = ((j + 0.5) / W - 0.5) * size, k = scale / (2 * d);
    const gx = (dem.at({ x: x + d, y }) - dem.at({ x: x - d, y })) * k, gy = (dem.at({ x, y: y + d }) - dem.at({ x, y: y - d })) * k, len = Math.hypot(gx, 1, gy);
    out.set([(-gx / len) * 127.5 + 127.5, 127.5 / len + 127.5, (gy / len) * 127.5 + 127.5, 255], (j * W + i) * 4);
  }
  const t = new THREE.DataTexture(out, W, W, THREE.RGBAFormat);
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** Ilmakuva maaston pintana. Kuvassa on jo omat varjonsa ja sävynsä, joten rinteitä ei värjätä; pelin vesiruudut väreilevät. */
export function photoMaterial(photo: HTMLCanvasElement, grid: Grid, size: number, time: { value: number }, anisotropy: number): THREE.MeshLambertMaterial {
  const map = new THREE.CanvasTexture(photo), detail = detailTexture();
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = anisotropy;
  // Kuva on jo näytönohjaimella: selaimen oma kopio (kymmeniä megatavuja) pois.
  map.onUpdate = () => { photo.width = photo.height = 1; map.onUpdate = null; };
  const wet = new THREE.DataTexture(Uint8Array.from(grid.cells, (c) => (c === T.WATER ? 255 : 0)), grid.n, grid.n, THREE.RedFormat);
  wet.unpackAlignment = 1;
  wet.minFilter = wet.magFilter = THREE.LinearFilter;
  wet.needsUpdate = true;
  const mat = new THREE.MeshLambertMaterial({ map }), [r, g, b] = PALETTE[T.WATER];
  mat.addEventListener('dispose', () => { map.dispose(); detail.dispose(); wet.dispose(); });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uSea: { value: new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace) }, uTime: time, uDetail: { value: detail }, uWet: { value: wet }, uSize: { value: size } });
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uSize;\nuniform sampler2D uDetail;\nuniform sampler2D uWet;\nuniform vec3 uSea;')
      .replace('#include <map_fragment>', `
        vec3 ground = texture2D(map, vMapUv).rgb;
        float wet = smoothstep(0.45, 0.95, texture2D(uWet, vMapUv).r);
        vec2 m = vMapUv * uSize;
        float wave = texture2D(uDetail, m / 60.0 + vec2(uTime * 0.018, uTime * 0.011)).b * 0.55 + texture2D(uDetail, m / 41.0 - vec2(uTime * 0.013, -uTime * 0.017)).b * 0.5;
        // Läheltä hieman rakeisuutta, jotta kuva ei näytä sumealta kameran edessä
        ground *= mix(0.9 + 0.2 * texture2D(uDetail, m / 9.0).g, 1.0, wet);
        // Vesi sulautuu ympäröivän meren väriin, pohja kuultaa läpi
        ground = mix(ground, uSea, wet * 0.6);
        ground += wet * vec3(0.75, 0.85, 0.75) * smoothstep(0.6, 0.86, wave) * 0.16;
        diffuseColor.rgb *= ground;`);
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
  for (const [at, color] of [[0, '#2a62ab'], [0.32, '#3f86cc'], [0.42, '#74b2e0'], [0.462, '#b5d8e4'], [0.488, '#f8dcae'], [0.5, HAZE], [1, HAZE]] as const) g.addColorStop(at, color);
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
        p.addColorStop(0, 'rgba(255,248,236,.85)');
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

/** Meri alueen ympärillä: sama väri ja väreily kuin alueen omissa vesissä, joten rajaa ei näy. */
export function sea(size: number, y: number, time: { value: number }): THREE.Mesh {
  const [r, g, b] = PALETTE[T.WATER], tex = new THREE.DataTexture(new Uint8Array([r, g, b, 0]), 1, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  const R = size * 0.5 + 5200, geo = new THREE.CircleGeometry(R, 48);
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 3).fill(1), 3));
  const mesh = new THREE.Mesh(geo, terrainMaterial(tex, R * 2, time));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = y;
  return mesh;
}

/** Lumihuippuiset vuoret meren takana: kaksi harjannetta, joista kauempi sulaa utuun. Yksi piirtokutsu, ei valolaskentaa. */
export function mountains(size: number): THREE.Mesh {
  const pos: number[] = [], col: number[] = [], idx: number[] = [], c = new THREE.Color();
  const N = 420, base = size * 0.72;
  for (const [layer, radius, tall, haze] of [[0, base + 2300, 860, 0.5], [1, base + 1250, 420, 0.2]]) {
    const start = pos.length / 3;
    // Kaukaisuus vuorottelee: lahtia, joista näkyy avomeri, ja korkeita ryppäitä
    const ridge = (k: number) => {
      const i = ((k % N) + N) % N, big = noise((i / N) * 9 + layer * 50, 3) * Math.min(1, (N - i) / 30, i / 30);
      return Math.max(0, big * 1.5 - 0.3) * (0.42 + 0.85 * noise((i / N) * 60 + layer * 9, 8) + 0.08 * hash(i * 7 + layer * 991)) * tall;
    };
    const rows = [[1, -160], [0.62, 0], [0.3, 90], [0, 190]];
    for (let k = 0; k <= N; k++) {
      const a = (k / N) * Math.PI * 2 + layer * 0.7, h = ridge(k), lit = Math.min(1, Math.max(0, 0.5 + (ridge(k + 3) - ridge(k - 3)) / (tall * 0.4)));
      rows.forEach(([down, out], q) => {
        const y = h * (1 - down) * (q === 1 || q === 2 ? 0.88 + noise(k * 0.5, q * 9) * 0.24 : 1) - 12, r = radius + out;
        pos.push(Math.cos(a) * r, y, Math.sin(a) * r);
        const snow = y > tall * (0.42 + noise(k * 0.4, 5) * 0.14);
        c.set(snow ? '#f4f3f6' : q === 0 ? '#4f7a4c' : q === 1 ? '#5f7860' : '#77788c');
        c.multiplyScalar(0.45 + 0.65 * lit).lerp(new THREE.Color('#c3cfdc'), haze);
        col.push(c.r, c.g, c.b);
        const v = start + k * rows.length + q;
        if (k < N && q < rows.length - 1) idx.push(v, v + rows.length, v + 1, v + 1, v + rows.length, v + rows.length + 1);
      });
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false, toneMapped: false }));
}
