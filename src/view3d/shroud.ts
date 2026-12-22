// Näkyvyys 🌫️ 3D:ssä: alueen kokoinen maskikuva kertoo, mitä omat näkevät, ja maaston, kasvien ja talojen materiaalit
// tummuvat sen mukaan. Maski piirretään uudestaan vain, kun näköpisteet siirtyvät, joten puhelin jaksaa sen.
import * as THREE from 'three';
import type { Vec2 } from '../core/geo';
import type { Eye } from '../campaign/rules';
import { sightWedges } from '../campaign/sight';

/** Maskin leveys pikseleinä: 1 km alueella noin 4 m pikseli, ja reuna on joka tapauksessa pehmeä. */
const PIXELS = 256;

export class Shroud {
  /** Alueen sivu (m). */
  readonly size = { value: 1 };
  private readonly on = { value: 0 };
  private readonly map: { value: THREE.CanvasTexture };
  private readonly canvas = document.createElement('canvas');
  private readonly covered = new WeakSet<THREE.Material>();
  private key = '';

  constructor() {
    this.canvas.width = this.canvas.height = PIXELS;
    this.map = { value: new THREE.CanvasTexture(this.canvas) };
    this.map.value.generateMipmaps = false;
    this.map.value.minFilter = THREE.LinearFilter;
  }

  /** eyes = null: kaikki näkyy. outline = alueen reuna, jonka sisällä sumu on. */
  set(eyes: Eye[] | null, outline: Vec2[]): void {
    this.on.value = eyes ? 1 : 0;
    if (!eyes) return;
    const key = `${this.size.value}|${outline.length}|` + eyes.map((e) => `${Math.round(e.x)},${Math.round(e.y)},${e.r}`).join('|');
    if (key === this.key) return;
    this.key = key;
    const c = this.canvas.getContext('2d');
    if (!c) return;
    const k = PIXELS / this.size.value, px = (p: Vec2) => PIXELS / 2 + p.x * k, py = (p: Vec2) => PIXELS / 2 - p.y * k;
    c.fillStyle = '#000';
    c.fillRect(0, 0, PIXELS, PIXELS);
    c.fillStyle = '#fff';
    if (outline.length >= 3) {
      c.beginPath();
      for (const p of outline) c.lineTo(px(p), py(p));
      c.closePath();
      c.fill();
    } else c.fillRect(0, 0, PIXELS, PIXELS);
    for (const e of eyes) {
      if (e.sight) {
        c.fillStyle = '#000';
        c.beginPath();
        sightWedges(e.sight, (w) => { w.forEach((p, i) => { if (i) c.lineTo(px(p), py(p)); else c.moveTo(px(p), py(p)); }); c.closePath(); });
        c.fill();
        continue;
      }
      const x = px(e), y = py(e), r = e.r * k, g = c.createRadialGradient(x, y, r * 0.8, x, y, r);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g;
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
    }
    this.map.value.needsUpdate = true;
  }

  /** Lisää materiaaliin tummennuksen (kerran). Materiaalin omat varjostinmuutokset säilyvät. */
  cover(mat: THREE.Material): void {
    if (this.covered.has(mat)) return;
    this.covered.add(mat);
    const inner = mat.onBeforeCompile.bind(mat), innerKey = mat.customProgramCacheKey();
    mat.onBeforeCompile = (sh, renderer) => {
      inner(sh, renderer);
      Object.assign(sh.uniforms, { uShroud: this.map, uShroudSize: this.size, uShroudOn: this.on });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vShroud;\nuniform float uShroudSize;')
        .replace('#include <fog_vertex>', `#include <fog_vertex>
          vec3 shroudAt = transpose(mat3(viewMatrix)) * (mvPosition.xyz - viewMatrix[3].xyz);
          vShroud = vec2(shroudAt.x, -shroudAt.z) / uShroudSize + 0.5;`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vShroud;\nuniform sampler2D uShroud;\nuniform float uShroudOn;')
        .replace('#include <fog_fragment>', `
          float shroud = uShroudOn * texture2D(uShroud, vShroud).r;
          float grey = dot(gl_FragColor.rgb, vec3(0.3, 0.59, 0.11));
          gl_FragColor.rgb = mix(gl_FragColor.rgb, grey * vec3(0.4, 0.38, 0.5) + vec3(0.05, 0.045, 0.075), shroud * 0.85);
          #include <fog_fragment>`);
    };
    mat.customProgramCacheKey = () => `shroud|${innerKey}`;
    mat.needsUpdate = true;
  }

  dispose(): void { this.map.value.dispose(); }
}
