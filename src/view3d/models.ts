// Valmiit 3D-mallit (Veikon Kingdoms of Magic -pelistä), pakattu tools/pack-models.mjs:llä kansioon public/models/.
//
// Jokaisesta mallista on kolme tarkkuutta (lod 0–2), jotka jakavat samat pisteet: kaukaa ja puhelimella piirretään
// kevyempi. Mallit ladataan vasta kun niitä tarvitaan; siihen asti 3D-näkymä käyttää omia yksinkertaisia muotojaan.
// Malli katsoo +x-suuntaan, seisoo origossa ja on 1 korkea.
import * as THREE from 'three';
import type { FigureKind } from '../campaign/visualTypes';

export type ModelName =
  | 'spearman' | 'heavyInf' | 'legioneer' | 'archer' | 'morkoJousi' | 'cavalry' | 'knight' | 'mageBattle' | 'catapult'
  | 'earthElemental' | 'morko' | 'morkoRaskas' | 'wolf' | 'ogre' | 'rainbowRider' | 'dragon' | 'commander'
  | 'infantry' | 'longbow' | 'paladin' | 'warcaster' | 'mageFire' | 'trebuchet' | 'fireSpirit' | 'earthGiant' | 'fireDrake' | 'dragonling'
  | 'hall1' | 'hall2' | 'hall3' | 'tree_birch' | 'tree_oak' | 'tree_pine' | 'tree_spruce';

export interface Model {
  /** Tarkin ensin. */
  lods: [THREE.BufferGeometry, THREE.BufferGeometry, THREE.BufferGeometry];
  tex: THREE.Texture;
}

/** Hahmotyypin malli ja korkeus (hahmon perusmitoissa, kerrotaan hahmon koolla). Ampiaisella ei ole mallia. */
export const UNIT_MODEL: Partial<Record<FigureKind, { name: ModelName; h: number }>> = {
  spear: { name: 'spearman', h: 1.85 },
  sword: { name: 'heavyInf', h: 1.85 },
  legion: { name: 'legioneer', h: 1.85 },
  archer: { name: 'archer', h: 1.8 },
  rider: { name: 'cavalry', h: 2.3 },
  knight: { name: 'knight', h: 2.4 },
  mage: { name: 'mageBattle', h: 1.9 },
  catapult: { name: 'catapult', h: 2.4 },
  elemental: { name: 'earthElemental', h: 1.6 },
  infantry: { name: 'infantry', h: 1.8 },
  longbow: { name: 'longbow', h: 1.85 },
  paladin: { name: 'paladin', h: 2.4 },
  warcaster: { name: 'warcaster', h: 1.9 },
  pyro: { name: 'mageFire', h: 1.9 },
  trebuchet: { name: 'trebuchet', h: 2.8 },
  spirit: { name: 'fireSpirit', h: 1.6 },
  giant: { name: 'earthGiant', h: 1.8 },
  drake: { name: 'fireDrake', h: 0.85 },
  dragonling: { name: 'dragonling', h: 0.9 },
  goblin: { name: 'morko', h: 1.7 },
  orc: { name: 'morkoRaskas', h: 1.9 },
  wolf: { name: 'wolf', h: 1.5 },
  ogre: { name: 'ogre', h: 2.0 },
  rainbow: { name: 'rainbowRider', h: 2.3 },
  dragon: { name: 'dragon', h: 0.75 },
  commander: { name: 'commander', h: 2.0 },
};

const cache = new Map<ModelName, Model | null>();
const asked = new Set<ModelName>();
const listeners = new Set<() => void>();

/** Kutsutaan, kun jokin malli on latautunut (näkymä päivittää rakennukset ja puut). */
export function onModelLoaded(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Malli, jos se on jo ladattu; muuten aloittaa latauksen ja palauttaa null. */
export function model(name: ModelName): Model | null {
  const m = cache.get(name);
  if (m !== undefined) return m;
  if (!asked.has(name)) {
    asked.add(name);
    load(name).then((v) => { cache.set(name, v); if (v) for (const fn of listeners) fn(); }, () => cache.set(name, null));
  }
  return null;
}

async function load(name: ModelName): Promise<Model | null> {
  const [res, tex] = await Promise.all([
    fetch(`models/${name}.bin`),
    new THREE.TextureLoader().loadAsync(`models/${name}.jpg`),
  ]);
  if (!res.ok) return null;
  const buf = await res.arrayBuffer();
  const [nv, n0, n1, n2] = new Uint32Array(buf, 0, 4);
  const nBytes = Math.ceil((nv * 3) / 4) * 4;
  let o = 16;
  const P = new Int16Array(buf, o, nv * 3); o += nv * 6;
  const N = new Int8Array(buf, o, nv * 3); o += nBytes;
  const U = new Uint16Array(buf, o, nv * 2); o += nv * 4;
  const I = new Uint16Array(buf, o, n0 + n1 + n2);
  const pos = new THREE.BufferAttribute(Float32Array.from(P, (v) => v / 16000), 3);
  const nor = new THREE.BufferAttribute(Float32Array.from(N, (v) => v / 127), 3);
  const uv = new THREE.BufferAttribute(Float32Array.from(U, (v) => v / 65535), 2);
  const geo = (from: number, count: number) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', pos);
    g.setAttribute('normal', nor);
    g.setAttribute('uv', uv);
    g.setIndex(new THREE.BufferAttribute(I.slice(from, from + count), 1));
    g.computeBoundingSphere();
    return g;
  };
  tex.flipY = false; // glTF:n uv-suunta
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return { lods: [geo(0, n0), geo(n0, n1), geo(n0 + n1, n2)], tex };
}

/**
 * Mallin materiaali. Instanssin väri (tai team) on valtakunnan väri: tekstuurin siniset kankaat (viitat, vaakunat,
 * kilvet, katot) vaihtuvat siihen, muu tekstuuri pysyy ennallaan. Sama keino kuin Kingdoms of Magicissa.
 */
export function modelMaterial(m: Model, team?: string): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ map: m.tex, side: THREE.DoubleSide });
  const fixed = team ? new THREE.Color(team) : null;
  mat.onBeforeCompile = (sh) => {
    if (fixed) sh.uniforms.uTeam = { value: fixed };
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', `${fixed ? 'uniform vec3 uTeam;' : ''}\nvoid main() {`)
      // Instanssin väri ei kerro koko tekstuuria (kuten oletuksena), vaan vain sinisiä kohtia.
      .replace('#include <color_fragment>', '')
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          vec3 team = ${fixed ? 'uTeam' : 'vColor.rgb'};
          float mx = max(max(team.r, team.g), max(team.b, 0.001));
          vec3 tc = diffuseColor.rgb;
          float tb = smoothstep(0.03, 0.12, tc.b - max(tc.r, tc.g) * 1.1);
          diffuseColor.rgb = mix(tc, team / mx * tc.b * 1.1, tb);
        }`);
  };
  mat.customProgramCacheKey = () => (fixed ? 'teamU' : 'teamI');
  return mat;
}
