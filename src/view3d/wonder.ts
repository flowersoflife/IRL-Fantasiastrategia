// Ihmettelytila kameranäkymään: jokaisen oikean talon tilalla on linna tai taikatuli. Vain katseltavaa, peli ei tiedä siitä.
// Rakennukset nousevat maasta aaltona pelaajasta poispäin. Muodot tehdään sitä mukaa kun niitä tarvitaan (lähimmät ensin,
// muutama millisekunti kuvaa kohden), ja kaukana olevat ovat kevyempiä. Kivi, tiilet, ikkunat ja liekit lasketaan varjostimessa,
// joten kuvatiedostoja ei ladata ja jokainen rakennus on yksi piirtokutsu (liekit ja hehku omansa).
import * as THREE from 'three';
import type { Vec2 } from '../core/geo';
import { contactShade, mean, toWall, type House } from './houses';
import { wonderCastle, wonderFire, type Glow, type Wonder as Shape } from './wonderShapes';

export type WonderMode = 'off' | 'castle' | 'fire';
export const WONDERS: { mode: WonderMode; label: string; toast: string }[] = [
  { mode: 'off', label: '✨ Taika', toast: '✨ Taika pois: talot näkyvät omina itsenään' },
  { mode: 'castle', label: '🏰 Linnat', toast: '🏰 Jokainen talo on nyt linna. Käänny ympäri ja katso!' },
  { mode: 'fire', label: '🔥 Taikatuli', toast: '🔥 Jokainen talo palaa taikatulta' },
];

/** Piirretään tätä lähempänä olevat (m), ja tätä lähempänä tarkkoina. */
const FAR = 450, NEAR = 100;
/** Aallon nopeus (m/s) ja yhden rakennuksen nousu (s). */
const WAVE = 55, RISE = 2.4;
/** Rakentamiseen käytettävä aika kuvaa kohden (ms). */
const BUDGET = 5;
/** Pelaaja on sisällä tai aivan seinän vieressä (m): muuten linna täyttäisi koko kuvan. */
const WALL = 3;

const COMMON = /* glsl */ `
  uniform float uTime, uRise;
  uniform sampler2D uNoise;
`;

const SOLID_VERT = /* glsl */ `
  attribute vec4 aTint;
  varying vec3 vL, vN, vV, vC;
  varying vec2 vUv;
  varying float vM;
  ${COMMON}
  void main() {
    vec3 p = position;
    vM = aTint.a; vUv = uv; vL = p;
    vC = pow(aTint.rgb / 255.0, vec3(2.2));
    vN = normal;
    if (abs(vM - 4.0) < 0.5) p += normal * (sin(uTime * 2.6 + p.y * 1.3 + uv.x * 3.0 + p.x) * 0.16 * max(uv.x * step(0.5, abs(uv.x - 0.5)), 1.0 - uv.y));
    if (abs(vM - 5.0) < 0.5) p.y += sin(uTime * 1.1 + p.x * 0.05) * 0.35;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vV = mv.xyz;
    gl_Position = projectionMatrix * mv;
  }`;

const SOLID_FRAG = /* glsl */ `
  varying vec3 vL, vN, vV, vC;
  varying vec2 vUv;
  varying float vM;
  uniform float uDay, uTop;
  uniform vec3 uSun, uMagic, uEye;
  ${COMMON}
  float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  void main() {
    float d = length(vV), t = uTime;
    // Nousu: rakennus paljastuu alhaalta ylös hohtavan reunan takaa
    float edge = uRise * (uTop + 5.0) - 2.0 - vL.y + (texture2D(uNoise, vL.xz * 0.05 + vL.y * 0.03).r - 0.5) * 5.0;
    if (uRise < 1.0 && edge < 0.0) discard;
    vec3 N = normalize(gl_FrontFacing ? vN : -vN), V = normalize(uEye - vL), base = vC, glow = vec3(0.0);
    float shine = 0.0, crisp = 1.0 - smoothstep(60.0, 170.0, d), night = 1.0 - uDay;
    vec3 grime = texture2D(uNoise, vec2(vL.x + vL.z, vL.y) * 0.03).rgb;
    int m = int(vM + 0.5);
    if (m == 0) {
      // Muuraus: 0,5 m kivirivit, saumat ja kivien omat sävyt
      vec2 q = vUv / vec2(1.05, 0.5);
      q.x += 0.5 * mod(floor(q.y), 2.0);
      vec2 id = floor(q), f = fract(q), w = fwidth(q) * 0.8 + vec2(0.03, 0.06);
      float seam = min(smoothstep(0.0, w.x, min(f.x, 1.0 - f.x)), smoothstep(0.0, w.y, min(f.y, 1.0 - f.y))), r = h21(id);
      seam = mix(1.0, seam, crisp);
      base *= mix(1.0, 0.84 + 0.3 * r, crisp) * (0.72 + 0.5 * grime.r) * mix(0.55, 1.0, seam);
      N = normalize(N + (vec3(r, h21(id + 7.0), h21(id + 13.0)) - 0.5) * 0.22 * crisp);
      // Valumajäljet ja sammal juuressa
      base = mix(base, vec3(0.10, 0.16, 0.05), smoothstep(3.5, 0.0, vL.y) * smoothstep(0.42, 0.65, grime.g) * 0.75);
      base *= 0.6 + 0.4 * smoothstep(-0.5, 2.5, vL.y);
    } else if (m == 1) {
      // Liuskekatto: limittäiset suomut
      vec2 q = vUv / vec2(0.62, 0.5);
      q.x += 0.5 * mod(floor(q.y), 2.0);
      vec2 id = floor(q), f = fract(q);
      float r = h21(id), arc = f.y - 0.42 * pow(abs(f.x - 0.5) * 2.0, 2.0);
      base *= mix(1.0, (0.7 + 0.55 * r) * mix(0.5, 1.12, smoothstep(-0.05, 0.35, arc)), crisp) * (0.7 + 0.6 * grime.b);
      N = normalize(N + (vec3(r, h21(id + 3.0), h21(id + 9.0)) - 0.5) * 0.25 * crisp);
      shine = 0.35;
    } else if (m == 2) {
      // Suippokaari-ikkuna: kaaren ulkopuoli jää seinäksi
      vec2 q = vec2(abs(vUv.x - 0.5) * 2.0, vUv.y);
      float arch = q.y < 0.6 ? q.x : length(vec2(q.x + 0.55, (q.y - 0.6) * 3.05)) - 0.55;
      if (arch > 1.0) discard;
      float bars = max(smoothstep(0.10, 0.05, q.x), smoothstep(0.035, 0.015, abs(fract(q.y * 3.0) - 0.5) * 0.33));
      float frame = smoothstep(0.74, 0.84, arch), flick = 0.82 + 0.18 * sin(t * 3.0 + h21(floor(vL.xz)) * 40.0 + sin(t * 7.3 + vL.x));
      vec3 warm = base * mix(1.0, 0.55, vUv.y) * flick;
      glow = warm * (1.0 - frame) * (1.0 - 0.75 * bars) * mix(0.55, 2.6, night);
      base = mix(vec3(0.03, 0.035, 0.06), vec3(0.20, 0.17, 0.15), frame);
      shine = 0.8 * (1.0 - frame);
    } else if (m == 3) { shine = 1.6; base *= 0.8; }
    else if (m == 4) {
      float hem = step(0.86, max(abs(vUv.x - 0.5) * 2.0, 1.0 - vUv.y)), star = length((vUv - vec2(0.5, 0.62)) * vec2(1.0, 3.0));
      base = mix(base, vec3(0.9, 0.62, 0.16), max(hem, step(abs(star - 0.28), 0.07)));
      base *= 0.8 + 0.2 * sin(uTime * 2.6 + vL.y * 1.3 + vUv.x * 3.0);
    } else if (m == 5) {
      float rim = pow(1.0 - abs(dot(N, V)), 2.0), pulse = 0.85 + 0.15 * sin(t * 2.2 + vL.x);
      glow = (base * 1.1 + vec3(0.5) * rim + base * rim * 1.5) * pulse;
      base *= 0.3; shine = 1.5;
    } else {
      // Sula kallio: tumma kuori ja hehkuvat, valuvat halkeamat
      vec3 a = abs(N); vec2 q = a.y > 0.6 ? vL.xz : a.x > a.z ? vL.zy : vL.xy;
      float n1 = texture2D(uNoise, q * 0.09 + vec2(0.0, -t * 0.006)).r, n2 = texture2D(uNoise, q * 0.27 + n1 * 0.2).g;
      float crack = pow(1.0 - abs(2.0 * mix(n1, n2, 0.4) - 1.0), 22.0);
      base *= 0.6 + 0.9 * n2;
      glow = uMagic * crack * 2.2 * (0.8 + 0.2 * sin(t * 1.7 + vL.y * 0.4)) + uMagic * uMagic * 0.05;
    }
    // Valo: oikean auringon suunta päivällä, kuu yöllä, ja taian kajo juuressa
    vec3 sunCol = mix(vec3(0.36, 0.48, 0.85) * 0.5, vec3(3.0, 2.6, 2.05), uDay), sky = mix(vec3(0.045, 0.07, 0.16), vec3(0.62, 0.74, 0.95), uDay), soil = mix(vec3(0.03, 0.03, 0.05), vec3(0.34, 0.30, 0.24), uDay);
    float lit = max(dot(N, uSun), 0.0);
    vec3 light = sunCol * lit * 0.8 + mix(soil, sky, N.y * 0.5 + 0.5);
    light += (vec3(1.0, 0.55, 0.22) * 0.55 + uMagic * 0.35) * exp(-max(vL.y, 0.0) * 0.16) * night;
    light += uMagic * 0.5 * night * smoothstep(uTop * 0.45, uTop, vL.y);
    vec3 col = base * light;
    vec3 H = normalize(uSun + V);
    col += shine * sunCol * pow(max(dot(N, H), 0.0), 40.0) * 0.45 * (m == 3 ? base * 3.0 : vec3(1.0));
    col += (0.10 + shine * 0.2) * pow(1.0 - max(dot(N, V), 0.0), 3.0) * (sky + uMagic * night * 0.5);
    col += glow;
    // Kaukana ilma haalentaa, joten linna istuu maisemaan
    col = mix(col, mix(vec3(0.02, 0.03, 0.07), vec3(0.62, 0.72, 0.84), uDay), smoothstep(70.0, 460.0, d) * mix(0.3, 0.5, uDay) * (m == 2 || m == 5 ? 0.4 : 1.0));
    if (uRise < 1.0) col += uMagic * 4.0 * smoothstep(2.2, 0.0, edge);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

const FLAME_VERT = /* glsl */ `
  attribute vec4 aFlame;
  varying vec4 vF;
  varying float vD;
  ${COMMON}
  void main() {
    vec3 p = position;
    float v = aFlame.y, sway = v * v * aFlame.w * 0.07;
    p.x += sin(uTime * 1.7 + p.y * 0.22 + aFlame.z * 2.1) * sway;
    p.z += cos(uTime * 1.3 + p.y * 0.19 + aFlame.z * 1.3) * sway;
    vF = aFlame;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vD = -mv.z;
    gl_Position = projectionMatrix * mv;
  }`;

const FLAME_FRAG = /* glsl */ `
  varying vec4 vF;
  varying float vD;
  uniform vec3 uC0, uC1, uC2;
  uniform float uDay, uSeed;
  ${COMMON}
  void main() {
    float v = vF.y / max(uRise, 0.02);
    if (v > 1.0) discard;
    vec2 p = vec2(vF.x * 0.075 + vF.z * 0.37 + uSeed, v * vF.w * 0.030);
    float warp = texture2D(uNoise, p * 1.3 + vec2(0.0, -uTime * 0.16)).b - 0.5;
    float a = texture2D(uNoise, p + vec2(warp * 0.10, -uTime * 0.24)).r, b = texture2D(uNoise, p * vec2(2.7, 2.1) + vec2(warp * 0.2, -uTime * 0.46)).g;
    float f = a * 0.68 + b * 0.42 + 0.27 - v * 0.80;
    float body = smoothstep(0.16, 0.50, f), hot = smoothstep(0.56, 0.95, f);
    vec3 col = mix(uC0, uC1, smoothstep(0.22, 0.62, f));
    col = mix(col, uC2, hot * 0.85);
    // Esikerrottu läpikuultavuus: yöllä liekki hohtaa, päivällä se myös peittää
    float near = smoothstep(1.0, 5.0, vD), k = body * near;
    gl_FragColor = vec4(col * k * mix(0.42, 0.60, uDay), k * mix(0.34, 0.56, uDay) * (0.55 + 0.45 * hot));
  }`;

const SPARK_VERT = /* glsl */ `
  attribute vec4 aSeed;   // vaihe, nopeus, koko, laji: 0 kipinä, 1 hehku, 2 valopilari
  varying vec2 vQ;
  varying float vA, vK;
  uniform float uDay, uTop;
  ${COMMON}
  void main() {
    vec3 p = position; vec2 q = uv * 2.0 - 1.0;
    vQ = q; vK = aSeed.w; vA = smoothstep(0.35, 1.0, uRise);
    vec4 mv;
    if (aSeed.w < 0.5) {
      float t = fract(aSeed.x + uTime * aSeed.y), w = aSeed.x * 40.0 + uTime * (0.5 + aSeed.y * 3.0);
      p.y += t * uTop; p.xz *= 1.0 + 0.12 * sin(w); p.x += sin(w) * 1.2; p.z += cos(w * 0.9) * 1.2;
      vA *= sin(t * 3.14159) * (0.6 + 0.4 * sin(w * 5.0));
      mv = modelViewMatrix * vec4(p, 1.0);
      // Kaukana kipinä ei kutistu alle näkyvän koon
      mv.xy += q * max(aSeed.z, -mv.z * 0.0035);
    } else if (aSeed.w < 1.5) {
      mv = modelViewMatrix * vec4(p, 1.0);
      mv.xy += q * aSeed.z * (0.94 + 0.06 * sin(uTime * 2.2 + aSeed.x * 9.0));
      vA *= mix(0.55, 0.28, uDay);
    } else {
      mv = modelViewMatrix * vec4(p + vec3(0.0, uv.y * 170.0, 0.0), 1.0);
      mv.x += q.x * aSeed.z;
      vQ.y = uv.y; vA *= mix(0.5, 0.35, uDay) * (0.85 + 0.15 * sin(uTime * 1.6));
    }
    gl_Position = projectionMatrix * mv;
  }`;

const SPARK_FRAG = /* glsl */ `
  varying vec2 vQ;
  varying float vA, vK;
  uniform vec3 uMagic;
  void main() {
    float d = length(vQ), g;
    if (vK < 0.5) g = max(0.0, 1.0 - d) * max(0.0, 1.0 - d) + smoothstep(0.3, 0.1, d);
    else if (vK < 1.5) g = pow(max(0.0, 1.0 - d), 2.4);
    else g = pow(1.0 - abs(vQ.x), 2.0) * pow(1.0 - vQ.y, 1.5) + 0.8 * smoothstep(0.16, 0.0, abs(vQ.x)) * (1.0 - vQ.y);
    vec3 c = mix(uMagic, vec3(1.0), vK < 0.5 ? smoothstep(0.35, 0.0, d) * 0.8 : 0.1);
    gl_FragColor = vec4(c * g * vA, 0.0);
  }`;

/** Saumaton kohina kolmena kanavana: kivien likaisuus, halkeamat ja liekit. */
function noiseTexture(): THREE.DataTexture {
  const n = 128, data = new Uint8Array(n * n * 4), rnd = (x: number, y: number, s: number) => { const h = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return h - Math.floor(h); };
  for (let c = 0; c < 3; c++) {
    const v = new Float32Array(n * n);
    let lo = 1, hi = 0;
    for (let i = 0; i < n * n; i++) {
      const x = i % n, y = (i / n) | 0;
      let s = 0;
      for (const [cells, amp] of [[4, 0.5], [8, 0.27], [16, 0.15], [32, 0.08]]) {
        const u = (x / n) * cells, w = (y / n) * cells, x0 = u | 0, y0 = w | 0, a = u - x0, b = w - y0, fa = a * a * (3 - 2 * a), fb = b * b * (3 - 2 * b), at = (p: number, q: number) => rnd(p % cells, q % cells, cells + c * 100);
        s += amp * ((at(x0, y0) * (1 - fa) + at(x0 + 1, y0) * fa) * (1 - fb) + (at(x0, y0 + 1) * (1 - fa) + at(x0 + 1, y0 + 1) * fa) * fb);
      }
      v[i] = s; lo = Math.min(lo, s); hi = Math.max(hi, s);
    }
    for (let i = 0; i < n * n; i++) data[i * 4 + c] = ((v[i] - lo) / (hi - lo)) * 255;
  }
  const t = new THREE.DataTexture(data, n, n);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Kipinät, hehkut ja valopilari kameraan kääntyvinä neliöinä. */
function sparks(shape: Shape, count: number, seed: number): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], info: number[] = [], idx: number[] = [];
  const quad = (x: number, y: number, z: number, s: number[]) => {
    const k = pos.length / 3;
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { pos.push(x, z, -y); uv.push(u, v); info.push(...s); }
    idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  };
  const r = (i: number) => { const h = Math.sin((i + 1) * 78.233 + seed * 12.9898) * 43758.5453; return h - Math.floor(h); };
  for (let i = 0; i < count; i++) {
    const a = r(i) * 6.2832, d = shape.radius * (0.45 + r(i + 500) * 0.85);
    quad(Math.cos(a) * d, Math.sin(a) * d, 0, [r(i + 900), 0.05 + r(i + 1300) * 0.09, 0.09 + r(i + 1700) * 0.14, 0]);
  }
  const lamp = (g: Glow) => { quad(g.x, g.y, g.z, [r(3), 0, g.size, 1]); if (g.beam) quad(g.x, g.y, g.z, [0, 0, g.size * 0.12, 2]); };
  shape.glows.forEach(lamp);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(info, 4));
  geo.setIndex(idx);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, shape.top / 2, 0), shape.top + shape.radius + 100);
  return geo;
}

interface Lot { house: House; x: number; y: number; floor: number; low: number; seed: number; group: THREE.Group | null; fine: boolean; born: number; rise: number; hid: boolean }

export class Wonder {
  readonly group = new THREE.Group();
  mode: WonderMode = 'off';
  private lots: Lot[] = [];
  private queue: Lot[] = [];
  private sorted = -Infinity;
  private started = 0;
  private origin: Vec2 = { x: 0, y: 0 };
  private readonly noise = noiseTexture();
  private readonly shared = { uTime: { value: 0 }, uNoise: { value: this.noise }, uDay: { value: 1 }, uSun: { value: new THREE.Vector3(0.4, 0.7, 0.5).normalize() } };
  private readonly solid = this.material(SOLID_VERT, SOLID_FRAG, { uTop: { value: 1 }, uMagic: { value: new THREE.Color() }, uEye: { value: new THREE.Vector3() } });
  private readonly flame = this.material(FLAME_VERT, FLAME_FRAG, { uSeed: { value: 0 }, uC0: { value: new THREE.Color() }, uC1: { value: new THREE.Color() }, uC2: { value: new THREE.Color() } }, true);
  private readonly spark = this.material(SPARK_VERT, SPARK_FRAG, { uTop: { value: 1 }, uMagic: { value: new THREE.Color() } }, true);

  constructor(private readonly ground: (x: number, y: number) => number) {
    // Kankaat ja katot näkyvät myös alta
    this.solid.side = THREE.DoubleSide;
    this.group.visible = false;
  }

  private material(vertexShader: string, fragmentShader: string, own: Record<string, THREE.IUniform>, glow = false): THREE.ShaderMaterial {
    const m = new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: { ...own, uRise: { value: 1 } } });
    Object.assign(m.uniforms, this.shared);   // yhteinen kello ja valo
    if (glow) Object.assign(m, { transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor });
    return m;
  }

  setHouses(houses: readonly House[]): void {
    this.clear();
    this.lots = houses.filter((h) => h.ring.length > 2).map((house, seed) => {
      const hs = house.ring.map((p) => this.ground(p.x, p.y)), floor = mean(hs);
      return { house, x: mean(house.ring.map((p) => p.x)), y: mean(house.ring.map((p) => p.y)), floor, low: Math.min(...hs) - floor, seed, group: null, fine: false, born: 0, rise: 0, hid: false };
    });
  }

  /** Oikean auringon paikka (°): päivällä linnat ovat auringossa, yöllä kuun valossa ikkunat hehkuen. */
  setSun({ azimuth, altitude }: { azimuth: number; altitude: number }): void {
    const day = THREE.MathUtils.smoothstep(altitude, -7, 6), up = altitude > -4, a = ((up ? azimuth : azimuth + 150) * Math.PI) / 180, e = ((up ? Math.max(14, altitude) : 38) * Math.PI) / 180;
    this.shared.uDay.value = day;
    this.shared.uSun.value.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
  }

  setMode(mode: WonderMode): void {
    if (mode === this.mode) return;
    this.clear();
    this.mode = mode;
    this.group.visible = mode !== 'off';
  }

  /** Joka kuvassa: hide = kohdistus käynnissä, jolloin oikeat talot pitää nähdä. */
  update(camera: THREE.Camera, now: number, hide: boolean): void {
    this.group.visible = this.mode !== 'off' && !hide;
    if (!this.group.visible) return;
    const c = camera.position, me = { x: c.x, y: -c.z }, s = now / 1000;
    this.shared.uTime.value = s % 3600;
    if (!this.started) { this.started = s; this.origin = me; }
    if (s - this.sorted > 0.4) { this.sorted = s; this.plan(me); }
    const until = performance.now() + BUDGET;
    while (this.queue.length && performance.now() < until) this.make(this.queue.shift()!, s, me);
    for (const l of this.lots) {
      if (!l.group) continue;
      const t = Math.min(1, Math.max(0, (s - l.born) / RISE)), d = Math.hypot(l.x - me.x, l.y - me.y);
      l.rise = 1 - (1 - t) ** 2.2;
      // Raja on väljempi näkyvälle, jotta linna ei vilku GPS:n heiluessa
      l.hid = d < 80 && toWall(l.house.ring, me) <= (l.hid ? WALL : WALL - 1);
      l.group.visible = t > 0 && !l.hid;
    }
  }

  /** Mitkä rakennukset pitää tehdä, vaihtaa tarkemmiksi tai poistaa. Lähimmät ensin. */
  private plan(me: Vec2): void {
    const want: [number, Lot][] = [];
    for (const l of this.lots) {
      const d = Math.hypot(l.x - me.x, l.y - me.y);
      if (d > FAR) { if (d > FAR + 40) this.drop(l); continue; }
      if (!l.group || (d < NEAR && !l.fine) || (d > NEAR + 30 && l.fine)) want.push([d, l]);
    }
    this.queue = want.sort((a, b) => a[0] - b[0]).map((w) => w[1]);
  }

  private make(l: Lot, now: number, me: Vec2): void {
    const fine = Math.hypot(l.x - me.x, l.y - me.y) < NEAR + 15, had = !!l.group;
    this.drop(l);
    const { ring, h } = l.house, fire = this.mode === 'fire' ? wonderFire(ring, h, l.low, fine) : null, shape = fire ?? wonderCastle(ring, h, l.low, fine), g = new THREE.Group();
    g.position.set(shape.center.x, l.floor, -shape.center.y);
    const add = (geo: THREE.BufferGeometry, mat: THREE.ShaderMaterial, order: number, set: (u: Record<string, THREE.IUniform>, camera: THREE.Camera) => void) => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = order;
      mesh.onBeforeRender = (_r, _s, camera) => { mat.uniforms.uRise.value = l.rise; set(mat.uniforms, camera); mat.uniformsNeedUpdate = true; };
      g.add(mesh);
    };
    const magic = new THREE.Color(shape.magic), vivid = new THREE.Color().setStyle(shape.magic, THREE.LinearSRGBColorSpace);
    add(shape.geo, this.solid, 0, (u, camera) => { u.uTop.value = shape.top; u.uMagic.value.copy(magic); u.uEye.value.copy(camera.position).sub(g.position); });
    if (fire) {
      const [a, b, c] = fire.colors.map((x) => new THREE.Color().setStyle(x, THREE.LinearSRGBColorSpace));
      add(fire.flames, this.flame, 3, (u) => { u.uC0.value.copy(a); u.uC1.value.copy(b); u.uC2.value.copy(c); u.uSeed.value = (l.seed % 97) * 0.13; });
    }
    add(sparks(shape, fine ? 46 : 10, l.seed), this.spark, 4, (u) => { u.uTop.value = shape.top; u.uMagic.value.copy(vivid); });
    if (fine) {
      const shade = contactShade(ring, this.ground);
      shade.position.set(-g.position.x, -g.position.y, -g.position.z);
      g.add(shade);
    }
    if (!had) l.born = Math.max(now, this.started + Math.hypot(l.x - this.origin.x, l.y - this.origin.y) / WAVE);
    l.group = g;
    l.fine = fine;
    this.group.add(g);
  }

  private drop(l: Lot): void {
    if (!l.group) return;
    this.group.remove(l.group);
    // Materiaalit ovat yhteisiä, vain muodot vapautetaan
    l.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    l.group = null;
  }

  private clear(): void {
    for (const l of this.lots) this.drop(l);
    this.queue = [];
    this.sorted = -Infinity;
    this.started = 0;
  }

  dispose(): void {
    this.clear();
    this.lots = [];
    for (const m of [this.solid, this.flame, this.spark]) m.dispose();
    this.noise.dispose();
  }
}
