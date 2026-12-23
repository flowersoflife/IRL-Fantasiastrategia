// 3D-näkymä: sama peli kolmiulotteisena pienoismaailmana.
//
// Maasto on korkeusmallista (AWS Terrarium, sama lähde kuin relief.ts) ja sen pinnan väri pelin ruudukosta,
// joten kartta näyttää juuri sitä, minkä mukaan pelilogiikka toimii. Talot ovat kalliopylväitä (niiden yli pääsee
// vain lentäen), metsät puita. Pelin kappaleet tulevat moottorilta samoina kuin 2D-kartalle: joukot (SquadSprite),
// rakennukset, kohteet ja efektit. Joukon hahmot piirretään instansseina (yksi piirtokutsu per osa), joten
// tuhannet pikkumiehet liikkuvat kevyesti.
//
// Hahmot, kaupungintalot ja puut ovat Kingdoms of Magicin teksturoituja malleja (models.ts), kun ne ovat latautuneet:
// jokainen malli ja tarkkuustaso on oma instanssiosansa, ja kaukaiset hahmot ja puut piirretään kevyempinä.
//
// Koordinaatit: pelin x = itä, y = pohjoinen (metriä alueen keskeltä). Three.js: X = itä, Y = ylös, Z = etelä.

import { drawIcon, type IconName } from '../ui/icons';
import { BUILDING_ICON } from '../campaign/art';
import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Vec2 } from '../core/geo';
import { BUILDINGS, MONSTER_COLOR, RULES, type Building, type BuildingType, type Eye, type Game, type Order, type SightRing } from '../campaign/rules';
import { PLACES, placeState, shownPlaces, type Place } from '../campaign/places';
import { SITES } from '../campaign/scenario';
import { OBELISK_HEIGHT, obeliskModel, type ObeliskModel } from './obelisk';
import { BOSS_SIZE, drawnCount, formationSlots, hash, LOOKS, SH_BACK, SH_FRONT, SH_LEFT, SH_RIGHT, SH_ROOF, SH_SIDE } from '../campaign/squadLayer';
import { CELL, T, type Grid } from '../campaign/terrain';
import { FIREBALL_FALL, flightTime } from '../campaign/fxTiming';
import type { FigureKind, Fx, SquadSprite } from '../campaign/visualTypes';
import { WAVE_COLOR } from '../campaign/waves';
import type { Dem } from '../map/dem';
import type { Tree } from '../map/trees';
import { housesMeshes, landmarks, toWall, trimBase, type House, type Landmark } from './houses';
import { sightEdge } from '../campaign/sight';
import { Shroud } from './shroud';
import { plantGeometry, plantMaterial, type Plant } from './flora';
import { HAZE, mountains, normalTexture, photoMaterial, sea, sky, slopeColors, terrainMaterial, terrainTexture } from './scenery';
import { DECK, deckOf, drift, Floating, overHouse, spiritLift } from './floating';
import { Wonder } from './wonder';
import { gridHouses, gridTrees, houseOccluders, occluderMaterial, showOccluder, treeOccluders } from './occluders';
import { model, modelMaterial, onModelLoaded, UNIT_MODEL, type Model, type ModelName } from './models';

/** Korkeuserojen liioittelu: Suomessa maasto on matalaa, joten mäet korostetaan. */
export const EXAGGERATION = 1.7;
/** Hahmojen koko suhteessa todelliseen: pikkumiehet erottuvat, kun kamera on muutaman sadan metrin päässä. */
const FIG = 2.4;
/** Hahmojen väli löysässä rivissä (m), ennen hahmotyypin kerrointa. */
const SPACING = 1.25 * FIG;
/**
 * Tätä kauempaa (m) joukot näytetään myös kuvakkeina, jotta ne eivät huku metsään tai pienuuteensa (Veikko 21.12.).
 * Vain aivan lähellä kuvakkeet piilotetaan, koska hahmot näkyvät silloin itse.
 */
const NEAR_ICONS = 110;
/** Tätä kauempaa kuvakkeet ovat täysikokoisia, lähempänä pienempiä. */
const FAR = 650;
/** Tätä pidempi hyppy (m) siirretään suoraan eikä liu'uteta. */
const SNAP = 120;
const MAX_FIGS = 6000;
/** Pelaajan silmien korkeus AR:ssä (m). */
const EYE = 1.6;
/** Tätä lähempänä pelaajaa olevat hahmot jäävät AR:ssä pois, jotta oma joukko ei täytä kuvaa (m). */
const AR_CLEAR = 5;
/** Linnan mittakaava AR:ssä: noin 28 m leveä ja 18 m korkea. Kartalla se on yli kaksi kertaa isompi, ja pelaaja seisoisi usein sen sisällä. */
const AR_CASTLE = 0.6;
/** AR: näin lähellä pelaajaa (m) ei ole seiniä, jotta seinä ei peitä koko kuvaa. */
const AR_WALL = 3;
/** AR: tätä pienemmäksi kutistuva rakennus jää pois (osuus täydestä koosta). */
const AR_SMALL = 0.15;
/** AR: kauempana olevat fantasiarakennukset jäävät piirtämättä (m). */
const AR_FAR = 450;
/** Leijuvien saarten tunnukset: kohteet ja oikeiden talojen päällä olevat (rakennuksilla oma tunnuksensa). */
const SITE_ISLE = 1e6, HOUSE_ISLE = 2e6;
/** AR: hahmot lähellä miltei luonnollisen kokoisia, kaukana isompia, jotta ne erottuvat puhelimen ruudulta. */
const arScale = (d: number) => (1.2 + 1.2 * Math.min(1, Math.max(0, (d - 15) / 65))) / FIG;
/** Kameran lähtösuunta: niin loivasti, että taivaanranta ja vuoret näkyvät kuvan yläreunassa. */
const VIEW = new THREE.Vector3(0, 190, 450);
/** Aurinko katsottuun kohtaan nähden: matalalla lännessä, joten varjot ovat pitkiä. */
const SUN = new THREE.Vector3(-700, 470, 90);

/** Oikean maailman tarkat tiedot. Puuttuva tieto korvataan pelin ruudukosta päätellyllä. */
export interface Detail { dem?: Dem | null; trees?: Tree[] | null; houses?: House[] | null }

export interface Sync {
  /** Kenen näkökulmasta (alue, kantama ja liput). null = kaikki. */
  fid: number | null;
  placing: boolean;
  spellRange: number;
  showRange: boolean;
  goal?: Vec2 | null;
  /** Alueet, joilla käsky kuuluu heti (📯). */
  voice?: Eye[];
  /** Reitti kohteeseen kulmapisteinä (puuttuu = suoraan). */
  route?: Vec2[];
  /** Komentajan näköraja sumussa. */
  sight?: SightRing[];
  /** Sumu: näytetäänkö rakennus (puuttuu = kaikki). */
  shown?: (b: Building) => boolean;
}

export interface Pt { x: number; y: number }

type Body = 'foot' | 'horse' | 'siege' | 'fly';
const BODY: Record<FigureKind, Body> = {
  spear: 'foot', sword: 'foot', legion: 'foot', archer: 'foot', mage: 'foot', elemental: 'foot', goblin: 'foot', orc: 'foot',
  ogre: 'foot', commander: 'foot', rider: 'horse', knight: 'horse', wolf: 'horse', rainbow: 'horse', catapult: 'siege', wasp: 'fly', dragon: 'fly',
  infantry: 'foot', longbow: 'foot', paladin: 'horse', warcaster: 'foot', pyro: 'foot', trebuchet: 'siege', spirit: 'foot', giant: 'foot', drake: 'fly', dragonling: 'fly',
};
/** Hahmon neutraalien osien (iho, hevonen, ase) sävy. */
const TINT: Partial<Record<FigureKind, string>> = {
  elemental: '#a39885', ogre: '#86a35e', orc: '#9dbb72', goblin: '#a9c873', wolf: '#8a837c', rainbow: '#f0c8ff', dragon: '#c0392b', knight: '#d3d6db',
  paladin: '#f3e2a8', pyro: '#ff9a5a', spirit: '#ff8a3c', giant: '#a39885', drake: '#e0552b', dragonling: '#d8743a',
};
/** Lentäjien korkeus maasta (m). */
const FLY_HEIGHT: Partial<Record<FigureKind, number>> = { wasp: 10, rainbow: 14, dragon: 26, drake: 22, dragonling: 12 };
/** Lisäkoko hahmon perusmuodon päälle. */
const EXTRA: Partial<Record<FigureKind, number>> = { dragon: 6, drake: 4.5, dragonling: 2.6, wasp: 1.2, wolf: 0.85 };

interface SquadState {
  sp: SquadSprite;
  fx: number; fy: number; fhd: number;
  tx: number; ty: number; thd: number;
  t0: number; dur: number;
  x: number; y: number; hd: number; speed: number;
}

interface BuildingView { group: THREE.Group; label: THREE.Sprite; key: string; type: BuildingType; height: number; modeled: boolean; up: number; placed: boolean; /** Leijuvan pihan korkeus maasta (m), maassa 0. */ deck: number }
/** fade = puun oma kynnys (0–1): malleista kevyisiin puihin vaihdetaan vähitellen eikä yhdellä terävällä rajalla. */
interface TreeSpot { x: number; z: number; m: THREE.Matrix4; sp: number; fade: number; color: THREE.Color }
/** Kasvit piirretään lohkoittain, jotta näkymän ulkopuoliset jäävät piirtämättä. */
interface Patch { mesh: THREE.InstancedMesh; kind: Plant; spots: TreeSpot[] }
const PATCHES = 4;
/** Maanpinta jaetaan sivultaan näin moneen lohkoon. */
const BLOCKS = 6;
/** Ruudun puiden paikat (ruudun leveyksinä keskeltä). */
const TREE_SLOTS: [number, number][] = [[-0.22, -0.2], [0.24, -0.08], [-0.02, 0.26]];

/** Puulajit: osuus metsästä, kevyt muoto ja sen sävyt. Tietokoneella lähimmät puut ovat Kingdoms of Magicin malleja. */
const TREES: { name: ModelName; share: number; plant: Plant; colors: string[] }[] = [
  { name: 'tree_spruce', share: 0.5, plant: 'conifer', colors: ['#3f8a45', '#37803f', '#4a9348'] },
  { name: 'tree_pine', share: 0.22, plant: 'conifer', colors: ['#5f9d42', '#6da447', '#539640'] },
  { name: 'tree_birch', share: 0.2, plant: 'round', colors: ['#a5c848', '#c2cf4c', '#e3b83f', '#8dbf46'] },
  { name: 'tree_oak', share: 0.08, plant: 'round', colors: ['#6fa83c', '#e08a3a', '#7fb040'] },
];
const FLOWERS = ['#ffffff', '#ff6b5e', '#ffd84a', '#b78bff', '#6fb6ff'];
/** Kaupungintalomallit: kylä, kaupungintalo ja pääkaupunki, korkeus metreinä. */
const HALLS: Partial<Record<BuildingType, { name: ModelName; h: number }>> = {
  village: { name: 'hall1', h: 14 }, hall: { name: 'hall2', h: 17 }, capitol: { name: 'hall3', h: 22 },
};
interface SiteView { group: THREE.Group; label: THREE.Sprite; ring: THREE.Mesh; key: string; spin: THREE.Object3D | null; tower?: ObeliskModel; deck: number; labelY: number; reach?: THREE.Object3D; reachY?: number }
/** Aallon portaali: pystyssä oleva pyörre, valopylväs ja rengas maassa. */
interface GateView { group: THREE.Group; swirls: THREE.Object3D[]; born: number }
interface Effect { update(t: number): boolean; obj: THREE.Object3D }

/** Instanssiosa: yksi InstancedMesh, jonka paikat täytetään joka kuvassa. */
class Part {
  mesh: THREE.InstancedMesh;
  count = 0;
  /** Piirtojärjestys (läpinäkyvät hahmot häntien jälkeen). */
  order = 0;
  private max: number;
  /** growable: tila kaksinkertaistuu tarvittaessa (mallit aloittavat pienestä, jotta muistia ei varata turhaan). */
  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, max: number, private readonly scene: THREE.Object3D, shadows: boolean, private readonly growable = false) {
    this.max = max;
    this.mesh = this.make(geo, mat, max, shadows);
  }
  private make(geo: THREE.BufferGeometry, mat: THREE.Material, max: number, shadows: boolean): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geo, mat, max);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows && this.growable;
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    return mesh;
  }
  private grow(): void {
    const old = this.mesh;
    this.max *= 2;
    this.mesh = this.make(old.geometry, old.material as THREE.Material, this.max, old.castShadow);
    this.mesh.instanceMatrix.array.set(old.instanceMatrix.array);
    this.mesh.instanceColor!.array.set(old.instanceColor!.array);
    this.scene.remove(old);
    old.dispose();
  }
  add(m: THREE.Matrix4, c: THREE.Color): void {
    if (this.count >= this.max) {
      if (!this.growable || this.max >= MAX_FIGS) return;
      this.grow();
    }
    this.mesh.setMatrixAt(this.count, m);
    this.mesh.setColorAt(this.count, c);
    this.count++;
  }
  flush(): void {
    this.mesh.count = this.count;
    this.mesh.renderOrder = this.order;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }
}

export class World3D {
  readonly canvas: HTMLCanvasElement;
  /** Napautus maahan (paikallinen piste ja näytön piste). */
  onClick: ((p: Vec2, at: Pt) => void) | null = null;
  /** Hiiren oikea painike maahan. */
  onRight: ((p: Vec2, shift: boolean) => void) | null = null;
  /** Hiiri liikkuu maaston päällä (null = poistui). */
  onHover: ((p: Vec2 | null, at: Pt) => void) | null = null;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: MapControls;
  private readonly sun: THREE.DirectionalLight;
  private readonly ray = new THREE.Raycaster();
  private readonly resize: ResizeObserver;
  private readonly world = new THREE.Group();
  private readonly pieces = new THREE.Group();
  private readonly fxGroup = new THREE.Group();
  private terrain: THREE.Group | null = null;
  private readonly skyDome = sky(7000);
  /** Veden väreiden kello (s). */
  private readonly waterTime = { value: 0 };

  private n = 0;
  private size = 0;
  /** Pinnan ruutuja sivulla: oikealla maanpintamallilla tiheämpi kuin pelin ruudukko. */
  private f = 0;
  private corner = new Float32Array(1);

  private readonly squads = new Map<number, SquadState>();
  private readonly parts: Record<string, Part> = {};
  private readonly far = new Map<number, THREE.Sprite>();
  private readonly buildings = new Map<number, BuildingView>();
  private readonly sites = new Map<number, SiteView>();
  private readonly places = new Map<number, { label: THREE.Sprite; key: string; /** Merkin korkeus maassa olevan rakennuksen yllä ja rakennuksen numero (landmarks). */ y: number; house: number }>();
  private readonly flags = new Map<string, THREE.Object3D>();
  private readonly rings = new THREE.Group();
  private ringKey = '';
  private range: THREE.Mesh | null = null;
  private spell: THREE.Mesh | null = null;
  private voices: THREE.Mesh[] = [];
  private voiceKey = '';
  private sights: THREE.Mesh[] = [];
  private sightKey = '';
  /** Näkyvyys 🌫️: näkemättömät seudut tummina maassa, kasveissa ja taloissa. */
  private readonly shroud = new Shroud();
  private player: THREE.Sprite | null = null;
  private goal: THREE.Group | null = null;
  private goalLine: THREE.Line | null = null;
  private ghost: { group: THREE.Group; type: BuildingType; ok: boolean } | null = null;
  private effects: Effect[] = [];
  private readonly textures = new Map<string, THREE.Texture>();
  private readonly mats = new Map<string, THREE.Material>();
  private readonly slotCache = new Map<string, Float32Array>();
  /** Puhelin tai tabletti: mallit kevyempinä, ja varjot lasketaan vain, kun rakennukset muuttuvat (ei joka kuvassa). */
  private readonly mobile: boolean;
  private readonly treeParts = new Map<string, Part>();
  private patches: Patch[] = [];
  private readonly plants = plantMaterial(this.waterTime);
  private treeKey = '';
  private disposed = false;
  private readonly unlisten: () => void;
  /** Maaston korkeuskerroin: AR:ssä todellinen, koska kuva asettuu oikean maiseman päälle. */
  private readonly exag: number;
  /** AR: peittäjien lähiraja (m) ja materiaalit. */
  private readonly arNear = { value: 7 };
  private occluders: THREE.ShaderMaterial[] = [];
  private outline: THREE.LineSegments | null = null;
  private sunMark: THREE.Sprite | null = null;
  private lens: ((w: number, h: number) => number) | null = null;
  private lastFrame = 0;
  /** Peräkkäisiä hitaita kuvia (nopeat kuvat vähentävät). */
  private slow = 0;
  /** Puhelin: varjokuva pitää piirtää uudestaan. */
  private stale = true;
  private down: { x: number; y: number; t: number; button: number } | null = null;

  /** ar = komentajan näkymä kameran kuvan päällä: läpinäkyvä tausta, todelliset korkeudet, ja maasto, talot ja puut vain peittävät. */
  constructor(after: HTMLElement, readonly ar = false) {
    this.exag = ar ? 1 : EXAGGERATION;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'w3d';
    after.after(this.canvas);
    this.mobile = matchMedia('(pointer: coarse)').matches;
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: ar, powerPreference: 'high-performance' });
    // Puhelimella hieman harvempi tarkkuus: pikseleitä 44 % vähemmän, ja varjostimelle jää varaa.
    this.renderer.setPixelRatio(Math.min(this.mobile ? 1.5 : 2, devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = !ar;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = !this.mobile;
    this.scene.background = new THREE.Color(HAZE);
    this.scene.fog = new THREE.Fog(HAZE, 700, 5200);
    this.camera = new THREE.PerspectiveCamera(50, 1, ar ? 0.5 : 2, ar ? 4000 : 9000);
    this.camera.position.copy(VIEW);

    this.scene.add(new THREE.HemisphereLight('#cfe0ff', '#8a7650', 1.15));
    this.sun = new THREE.DirectionalLight('#ffd89a', 3.5);
    this.sun.position.copy(SUN);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.6;
    this.scene.add(this.skyDome, this.sun, this.sun.target, this.world, this.pieces, this.fxGroup, this.rings);

    if (ar) {
      this.scene.background = null;
      this.scene.fog = null;
      this.renderer.setClearColor(0x000000, 0);
      this.skyDome.visible = this.rings.visible = this.sun.castShadow = false;
      this.wonder = new Wonder((x, y) => this.heightAt(x, y));
      this.floating = new Floating();
      this.scene.add(this.wonder.group, this.floating.group);
    }

    this.controls = new MapControls(this.camera, this.canvas);
    this.controls.enabled = !ar;
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = false;
    this.controls.maxPolarAngle = 1.38;
    this.controls.minDistance = 18;
    this.controls.maxDistance = 2600;
    this.controls.zoomToCursor = true;
    this.controls.zoomSpeed = 1.4;
    this.controls.addEventListener('change', () => this.clampTarget());

    this.makeParts();
    // Mallin latauduttua puut ja rakennukset vaihdetaan malleihin (hahmot vaihtuvat itsestään seuraavassa kuvassa).
    this.unlisten = onModelLoaded(() => { this.treeKey = ''; for (const v of this.buildings.values()) v.key = ''; this.stale = true; });
    this.bindPointer();
    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(this.canvas);
    this.fit();
  }

  // ---------------------------------------------------------------------------------------------
  // Maasto
  // ---------------------------------------------------------------------------------------------

  /** Ilmakuvan leveys pikseleinä: 1 km alueella noin 30 cm pikselit, puhelimella muistia kuluu noin 50 Mt. */
  get photoPixels(): number {
    return Math.min(this.mobile ? 3072 : 4096, this.renderer.capabilities.maxTextureSize);
  }

  /**
   * Maasto ruudukosta ja korkeuksista (ruutujen keskipisteet riveittäin etelästä pohjoiseen, metriä).
   * detail = oikea maanpinta, puut ja rakennukset; ilman niitä pinta on ruudukon tarkkuinen ja puut arvotaan metsiin.
   * photo = alueen ilmakuva pinnaksi. Piirretty pinta näkyy, kunnes kuva on latautunut, tai jos sitä ei saada.
   */
  setTerrain(grid: Grid, heights: Float32Array | null, detail: Detail = {}, photo: Promise<HTMLCanvasElement | null> | null = null): void {
    this.clearWorld();
    const n = (this.n = grid.n), size = (this.size = grid.size);
    const raw = heights && heights.length === n * n && heights.every((v) => isFinite(v)) ? heights : new Float32Array(n * n);
    const smooth = blur(n, blur(n, raw));
    let min = Infinity;
    for (const v of smooth) if (v < min) min = v;
    let min2 = Infinity;
    smooth.forEach((v, i) => { if (grid.cells[i] !== T.OUT && v < min2) min2 = v; });
    if (isFinite(min2)) min = min2;
    // Alueen muodon ulkopuoli (reuna) laskee pöydän tasolle, joten alue erottuu omana saarenaan.
    const cellH = smooth.map((v, i) => grid.cells[i] === T.OUT ? -9 : (v - min) * this.exag - (grid.cells[i] === T.WATER ? 1.5 : 0));

    // Kulmapisteiden korkeus viereisten ruutujen keskiarvona; veden reunalla matalin, jotta ranta laskee veteen.
    const m = n + 1, corner = (this.corner = new Float32Array(m * m));
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      let s = 0, k = 0, low = Infinity, wet = false;
      for (const [ci, cj] of [[i - 1, j - 1], [i, j - 1], [i - 1, j], [i, j]]) {
        if (ci < 0 || cj < 0 || ci >= n || cj >= n) continue;
        const c = cj * n + ci, h = cellH[c];
        if (grid.cells[c] === T.OUT) continue;
        s += h; k++;
        if (h < low) low = h;
        if (grid.cells[c] === T.WATER) wet = true;
      }
      corner[j * m + i] = !k ? -9 : wet ? low : s / k;
    }

    this.f = n;
    if (detail.dem) this.refine(grid, detail.dem, min);
    if (this.ar) return this.addOccluders(grid, detail);
    const f = this.f, step = size / f, k = f + 1;
    const pos = new Float32Array(k * k * 3), uv = new Float32Array(k * k * 2), blocks: number[][] = Array.from({ length: BLOCKS * BLOCKS }, () => []);
    for (let j = 0; j <= f; j++) for (let i = 0; i <= f; i++) {
      const v = j * k + i;
      pos.set([-size / 2 + i * step, this.corner[v], size / 2 - j * step], v * 3);
      uv.set([i / f, j / f], v * 2);
      if (i < f && j < f) blocks[Math.floor((j * BLOCKS) / f) * BLOCKS + Math.floor((i * BLOCKS) / f)].push(v, v + 1, v + k, v + 1, v + k + 1, v + k);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(blocks.flat());
    geo.computeVertexNormals();
    geo.setAttribute('color', new THREE.BufferAttribute(slopeColors(geo.attributes.normal.array), 3));
    const tex = terrainTexture(grid);
    tex.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    const relief = detail.dem ? normalTexture(detail.dem, size, EXAGGERATION) : null, shaded = <M extends THREE.MeshLambertMaterial>(mat: M): M => {
      if (relief) { mat.normalMap = relief; mat.normalMapType = THREE.ObjectSpaceNormalMap; }
      return mat;
    };
    // Lohkoina, jotta näkymän ulkopuolinen maa jää piirtämättä. Pisteet ovat yhteiset.
    const mesh = new THREE.Group(), paint = shaded(terrainMaterial(tex, size, this.waterTime)), dot = new THREE.Vector3();
    for (const list of blocks) {
      const part = new THREE.BufferGeometry(), box = new THREE.Box3();
      for (const [name, a] of Object.entries(geo.attributes)) part.setAttribute(name, a);
      part.setIndex(list);
      for (const v of list) box.expandByPoint(dot.fromBufferAttribute(geo.attributes.position, v));
      part.boundingBox = box;
      part.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      const m = new THREE.Mesh(part, paint);
      m.receiveShadow = true;
      mesh.add(m);
    }
    paint.addEventListener('dispose', () => { if (this.terrain !== mesh) relief?.dispose(); });
    this.terrain = mesh;
    this.world.add(mesh);
    this.world.add(this.skirt());
    const houses = detail.houses && housesMeshes(detail.houses, size, (x, y) => this.heightAt(x, y));
    if (houses?.length) this.world.add(...houses); else if (!detail.houses) this.addRocks(grid);
    this.addTrees(grid, !!photo, detail.trees ?? null);
    void photo?.then((canvas) => {
      if (!canvas || this.terrain !== mesh) return;
      const next = shaded(photoMaterial(canvas, grid, size, this.waterTime, tex.anisotropy));
      this.shroud.cover(next);
      next.addEventListener('dispose', () => relief?.dispose());
      for (const m of mesh.children) (m as THREE.Mesh).material = next;
      paint.dispose();
    });

    // Sumu tummentaa pelialueen, ei merta eikä vuoria sen ympärillä.
    this.shroud.size.value = size;
    this.world.traverse((o) => { if (o instanceof THREE.Mesh) this.shroud.cover(o.material as THREE.Material); });
    this.world.add(sea(size, -9, this.waterTime), mountains(size));

    const s = size * (this.mobile ? 0.72 : 0.62), map = this.mobile ? (size > 1300 ? 3072 : 2048) : size > 1300 ? 4096 : 3072;
    Object.assign(this.sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 10, far: 3200 });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.sun.shadow.mapSize.set(map, map);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    this.stale = true;
    this.controls.maxDistance = Math.max(1200, size * 2.4);
  }

  /** AR: fantasiarakennukset oikeiden talojen päällä, ja samojen talojen omat muodot kohdistusta varten. */
  private landmarks: Landmark[] = [];
  private hidden: THREE.Object3D | null = null;
  private arTrees: THREE.Object3D[] = [];
  /** AR: ihmettelytila ✨, linna tai taikatuli jokaisen talon päällä. */
  readonly wonder: Wonder | null = null;
  /** AR: linnat ja joukot leijuvina 🪽. */
  readonly floating: Floating | null = null;

  /** AR: maanpinta, talot ja puut peittävät takanaan olevat, mutta niiltä näkyy kameran kuva. */
  private addOccluders(grid: Grid, detail: Detail): void {
    const f = this.f, k = f + 1, step = this.size / f, pos = new Float32Array(k * k * 3), idx: number[] = [];
    for (let j = 0; j <= f; j++) for (let i = 0; i <= f; i++) {
      const v = j * k + i;
      pos.set([-this.size / 2 + i * step, this.corner[v], this.size / 2 - j * step], v * 3);
      if (i < f && j < f) idx.push(v, v + 1, v + k, v + 1, v + k + 1, v + k);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(idx);
    const ground = (x: number, y: number) => this.heightAt(x, y), first = (o: THREE.Object3D) => { o.renderOrder = -1; return o; };
    const land = occluderMaterial({ value: 0 }, '#000000', true), wall = occluderMaterial(this.arNear, '#ff9a2e'), leaf = occluderMaterial(this.arNear, '#4ade80');
    // Fantasiarakennus piirretään oikean talon päälle ja peittää itse takanaan olevat. Kohdistuksessa sen tilalla näkyy talon oma muoto.
    const houses = detail.houses ?? gridHouses(grid), { solid, edges } = houseOccluders(houses, ground, (h) => !h.kind);
    this.landmarks = landmarks(houses, ground);
    this.hidden = first(new THREE.Mesh(houseOccluders(houses, ground, (h) => !!h.kind).solid, wall));
    this.hidden.visible = false;
    this.wonder?.setHouses(houses);
    const all = detail.trees ?? gridTrees(grid), cap = this.mobile ? 16000 : 40000;
    const trees = all.length > cap ? [...all].sort((a, b) => b.h - a.h).slice(0, cap) : all;
    this.occluders = [wall, leaf];
    this.outline = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: '#ffb347' }));
    this.outline.visible = false;
    this.arTrees = treeOccluders(trees, this.size, ground, leaf).map(first);
    this.terrain = new THREE.Group();
    this.terrain.add(first(new THREE.Mesh(geo, land)), first(new THREE.Mesh(solid, wall)), ...this.arTrees, this.outline, this.hidden, ...this.landmarks.map((l) => l.mesh));
    this.world.add(this.terrain);
  }

  /** AR: kohdistuksen aikana talot ja puut näkyvät läpikuultavina. sun = auringon suunta (°) ja korkeus (°), jos se on ylhäällä. */
  setAligning(on: boolean, sun: { azimuth: number; altitude: number } | null = null): void {
    for (const m of this.occluders) showOccluder(m, on);
    if (this.outline) this.outline.visible = on;
    if (this.hidden) this.hidden.visible = on;
    if (on && sun && !this.sunMark) {
      this.sunMark = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.texture('sun', () => emojiCanvas('☀️')), depthTest: false, transparent: true, sizeAttenuation: false }));
      this.sunMark.scale.set(0.09, 0.09, 1);
      this.sunMark.renderOrder = 20;
      this.scene.add(this.sunMark);
    }
    if (!this.sunMark) return;
    this.sunMark.visible = on && !!sun;
    if (sun) {
      const a = (sun.azimuth * Math.PI) / 180, e = (sun.altitude * Math.PI) / 180;
      this.sunMark.userData.dir = new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)).multiplyScalar(2000);
    }
  }

  /** AR: kameran pystykulma (°) näytön koosta. */
  setLens(lens: (w: number, h: number) => number): void {
    this.lens = lens;
    this.fit();
  }

  /** AR: kallistuksen korjaus (°), kohdistuksesta. Positiivinen nostaa katsetta, jolloin pelin maailma laskee kuvassa. */
  tilt = 0;

  /**
   * AR: kamera pelaajan silmiin. Kulmat selaimen asentotapahtumasta (°), yaw = kierto gyroskoopin suunnasta kartan pohjoiseen.
   * blind = GPS:n virhe (m): sitä lähempänä olevat puut ja seinät eivät peitä.
   */
  look(p: Vec2, e: { alpha: number; beta: number; gamma: number }, screenAngle: number, yaw: number, blind: number): void {
    const d = Math.PI / 180, q = new THREE.Quaternion().setFromEuler(new THREE.Euler(e.beta * d, e.alpha * d, -e.gamma * d, 'YXZ'));
    q.multiply(new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2)).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -screenAngle * d));
    this.camera.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -yaw * d).multiply(q);
    if (this.tilt) {
      // Korjaus vaakasuoran akselin ympäri: taivaanranta liikkuu, mutta suunta ei muutu.
      const f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion), len = Math.hypot(f.x, f.z);
      if (len > 0.2) this.camera.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(-f.z / len, 0, f.x / len), this.tilt * d));
    }
    this.camera.position.set(p.x, this.heightAt(p.x, p.y) + EYE, -p.y);
    this.arNear.value = Math.min(15, Math.max(6, blind));
    const dir = this.sunMark?.userData.dir as THREE.Vector3 | undefined;
    if (dir) this.sunMark!.position.copy(this.camera.position).add(dir);
  }

  /** Tarkka pinta oikeasta maanpintamallista: puhelimella noin 5 m, tietokoneella 2,5 m välein. Pienemmät muodot näkyvät valossa (normalTexture). */
  private refine(grid: Grid, dem: Dem, min: number): void {
    const { n, size } = this, f = Math.min(this.mobile ? 256 : 512, Math.round(size / (this.mobile ? 5 : 2.5))), k = f + 1, out = new Float32Array(k * k);
    const cell = (i: number, j: number) => grid.cells[Math.min(n - 1, Math.max(0, j)) * n + Math.min(n - 1, Math.max(0, i))];
    for (let j = 0; j <= f; j++) for (let i = 0; i <= f; i++) {
      const cx = (i / f) * n, cy = (j / f) * n, v = j * k + i;
      if (!this.ar && cell(Math.floor(cx - 1e-6), Math.floor(cy - 1e-6)) === T.OUT && cell(Math.floor(cx), Math.floor(cy)) === T.OUT) { out[v] = -9; continue; }
      // Veden osuus lähimmistä neljästä ruudusta: ranta laskee loivasti veteen
      const x = cx - 0.5, y = cy - 0.5, x0 = Math.floor(x), y0 = Math.floor(y);
      let wet = 0;
      for (let q = 0; q < 4; q++) if (cell(x0 + (q & 1), y0 + (q >> 1)) === T.WATER) wet += (q & 1 ? x - x0 : 1 - x + x0) * (q >> 1 ? y - y0 : 1 - y + y0);
      out[v] = (dem.at({ x: (i / f - 0.5) * size, y: (j / f - 0.5) * size }) - min) * this.exag - 1.5 * wet;
    }
    this.f = f;
    this.corner = out;
  }

  /** Maaston korkeus paikallisessa pisteessä (m, liioiteltuna). */
  heightAt(x: number, y: number): number {
    const n = this.f, step = this.size / n;
    if (!n) return 0;
    const fx = Math.min(n - 1e-3, Math.max(0, (x + this.size / 2) / step)), fy = Math.min(n - 1e-3, Math.max(0, (y + this.size / 2) / step));
    const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, m = n + 1, c = this.corner;
    const a = c[j * m + i], b = c[j * m + i + 1], d = c[(j + 1) * m + i], e = c[(j + 1) * m + i + 1];
    return (a * (1 - u) + b * u) * (1 - v) + (d * (1 - u) + e * u) * v;
  }

  private skirt(): THREE.Mesh {
    const n = this.f, step = this.size / n, m = n + 1, h = this.size / 2, pos: number[] = [], idx: number[] = [];
    const edge = (pts: [number, number, number][]) => {
      const base = pos.length / 3;
      for (const [x, y, z] of pts) pos.push(x, y, z, x, -9, z);
      for (let k = 0; k + 1 < pts.length; k++) {
        const a = base + k * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    };
    const at = (i: number, j: number): [number, number, number] => [-h + i * step, this.corner[j * m + i], h - j * step];
    const south: [number, number, number][] = [], north: [number, number, number][] = [], west: [number, number, number][] = [], east: [number, number, number][] = [];
    for (let i = 0; i <= n; i++) { south.push(at(i, 0)); north.push(at(n - i, n)); }
    for (let j = 0; j <= n; j++) { east.push(at(n, j)); west.push(at(0, n - j)); }
    edge(south); edge(east); edge(north); edge(west);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: '#6b5236', side: THREE.DoubleSide }));
  }

  /** Talot kalliopylväinä: jokainen talon ruutu on kuusikulmainen kivipaasi. */
  private addRocks(grid: Grid): void {
    const list: number[] = [];
    grid.cells.forEach((c, i) => { if (c === T.HOUSE) list.push(i); });
    if (!list.length) return;
    // Juuri tumma, laki sammaleinen
    const geo = mergeGeometries([
      ramp(new THREE.CylinderGeometry(0.5, 0.64, 1, 6, 1, true).translate(0, 0.5, 0), '#8d8a92', '#fff6e4'),
      ramp(new THREE.ConeGeometry(0.53, 0.07, 6).translate(0, 1.02, 0), '#b4d860', '#e2f58c'),
    ])!;
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ flatShading: true, vertexColors: true }), list.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color(), shades = ['#b5a898', '#a39a90', '#c0b29c', '#989088', '#ada291'];
    list.forEach((i, k) => {
      const p = grid.center(i), r = hash(i * 3 + 1), w = CELL * (1.08 + hash(i * 5 + 2) * 0.25), hgt = 7 + r * 10;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), hash(i * 7 + 3) * Math.PI);
      m.compose(new THREE.Vector3(p.x, this.heightAt(p.x, p.y) - 1, -p.y), q, new THREE.Vector3(w, hgt, w));
      mesh.setMatrixAt(k, m);
      mesh.setColorAt(k, c.set(shades[Math.floor(hash(i * 11 + 4) * shades.length)]));
    });
    mesh.castShadow = mesh.receiveShadow = true;
    this.world.add(mesh);
  }

  /**
   * Metsät: 1–3 puuta per ruutu, sijainti, koko ja laji vaihtelevat. Puut ovat kevyitä kerrosmuotoja (flora.ts);
   * tietokoneella lähimmät vaihtuvat Kingdoms of Magicin malleihin (updateTrees). Niityillä pensaita ja kukkia, pelloilla paaleja.
   * real = oikeat puut: paikka ja korkeus laserkeilauksesta, laji arvottu (sitä aineisto ei kerro).
   * Ilmakuvan päällä vain metsät, ja puut tummempina kuvan sävyyn.
   */
  private addTrees(grid: Grid, photo: boolean, real: Tree[] | null): void {
    const lots = new Map<string, TreeSpot[]>(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const put = (kind: Plant, x: number, y: number, w: number, h: number, turn: number, color: string, sp: number, fade: number) => {
      const lot = (v: number) => Math.min(PATCHES - 1, Math.max(0, Math.floor((v / this.size + 0.5) * PATCHES)));
      const key = `${kind}|${lot(x)}|${lot(y)}`, tone = (0.86 + hash(Math.round(x * 7 + y * 131) & 0xffff) * 0.28) * (photo ? 0.72 : 1);
      const pos = new THREE.Vector3(x, this.heightAt(x, y) - 0.2, -y);
      const spot = { x: pos.x, z: pos.z, m: new THREE.Matrix4().compose(pos, q.setFromAxisAngle(up, turn), new THREE.Vector3(w, h, w)), sp, fade, color: new THREE.Color(color).multiplyScalar(tone) };
      const list = lots.get(key);
      if (list) list.push(spot); else lots.set(key, [spot]);
    };
    grid.cells.forEach((c, i) => {
      const p = grid.center(i), at = (k: number) => (hash(i * 13 + k) - 0.5) * 0.8 * CELL, turn = hash(i * 31) * 6.28;
      // Ilmakuvassa niityt ja pellot näkyvät sellaisinaan.
      if (photo && c !== T.FOREST) return;
      if (c === T.OPEN) {
        const r = hash(i * 43 + 7), meadow = hash(Math.floor(p.x / 60) * 71 + Math.floor(p.y / 60) * 13 + 5000);
        if (r < 0.1) put('bush', p.x + at(1), p.y + at(2), 2.6 + hash(i * 3) * 2.4, 2.6 + hash(i * 5) * 1.6, turn, hash(i * 9) < 0.5 ? '#7fb045' : '#9cbc4c', -1, 0);
        else if (r < 0.13) put('stone', p.x + at(1), p.y + at(2), 1.6 + hash(i * 3) * 2.6, 2 + hash(i * 5) * 2, turn, '#b9b2a6', -1, 0);
        else if (r < 0.13 + meadow * 0.4) put('flower', p.x + at(1), p.y + at(2), 4.2, 3.2, turn, FLOWERS[Math.floor(meadow * 97) % FLOWERS.length], -1, 0);
        return;
      }
      if (c === T.FIELD) {
        if (hash(i * 47 + 3) < 0.035) put('hay', p.x + at(1), p.y + at(2), 3, 3, turn, '#f0c65a', -1, 0);
        return;
      }
      if (c !== T.FOREST || real) return;
      // Kukin puu omalla kolmanneksellaan ruutua, jotta ne eivät mene päällekkäin.
      for (let k = 0; k < 3; k++) {
        if (k && hash(i * 17 + k * 7 + 9) < (k === 1 ? 0.2 : 0.6)) continue;
        const [ox, oy] = TREE_SLOTS[(k + Math.floor(hash(i * 37) * 3)) % 3];
        const x = p.x + (ox + (hash(i * 13 + k) - 0.5) * 0.4) * CELL, y = p.y + (oy + (hash(i * 19 + k + 5) - 0.5) * 0.4) * CELL;
        let r = hash(i * 29 + k * 3 + 1), sp = 0;
        while (sp < TREES.length - 1 && r > TREES[sp].share) { r -= TREES[sp].share; sp++; }
        const t = TREES[sp], s = hash(i * 23 + k), hgt = t.plant === 'round' ? 7.5 + s * 4 : 8.5 + s * 7;
        put(t.plant, x, y, t.plant === 'round' ? hgt * 1.1 : 8 + s * 3.5, hgt, hash(i * 31 + k) * Math.PI * 2, t.colors[Math.floor(hash(i * 53 + k) * t.colors.length)], sp, hash(i * 41 + k * 11 + 3));
      }
    });
    // Liian monesta puusta jätetään pois matalimmat.
    const cap = this.mobile ? 16000 : 40000, chosen = real && real.length > cap ? [...real].sort((a, b) => b.h - a.h).slice(0, cap) : real;
    chosen?.forEach((t, i) => {
      const c = grid.type(t);
      if (c === T.WATER || c === T.HOUSE || c === T.ROAD || c === T.OUT) return;
      let r = hash(i * 29 + 1), sp = 0;
      while (sp < TREES.length - 1 && r > TREES[sp].share) { r -= TREES[sp].share; sp++; }
      const k = TREES[sp], crown = 2.2 + 0.17 * t.h;
      put(k.plant, t.x, t.y, crown / (k.plant === 'round' ? 0.62 : 0.72) * (k.plant === 'round' ? 1.15 : 1), t.h, hash(i * 31) * Math.PI * 2, k.colors[Math.floor(hash(i * 53) * k.colors.length)], sp, hash(i * 41 + 3));
    });
    this.treeKey = '';
    const shapes = new Map<Plant, THREE.BufferGeometry>();
    for (const [key, spots] of lots) {
      const kind = key.split('|')[0] as Plant;
      let geo = shapes.get(kind);
      if (!geo) { geo = plantGeometry(kind); shapes.set(kind, geo); }
      const mesh = new THREE.InstancedMesh(geo, this.plants, spots.length);
      spots.forEach((t, k) => { mesh.setMatrixAt(k, t.m); mesh.setColorAt(k, t.color); });
      mesh.computeBoundingSphere();
      mesh.castShadow = kind !== 'flower';
      this.patches.push({ mesh, kind, spots });
      this.world.add(mesh);
    }
  }

  /** Kasvit pois rakennuksen alta. */
  private clearPlants(x: number, z: number, r: number): void {
    for (const p of this.patches) {
      const keep = p.spots.filter((t) => Math.hypot(t.x - x, t.z - z) > r);
      if (keep.length === p.spots.length) continue;
      p.spots = keep;
      keep.forEach((t, k) => { p.mesh.setMatrixAt(k, t.m); p.mesh.setColorAt(k, t.color); });
      p.mesh.count = keep.length;
      p.mesh.instanceMatrix.needsUpdate = p.mesh.instanceColor!.needsUpdate = true;
    }
    this.treeKey = '';
  }

  /** Tietokone: lähimmät puut malleina, muut kevyinä. Lasketaan uudelleen vain, kun kamera on siirtynyt selvästi. */
  private updateTrees(): void {
    if (this.mobile || !this.patches.length) return;
    const cam = this.camera.position, step = 25;
    const key = `${Math.round(cam.x / step)}|${Math.round(cam.y / step)}|${Math.round(cam.z / step)}`;
    if (key === this.treeKey) return;
    this.treeKey = key;
    const near0 = 110, near1 = 340, models = TREES.map((t) => model(t.name)), white = new THREE.Color(1, 1, 1);
    for (const p of this.treeParts.values()) p.count = 0;
    for (const patch of this.patches) {
      if (patch.kind !== 'conifer' && patch.kind !== 'round') continue;
      let n = 0;
      for (const t of patch.spots) {
        const d = Math.hypot(t.x - cam.x, t.z - cam.z, cam.y > 0 ? cam.y * 0.5 : 0), mdl = models[t.sp];
        // Vaihtoraja vaihtelee puittain 0,7–1,3 × near1, joten mallimetsä liukenee kevyeen metsään vähitellen.
        if (mdl && d < near1 * (0.7 + 0.6 * t.fade)) {
          const lod = d < near0 ? 0 : 1, name = TREES[t.sp].name, k = `${name}|${lod}`;
          let part = this.treeParts.get(k);
          if (!part) {
            // Varjon heittävät vain lähimmät (tarkat) puut: varjokuva piirtää kaiken uudestaan.
            part = new Part(mdl.lods[lod], this.treeMat(name, mdl), 256, this.scene, lod === 0, true);
            this.treeParts.set(k, part);
          }
          part.add(t.m, white);
        } else {
          patch.mesh.setMatrixAt(n, t.m);
          patch.mesh.setColorAt(n, t.color);
          n++;
        }
      }
      patch.mesh.count = n;
      patch.mesh.instanceMatrix.needsUpdate = true;
      patch.mesh.instanceColor!.needsUpdate = true;
    }
    for (const p of this.treeParts.values()) p.flush();
  }

  private treeMat(name: ModelName, m: Model): THREE.Material {
    const key = `tree|${name}`;
    let mat = this.mats.get(key);
    if (!mat) { mat = new THREE.MeshLambertMaterial({ map: m.tex, side: THREE.DoubleSide }); this.shroud.cover(mat); this.mats.set(key, mat); }
    return mat;
  }

  /** Hahmomallin instanssiosa (malli ja tarkkuus), luodaan ensimmäisellä käytöllä. */
  private modelPart(name: ModelName, lod: number, m: Model): Part {
    const key = `m|${name}|${lod}`;
    let part = this.parts[key];
    if (!part) {
      let mat = this.mats.get(`unit|${name}`);
      if (!mat) { mat = modelMaterial(m); this.mats.set(`unit|${name}`, mat); }
      part = this.parts[key] = new Part(m.lods[lod], mat, 64, this.scene, !this.mobile && lod < 2, true);
    }
    return part;
  }

  private spiritPart(name: ModelName, lod: number, m: Model): Part {
    const key = `s|${name}|${lod}`;
    let part = this.parts[key];
    if (!part) {
      let mat = this.mats.get(`spirit|${name}`);
      if (!mat) { mat = this.floating!.spiritMaterial(m); this.mats.set(`spirit|${name}`, mat); }
      part = this.parts[key] = new Part(m.lods[lod], mat, 64, this.scene, false, true);
      part.order = 2;
    }
    return part;
  }

  private tails(): Part {
    if (!this.parts.tail) {
      const { geo, mat } = this.floating!.tail();
      this.parts.tail = new Part(geo, mat, 128, this.scene, false, true);
      this.parts.tail.order = 1;
    }
    return this.parts.tail;
  }

  private clearWorld(): void {
    for (const o of [...this.world.children]) {
      this.world.remove(o);
      disposeDeep(o);
    }
    const old = this.terrain?.children[0] as THREE.Mesh | undefined;
    this.terrain = null;
    this.occluders = [];
    this.outline = null;
    // Pinnan tekstuurit (ilmakuva, valaistus) vapautuvat materiaalin mukana.
    (old?.material as THREE.Material | undefined)?.dispose();
    for (const p of this.patches) p.mesh.dispose();
    this.patches = [];
    for (const p of this.treeParts.values()) { p.count = 0; p.flush(); }
  }

  // ---------------------------------------------------------------------------------------------
  // Joukot
  // ---------------------------------------------------------------------------------------------

  private makeParts(): void {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    const mk = (name: string, geo: THREE.BufferGeometry, max = MAX_FIGS) => { this.parts[name] = new Part(geo, mat, max, this.scene, !this.mobile); };
    // Jalkamies (1,8 m): A = värillinen tunika, B = jalat, pää ja keihäs.
    mk('footA', mergeGeometries([colored(new THREE.CylinderGeometry(0.19, 0.3, 0.78, 6).translate(0, 0.86, 0), '#ffffff'), colored(new THREE.ConeGeometry(0.17, 0.2, 6).translate(0, 1.6, 0), '#ffffff')])!);
    mk('footB', mergeGeometries([
      colored(new THREE.BoxGeometry(0.2, 0.5, 0.32).translate(0, 0.25, 0), '#4a3b2c'),
      colored(new THREE.SphereGeometry(0.15, 7, 5).translate(0, 1.38, 0), '#f0c8a0'),
      colored(new THREE.BoxGeometry(0.04, 2, 0.04).translate(0.12, 1.05, 0.28), '#9a8f84'),
    ])!);
    // Ratsu: A = ratsastajan tunika ja loimi, B = hevonen ja ratsastajan pää.
    mk('horseA', mergeGeometries([
      colored(new THREE.CylinderGeometry(0.18, 0.26, 0.7, 6).translate(0, 1.75, 0), '#ffffff'),
      colored(new THREE.BoxGeometry(1.1, 0.12, 0.62).translate(0, 1.28, 0), '#ffffff'),
    ])!, 2500);
    const legs = [[-0.5, -0.17], [-0.5, 0.17], [0.5, -0.17], [0.5, 0.17]].map(([x, z]) => colored(new THREE.BoxGeometry(0.12, 0.8, 0.12).translate(x, 0.4, z), '#6b4a2e'));
    mk('horseB', mergeGeometries([
      colored(new THREE.BoxGeometry(1.5, 0.5, 0.48).translate(0, 1.0, 0), '#7a5534'), ...legs,
      colored(new THREE.BoxGeometry(0.5, 0.3, 0.26).rotateZ(-0.8).translate(0.86, 1.38, 0), '#7a5534'),
      colored(new THREE.SphereGeometry(0.14, 7, 5).translate(0, 2.22, 0), '#f0c8a0'),
      colored(new THREE.BoxGeometry(0.04, 0.04, 2.2).rotateY(0.1).translate(0.5, 1.8, 0.3).rotateY(Math.PI / 2), '#9a8f84'),
    ])!, 2500);
    // Katapultti: B = puurunko, pyörät ja varsi, A = pieni lippu.
    const wheels = [[-0.8, -0.65], [-0.8, 0.65], [0.8, -0.65], [0.8, 0.65]].map(([x, z]) => colored(new THREE.CylinderGeometry(0.42, 0.42, 0.14, 10).rotateX(Math.PI / 2).translate(x, 0.42, z), '#3e2c1c'));
    mk('siegeB', mergeGeometries([
      colored(new THREE.BoxGeometry(2.2, 0.35, 1.2).translate(0, 0.75, 0), '#8b6239'), ...wheels,
      colored(new THREE.BoxGeometry(0.18, 1.2, 0.18).translate(0.2, 1.4, 0), '#8b6239'),
      colored(new THREE.BoxGeometry(2.4, 0.14, 0.14).rotateZ(0.6).translate(-0.3, 1.9, 0), '#6d4c2c'),
      colored(new THREE.SphereGeometry(0.3, 6, 4).translate(-1.25, 2.55, 0), '#77736d'),
    ])!, 400);
    mk('siegeA', colored(new THREE.BoxGeometry(0.04, 0.45, 0.6).translate(0.95, 2.05, 0.3), '#ffffff'), 400);
    // Lentäjä (ampiainen; lohikäärme isompana): B = keho ja siivet, A = värijuova.
    mk('flyB', mergeGeometries([
      colored(new THREE.SphereGeometry(0.32, 8, 6).scale(1.6, 0.8, 0.8), '#e3b52b'),
      colored(new THREE.SphereGeometry(0.2, 7, 5).translate(0.55, 0.05, 0), '#3a2f1c'),
      colored(new THREE.BoxGeometry(0.5, 0.02, 1.3).translate(0, 0.25, 0), '#eef4ff'),
    ])!, 2500);
    mk('flyA', colored(new THREE.CylinderGeometry(0.27, 0.27, 0.16, 8).rotateZ(Math.PI / 2).translate(-0.25, 0, 0), '#ffffff'), 2500);
    // Kilpi: ohut levy, väri valtakunnan.
    mk('shield', colored(new THREE.BoxGeometry(0.06, 0.82, 0.62), '#ffffff'));
    // Valtakunnan värinen kiekko mallihahmon jalkoihin (örkeissä ja olennoissa ei ole sinistä kangasta värjättäväksi).
    const discMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.75, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    this.parts.disc = new Part(new THREE.RingGeometry(0.2, 0.36, 14).rotateX(-Math.PI / 2), discMat, MAX_FIGS, this.scene, false);
    // Varjo lentäjille.
    const shadowMat = new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.26, depthWrite: false });
    this.parts.shade = new Part(new THREE.CircleGeometry(0.7, 10).rotateX(-Math.PI / 2), shadowMat, MAX_FIGS, this.scene, false);
  }

  /** Moottorin uusi tilanne: joukot liukuvat uusiin paikkoihin askeleen keston aikana. */
  setSquads(list: SquadSprite[], stepSeconds: number): void {
    const now = performance.now(), seen = new Set<number>(), dur = Math.max(60, stepSeconds * 1000);
    for (const sp of list) {
      seen.add(sp.id);
      let s = this.squads.get(sp.id);
      if (!s) {
        s = { sp, fx: sp.x, fy: sp.y, fhd: sp.hd, tx: sp.x, ty: sp.y, thd: sp.hd, t0: now, dur, x: sp.x, y: sp.y, hd: sp.hd, speed: 0 };
        this.squads.set(sp.id, s);
        continue;
      }
      s.sp = sp;
      const jump = Math.hypot(sp.x - s.x, sp.y - s.y);
      s.fx = jump > SNAP ? sp.x : s.x;
      s.fy = jump > SNAP ? sp.y : s.y;
      s.fhd = s.hd;
      s.tx = sp.x; s.ty = sp.y; s.thd = sp.hd;
      s.speed = jump > SNAP ? 0 : jump / (dur / 1000);
      s.t0 = now; s.dur = dur;
    }
    for (const id of this.squads.keys()) if (!seen.has(id)) {
      this.squads.delete(id);
      const f = this.far.get(id);
      if (f) { this.pieces.remove(f); this.far.delete(id); }
    }
  }

  private drawSquads(now: number, camDist: number): void {
    for (const p of Object.values(this.parts)) p.count = 0;
    const m = new THREE.Matrix4(), sm = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const pos = new THREE.Vector3(), scl = new THREE.Vector3(), team = new THREE.Color(), tint = new THREE.Color(), white = new THREE.Color(1, 1, 1);
    const t = now / 1000, showIcons = camDist > NEAR_ICONS, small = camDist < FAR;
    const air = this.floating?.on ? this.floating : null, bannered = new Set<number>();
    for (const [id, s] of this.squads) {
      const k = Math.min(1, (now - s.t0) / s.dur);
      s.x = s.fx + (s.tx - s.fx) * k;
      s.y = s.fy + (s.ty - s.fy) * k;
      s.hd = lerpAngle(s.fhd, s.thd, Math.min(1, k * 1.6));
      if (k >= 1) s.speed = 0;
      const away = this.ar ? Math.hypot(s.x - this.camera.position.x, s.y + this.camera.position.z) : 0, near = this.ar ? arScale(away) : 1;
      const sp = s.sp, boss = sp.kind === 'commander', kind = sp.mounted ? 'knight' : sp.kind, look = LOOKS[kind], body = BODY[kind];
      const count = drawnCount(kind, sp.n, sp.max);
      team.set(sp.color);
      if (sp.selected) team.lerp(white, 0.4);
      tint.set(TINT[kind] ?? '#ffffff');
      const slots = this.slots(sp.formation, count), gap = SPACING * look.spacing * near;
      const F = { x: Math.cos(s.hd), y: Math.sin(s.hd) }, R = { x: Math.sin(s.hd), y: -Math.cos(s.hd) };
      const size = FIG * look.size * (EXTRA[kind] ?? 1) * near * (sp.boss !== undefined ? BOSS_SIZE : 1), fly = FLY_HEIGHT[kind] ?? 0, hover = !!air && !fly, lift = fly || (hover ? spiritLift(size) : 0);
      q.setFromAxisAngle(up, s.hd);
      // Valmis malli, jos se on latautunut. Tarkkuus kameran etäisyyden mukaan; puhelimella aina kevyempi.
      const um = UNIT_MODEL[kind], mdl = um ? model(um.name) : null;
      let part: Part | null = null;
      if (mdl && um) {
        const d = this.camera.position.distanceTo(pos.set(s.x, this.heightAt(s.x, s.y) + lift, -s.y));
        const lod = this.mobile ? (d < 160 ? 1 : 2) : d < 150 ? 0 : d < 500 ? 1 : 2;
        part = hover ? this.spiritPart(um.name, lod, mdl) : this.modelPart(um.name, lod, mdl);
      }
      for (let i = 0; i < count; i++) {
        const f = slots[i * 3], r = slots[i * 3 + 1], code = slots[i * 3 + 2], ph = hash(id * 31 + i) * 6.28;
        let x = s.x + (F.x * f + R.x * r) * gap, y = s.y + (F.y * f + R.y * r) * gap, bob = 0;
        if (sp.fighting) { const l = Math.sin(t * 9 + ph) * 0.35 * FIG; x += F.x * l; y += F.y * l; }
        else if (s.speed > 0.3 && !hover) bob = Math.abs(Math.sin(t * look.stride * 3.2 + ph)) * 0.12 * size;
        if (hover) { const d = drift(t, ph); x += d.x; y += d.y; bob = d.up; }
        if (this.ar && Math.hypot(x - this.camera.position.x, y + this.camera.position.z) < AR_CLEAR) continue;
        const ground = this.heightAt(x, y);
        pos.set(x, ground + bob + (hover ? lift : lift ? lift + Math.sin(t * 2 + ph) * 1.2 : 0), -y);
        scl.setScalar(size);
        m.compose(pos, q, scl);
        if (part && um) {
          part.add(m.compose(pos, q, scl.setScalar(size * um.h)), team);
          if (hover) {
            pos.y += size * um.h * 0.42;
            this.tails().add(m.compose(pos, q, scl.set(size * (body === 'foot' ? 1 : 2), size * um.h * 0.75, size)), team);
          } else if (air) {
            // Varjo maassa paljastaisi paikannuksen heiton
          } else if (lift) {
            pos.set(x, ground + 0.15, -y);
            this.parts.shade.add(m.compose(pos, q, scl.setScalar(size * (kind === 'dragon' || kind === 'drake' ? 1.2 : 0.9))), white);
          } else {
            pos.y = ground + 0.12;
            this.parts.disc.add(m.compose(pos, q, scl.setScalar(size * (body === 'foot' ? 1 : 1.6))), team);
            // Puhelimella hahmot eivät ole varjokuvassa: läikkä jalkojen juuressa
            if (this.mobile) this.parts.shade.add(m.compose(pos, q, scl.setScalar(size * (body === 'foot' ? 0.75 : 1.3))), white);
          }
        } else if (body === 'foot') {
          this.parts.footA.add(m, team);
          this.parts.footB.add(m, tint);
          if (look.shield && code) this.parts.shield.add(sm.multiplyMatrices(m, SHIELD[code] ?? SHIELD[SH_SIDE]), team);
        } else if (body === 'horse') {
          this.parts.horseA.add(m, team);
          this.parts.horseB.add(m, tint);
        } else if (body === 'siege') {
          this.parts.siegeB.add(m, white);
          this.parts.siegeA.add(m, team);
        } else {
          this.parts.flyB.add(m, tint);
          this.parts.flyA.add(m, team);
          if (air) continue;
          pos.set(x, ground + 0.15, -y);
          scl.setScalar(size * (kind === 'dragon' || kind === 'drake' ? 1.2 : 0.9));
          this.parts.shade.add(m.compose(pos, q, scl), white);
        }
      }
      // Joukot erottuvat kuvakkeina aina, paitsi aivan läheltä katsottuna; komentaja aina.
      const banner = hover && !boss && sp.boss === undefined;
      if (banner && away > 7) {
        const big = Math.max(1.7 * near * FIG, away / 26);
        pos.set(s.x, this.heightAt(s.x, s.y) + lift + size * 2.3 + big * 1.5 + drift(t, id).up, -s.y);
        air!.banner(id, `${sp.icon}|${sp.color}|${sp.selected ? 1 : 0}`, sp.selected ? `#${team.getHexString()}` : sp.color, () => iconCanvas(sp.icon, sp.color, !!sp.selected), pos, big, this.camera.position);
        bannered.add(id);
      }
      const wantIcon = banner ? false : this.ar ? away > 12 : showIcons || boss || sp.boss !== undefined;
      const life = sp.boss === undefined ? -1 : Math.ceil(sp.boss * 16);
      let icon = this.far.get(id);
      if (wantIcon) {
        if (!icon) {
          icon = new THREE.Sprite(this.spriteMat(`sq|${sp.icon}|${sp.color}|${boss ? 1 : 0}`, () => iconCanvas(sp.icon, sp.color, boss)));
          icon.renderOrder = 10;
          icon.center.set(0.5, 0);
          this.far.set(id, icon);
          this.pieces.add(icon);
        }
        // Aallon pomo: iso merkki, jonka alla on kuntopalkki.
        if (life >= 0) icon.material = this.spriteMat(`boss|${sp.icon}|${life}`, () => buildingLabel(null, sp.icon, WAVE_COLOR, false, life / 16, life / 16, 0));
        const sz = (life >= 0 ? 0.075 : boss ? 0.055 : 0.032) * (small ? 0.8 : 1);
        icon.scale.set(sz, life >= 0 ? sz * 1.25 : sz, 1);
        // Kuvake puiden latvojen yläpuolelle, ettei se näytä uppoavan metsään.
        // Linnassaan oleva komentaja näkyy linnan huipulla, jotta merkki ei peitä linnaa.
        const home = boss && !air ? [...this.buildings.values()].find((v) => v.type === 'castle' && Math.hypot(v.group.position.x - s.x, -v.group.position.z - s.y) < 24) : null;
        icon.position.set(s.x, this.heightAt(s.x, s.y) + (lift || 0) + (home ? home.height * home.up + 3 : this.ar ? size * 2.2 : Math.max(size * 2.4, 14)), -s.y);
        icon.visible = true;
      } else if (icon) icon.visible = false;
    }
    for (const p of Object.values(this.parts)) p.flush();
    air?.keepBanners(bannered);
  }

  private slots(form: SquadSprite['formation'], count: number): Float32Array {
    const key = `${form}|${count}`;
    let s = this.slotCache.get(key);
    if (!s) { s = formationSlots(form, count); this.slotCache.set(key, s); }
    return s;
  }

  /** Lähin joukko näytön pisteessä (moottorin id), tai null. */
  hitSquad(at: Pt, maxPx = 26): number | null {
    let best: number | null = null, bd = maxPx;
    for (const [id, s] of this.squads) {
      const p = this.project({ x: s.x, y: s.y }, (FLY_HEIGHT[s.sp.kind] ?? (this.floating?.on ? 1.5 : 0)) + 2);
      if (!p) continue;
      const d = Math.hypot(p.x - at.x, p.y - at.y);
      if (d < bd) { bd = d; best = id; }
    }
    return best;
  }

  // ---------------------------------------------------------------------------------------------
  // Rakennukset, kohteet, alueet
  // ---------------------------------------------------------------------------------------------

  /** Rakennukset, kohteet ja renkaat moottorin tilasta (noin 4 kertaa sekunnissa riittää). */
  sync(g: Game, o: Sync): void {
    const s = g.s, seen = new Set<number>();
    for (const b of s.buildings) {
      if (o.shown && !o.shown(b)) continue;
      seen.add(b.id);
      const d = BUILDINGS[b.type], color = b.side >= 0 ? g.f(b.side).color : MONSTER_COLOR;
      const hp = Math.max(0, b.hp / g.maxHpOf(b)), wip = b.left > 0, prog = wip ? Math.max(0, 1 - b.left / d.time) : hp;
      const lvl = b.type === 'castle' ? g.f(b.side).castleLevel : b.lvl;
      let v = this.buildings.get(b.id);
      if (!v) {
        const { group, height } = buildingModel(b.type, color, (c) => this.masonry(c)), big = this.ar && b.type === 'castle' ? AR_CASTLE : SCALE[b.type] ?? 1.3;
        group.scale.setScalar(big);
        group.position.set(b.x, this.heightAt(b.x, b.y), -b.y);
        group.rotation.y = hash(b.id * 7) * 0.6 - 0.3;
        group.traverse((ch) => { ch.castShadow = ch.receiveShadow = true; });
        const label = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: this.ar, depthWrite: false, transparent: true, sizeAttenuation: false }));
        label.center.set(0.5, 0);
        label.renderOrder = 11;
        this.pieces.add(group, label);
        v = { group, label, key: '', type: b.type, height: height * big, modeled: false, up: 1, placed: false, deck: 0 };
        this.buildings.set(b.id, v);
        this.clearPlants(b.x, -b.y, b.type === 'castle' ? 25 : 9);
      }
      const key = `${Math.round(prog * 30)}|${wip ? 1 : 0}|${lvl}|${hp < 0.995 ? 1 : 0}`;
      if (v.key !== key) {
        v.key = key;
        if (!v.modeled) this.modelBuilding(v, color);
        // Keskeneräinen nousee maasta valmiin kokoisena
        const up = wip ? 0.3 + 0.7 * prog : 1;
        if (up !== v.up || !v.placed) this.stale = true;
        v.up = up;
        v.placed = true;
        v.group.position.y = this.heightAt(b.x, b.y) - v.height * (1 - v.up);
        const mat = v.label.material as THREE.SpriteMaterial;
        mat.map?.dispose();
        mat.map = new THREE.CanvasTexture(buildingLabel(BUILDING_ICON[b.type], d.icon, color, wip, prog, hp < 0.995 || wip ? prog : -1, lvl));
        mat.map.colorSpace = THREE.SRGBColorSpace;
        mat.needsUpdate = true;
        const sz = b.type === 'castle' ? 0.044 : 0.034;
        v.label.scale.set(sz, sz * 1.25, 1);
      }
      v.label.position.set(b.x, v.group.position.y + v.height + 5, -b.y);
      // Linnan tunnistaa ilman merkkiä: se näkyy vain rakennettaessa tai vaurioituneena, komentajan merkin yläpuolella
      if (b.type === 'castle') {
        const boss = b.side >= 0 ? g.f(b.side).commander : null, close = !!boss && !boss.down && Math.hypot(boss.x - b.x, boss.y - b.y) < 24;
        v.label.visible = wip || hp < 0.995;
        v.label.center.y = close ? -0.95 : 0;
      }
    }
    for (const [id, v] of this.buildings) if (!seen.has(id)) {
      this.pieces.remove(v.group, v.label);
      (v.label.material as THREE.SpriteMaterial).map?.dispose();
      this.buildings.delete(id);
      this.stale = true;
      this.puff({ x: v.group.position.x, y: -v.group.position.z }, '#7d6b58', 14);
    }
    for (const site of s.sites) this.site(g, site);
    this.syncGates(s.waves?.gates ?? []);
    const near = shownPlaces(g, o.fid), ids = new Set(near.map((p) => p.id));
    for (const [id, v] of this.places) if (!ids.has(id)) this.dropPlace(id, v.label);
    for (const p of near) this.place(g, p, o.fid);
    this.syncRings(g, o);
    this.syncFlags(o.fid !== null ? g.f(o.fid).orders : null);
    const f = o.fid !== null ? g.f(o.fid) : null;
    this.syncGoal(f && !f.commander.down ? o.goal ?? null : null, f?.commander ?? null, f?.color ?? '#ffd91a', o.route);
  }

  private readonly gates = new Map<number, GateView>();

  /** Aaltojen portaalit: uusi repeää auki, tyhjentynyt katoaa. */
  private syncGates(list: { id: number; x: number; y: number }[]): void {
    for (const q of list) {
      if (this.gates.has(q.id)) continue;
      const group = new THREE.Group(), swirls: THREE.Object3D[] = [];
      const lit = (color: string, opacity: number) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
      const rim = new THREE.Mesh(new THREE.TorusGeometry(11, 1.1, 8, 40), new THREE.MeshBasicMaterial({ color: '#4a0d63' }));
      const face = new THREE.Mesh(new THREE.CircleGeometry(10.6, 40), new THREE.MeshBasicMaterial({ color: '#1b0526', transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
      group.add(rim, face);
      // Pyörre: kaaria sisäkkäin, eri nopeuksilla.
      for (let k = 0; k < 4; k++) {
        const arc = new THREE.Mesh(new THREE.TorusGeometry(9.4 - k * 2.2, 0.55, 6, 28, Math.PI * (1.5 - k * 0.15)), lit(k % 2 ? '#f0a8ff' : '#b13cf0', 0.9));
        arc.position.z = 0.3;
        group.add(arc);
        swirls.push(arc);
      }
      for (const m of group.children) m.position.y = 11;
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(3, 9, 150, 16, 1, true).translate(0, 75, 0), lit('#a21caf', 0.22));
      const pool = new THREE.Mesh(new THREE.RingGeometry(9, 15, 40).rotateX(-Math.PI / 2).translate(0, 0.6, 0), lit('#d946ef', 0.7));
      group.add(beam, pool);
      group.position.set(q.x, this.heightAt(q.x, q.y), -q.y);
      this.clearPlants(q.x, -q.y, 13);
      this.pieces.add(group);
      this.gates.set(q.id, { group, swirls, born: performance.now() });
    }
    for (const [id, v] of this.gates) if (!list.some((q) => q.id === id)) this.dropGate(id, v);
  }

  private dropGate(id: number, v: GateView): void {
    this.pieces.remove(v.group);
    disposeDeep(v.group);
    this.gates.delete(id);
  }

  /** Kylä, kaupungintalo ja pääkaupunki Kingdoms of Magicin kaupungintalomalleina (katot valtakunnan värissä). */
  private modelBuilding(v: BuildingView, color: string): void {
    const h = HALLS[v.type], m = h ? model(h.name) : null;
    if (!h || !m) return;
    const key = `hall|${h.name}|${color}`;
    let mat = this.mats.get(key);
    if (!mat) { mat = modelMaterial(m, color); this.mats.set(key, mat); }
    for (const ch of [...v.group.children]) { v.group.remove(ch); disposeDeep(ch); }
    const mesh = new THREE.Mesh(m.lods[this.mobile ? 1 : 0], mat);
    mesh.scale.setScalar(h.h);
    mesh.castShadow = mesh.receiveShadow = true;
    v.group.add(mesh);
    v.group.scale.setScalar(1);
    v.height = h.h;
    v.placed = false;
    v.modeled = true;
    v.group.userData = {};
  }

  /** Komentajan kävelykohde: kruunumerkki, rengas maassa ja katkoviiva komentajasta (eri kuin joukkojen 📍). */
  private syncGoal(p: Vec2 | null, from: Vec2 | null, color: string, route?: Vec2[]): void {
    if (this.goalLine) { this.pieces.remove(this.goalLine); disposeDeep(this.goalLine); this.goalLine = null; }
    if (!p || !from) { if (this.goal) this.goal.visible = false; return; }
    if (!this.goal) {
      this.goal = new THREE.Group();
      const s = new THREE.Sprite(this.spriteMat(`goal|${color}`, () => goalCanvas(color)));
      s.center.set(0.5, 0);
      s.scale.set(0.05, 0.05, 1);
      s.renderOrder = 12;
      const ring = new THREE.Mesh(new THREE.RingGeometry(2.6, 3.6, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffd91a', transparent: true, opacity: 0.9, depthWrite: false }));
      ring.position.y = 0.6;
      this.goal.add(s, ring);
      this.pieces.add(this.goal);
    }
    this.goal.visible = true;
    this.goal.position.set(p.x, this.heightAt(p.x, p.y), -p.y);
    const pts: THREE.Vector3[] = [];
    let a = from;
    for (const b of route ?? [p]) {
      const n = Math.max(2, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 6));
      for (let k = pts.length ? 1 : 0; k <= n; k++) {
        const x = a.x + ((b.x - a.x) * k) / n, y = a.y + ((b.y - a.y) * k) / n;
        pts.push(new THREE.Vector3(x, this.heightAt(x, y) + 0.8, -y));
      }
      a = b;
    }
    this.goalLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: '#ffd91a', dashSize: 2, gapSize: 3 }));
    this.goalLine.computeLineDistances();
    this.pieces.add(this.goalLine);
  }

  /** Fantasiarakennuksen merkki katon yläpuolella. */
  private place(g: Game, p: Place, fid: number | null): void {
    const { color, share, wait } = placeState(g, fid, p), key = `${color}|${Math.round(share * 12)}|${wait > 0 ? 1 : 0}`;
    let v = this.places.get(p.id);
    if (!v) {
      const label = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: this.ar, depthWrite: false, transparent: true, sizeAttenuation: false }));
      label.center.set(0.5, 0);
      label.renderOrder = 10;
      label.scale.set(0.04, 0.04, 1);
      // Kameranäkymässä merkki on heti katon yläpuolella, jotta se kuuluu selvästi rakennukseen.
      const house = this.landmarks.findIndex((l) => Math.hypot(l.x - p.x, l.y - p.y) < 4), roof = this.landmarks[house]?.top;
      label.position.set(p.x, roof !== undefined ? roof + 1.5 : this.heightAt(p.x, p.y) + 12 + Math.min(10, p.w), -p.y);
      this.pieces.add(label);
      v = { label, key: '', y: label.position.y, house };
      this.places.set(p.id, v);
    }
    if (v.key === key) return;
    v.key = key;
    const mat = v.label.material;
    mat.map?.dispose();
    mat.map = new THREE.CanvasTexture(placeLabel(PLACES[p.kind].icon, color || '#d8c59a', share));
    mat.map.colorSpace = THREE.SRGBColorSpace;
    mat.opacity = wait > 0 ? 0.45 : 1;
    mat.needsUpdate = true;
  }
  private dropPlace(id: number, label: THREE.Sprite): void {
    this.pieces.remove(label);
    label.material.map?.dispose();
    label.material.dispose();
    this.places.delete(id);
  }

  private site(g: Game, site: Game['s']['sites'][number]): void {
    let v = this.sites.get(site.id);
    const owner = site.owner >= 0 ? g.f(site.owner).color : '#d8c59a';
    const guards = g.s.units.reduce((n, u) => n + (u.guard === site.id ? 1 : 0), 0);
    if (!v) {
      const group = new THREE.Group();
      let spin: THREE.Object3D | null = null, tower: ObeliskModel | undefined;
      if (site.kind === 'obelisk') {
        tower = obeliskModel();
        group.add(tower.group);
      } else if (site.kind === 'mana') {
        spin = new THREE.Mesh(new THREE.OctahedronGeometry(2.6), new THREE.MeshStandardMaterial({ color: '#7fb4ff', emissive: '#3a66ff', emissiveIntensity: 0.8, roughness: 0.2, flatShading: true }));
        spin.position.y = 5;
        spin.scale.y = 1.6;
        group.add(spin, new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.4, 1.2, 8), this.lambert('#8e8a83')));
      } else if (site.kind === 'gold') {
        for (let k = 0; k < 5; k++) {
          const r = new THREE.Mesh(new THREE.DodecahedronGeometry(1.4 + hash(site.id * 5 + k)), new THREE.MeshStandardMaterial({ color: '#e0b43a', metalness: 0.6, roughness: 0.35, flatShading: true }));
          r.position.set(Math.cos(k * 1.3) * 2.4, 0.8, Math.sin(k * 1.3) * 2.4);
          group.add(r);
        }
      } else if (site.kind === 'horse') {
        const wood = this.lambert('#8a5a2e');
        for (let k = 0; k < 10; k++) {   // laitumen aita, portti etelään
          const a = (k / 10) * Math.PI * 2, x = Math.cos(a) * 5.5, z = Math.sin(a) * 5.5;
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.4, 2.2, 0.4), wood);
          post.position.set(x, 1.1, z);
          group.add(post);
          if (k === 2) continue;
          const b = ((k + 0.5) / 10) * Math.PI * 2;
          for (const y of [0.9, 1.7]) {
            const rail = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.22, 0.18), wood);
            rail.position.set(Math.cos(b) * 5.23, y, Math.sin(b) * 5.23);
            rail.rotation.y = -b - Math.PI / 2;
            group.add(rail);
          }
        }
        const hay = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1.8, 10).rotateZ(Math.PI / 2), this.lambert('#d9b85a'));
        hay.position.y = 1;
        group.add(hay);
      } else {
        const chest = new THREE.Group();
        chest.add(new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.8, 2.2).translate(0, 0.9, 0), this.lambert('#7a4b25')));
        chest.add(new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 3.2, 10, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).translate(0, 1.8, 0), this.lambert('#d4a531')));
        group.add(chest);
        spin = chest;
      }
      const ring = new THREE.Mesh(new THREE.TorusGeometry(tower ? 9 : 7, 0.45, 6, 32).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: owner }));
      ring.position.y = 0.4;
      group.add(ring);
      group.position.set(site.x, this.heightAt(site.x, site.y), -site.y);
      group.traverse((ch) => { ch.castShadow = true; });
      let reach: THREE.Object3D | undefined;
      if (tower) {   // hallinnan raja maaston pinnassa
        reach = this.ring(site, RULES.goal.reach, '#ffe39a', 0.8, true);
        reach.position.copy(group.position).negate();
        group.add(reach);
      }
      const label = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: this.ar, depthWrite: false, transparent: true, sizeAttenuation: false }));
      label.center.set(0.5, 0);
      label.renderOrder = 11;
      label.position.set(site.x, group.position.y + (tower ? OBELISK_HEIGHT + 3 : 11), -site.y);
      this.pieces.add(group, label);
      v = { group, label, ring, key: '', spin, tower, deck: 0, labelY: label.position.y, reach, reachY: reach?.position.y };
      this.sites.set(site.id, v);
    }
    const key = `${owner}|${guards}|${site.taken ? 1 : 0}${site.awake ? 1 : 0}${site.contested ? 1 : 0}`;
    if (v.key === key) return;
    v.key = key;
    (v.ring.material as THREE.MeshBasicMaterial).color.set(owner);
    v.tower?.light(site.awake ? (site.owner >= 0 ? owner : '#ffe39a') : null);
    if (site.taken && site.kind === 'treasure' && v.spin) v.spin.visible = false;
    const mat = v.label.material as THREE.SpriteMaterial;
    mat.map?.dispose();
    mat.map = new THREE.CanvasTexture(siteLabel(SITES[site.kind].icon, site.contested ? '⚔️' : v.tower && !site.awake ? '💤' : guards && !site.taken ? `⚔️${guards}` : '', site.taken));
    mat.map.colorSpace = THREE.SRGBColorSpace;
    mat.needsUpdate = true;
    v.label.scale.set(0.042, 0.0525, 1);
  }

  private syncRings(g: Game, o: Sync): void {
    const list = g.s.buildings.filter((b) => (b.type === 'castle' || b.type === 'village') && (o.fid === null || b.side === o.fid));
    const zones = o.fid === null ? [] : list.map((b) => [b, g.zoneOf(b)] as const).filter(([, r]) => r > 0);
    const key = `${o.placing ? 1 : 0}|` + list.map((b) => b.id).join(',') + '|' + zones.map(([b, r]) => `${b.id}:${r}`).join(',');
    if (key !== this.ringKey) {
      this.ringKey = key;
      for (const r of [...this.rings.children]) { this.rings.remove(r); disposeDeep(r); }
      for (const b of list) this.rings.add(this.ring(b, RULES.territory, g.f(b.side).color, o.placing ? 0.9 : 0.4));
      for (const [b, r] of zones) this.rings.add(this.ring(b, r, '#fff3c4', o.placing ? 0.95 : 0.6));
    }
    const f = o.fid !== null ? g.f(o.fid) : null;
    const show = (cur: THREE.Mesh | null, r: number, color: string): THREE.Mesh | null => {
      if (cur) { this.pieces.remove(cur); disposeDeep(cur); }
      if (!f || r <= 0) return null;
      const line = this.ring(f.commander, r, color, 0.9, true);
      this.pieces.add(line);
      return line;
    };
    this.range = show(this.range, f && o.showRange && !f.commander.down && g.s.phase !== 'over' ? g.buildRange(f.id) : 0, '#ffd91a');
    this.spell = show(this.spell, o.spellRange, '#c77dff');
    // 📯 Alueet, joilla käsky kuuluu heti.
    const voice = o.voice ?? [], vKey = voice.map((v) => `${Math.round(v.x)},${Math.round(v.y)},${v.r}`).join('|');
    if (vKey !== this.voiceKey) {
      this.voiceKey = vKey;
      for (const r of this.voices) { this.pieces.remove(r); disposeDeep(r); }
      this.voices = voice.map((v) => this.ring(v, v.r, '#4fd1ff', 0.95));
      if (this.voices.length) this.pieces.add(...this.voices);
    }
    // 👁️ Näköraja: yhtenäinen = nyt, katkoviiva = seuraavalla tähystyksen tasolla.
    const sight = o.sight ?? [], sKey = sight.map((e) => `${e.kind}${Math.round(e.sight.x)},${Math.round(e.sight.y)},${e.sight.r}`).join('|');
    if (sKey !== this.sightKey) {
      this.sightKey = sKey;
      for (const r of this.sights) { this.pieces.remove(r); disposeDeep(r); }
      this.sights = sight.map((e) => this.ribbon(sightEdge(e.sight), '#ffffff', e.kind === 'now' ? 0.9 : 0.75, e.kind === 'now' ? 1 : 0.8, e.kind !== 'now'));
      if (this.sights.length) this.pieces.add(...this.sights);
    }
  }

  /** Näköpisteet, joiden ulkopuolinen alue tummuu, tai null = kaikki näkyy. outline = alueen reuna. */
  setFog(eyes: Eye[] | null, outline: Vec2[]): void {
    this.shroud.set(eyes, outline);
  }

  /** Maaston myötäinen rengas nauhana (viivat ovat WebGL:ssä aina yhden pikselin levyisiä). dashes = katkoviiva. */
  private ring(c: Vec2, r: number, color: string, opacity: number, dashes = false): THREE.Mesh {
    const n = dashes ? 96 : 72, w = dashes ? 0.7 : 0.5, pos: number[] = [], idx: number[] = [];
    for (let k = 0; k <= n; k++) {
      const a = (k / n) * Math.PI * 2;
      for (const q of [r - w, r + w]) {
        const x = c.x + Math.cos(a) * q, y = c.y + Math.sin(a) * q;
        pos.push(x, this.heightAt(x, y) + 0.9, -y);
      }
      if (k < n && !(dashes && k % 3 === 2)) idx.push(2 * k, 2 * k + 1, 2 * k + 2, 2 * k + 1, 2 * k + 3, 2 * k + 2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    return new THREE.Mesh(geo, this.lineMat(color, opacity));
  }

  /** Suljettu viiva maaston myötäisenä nauhana, w = puolikas leveys (m). Tiheät pisteet, jotta viiva ei painu mäkien sisään. */
  private ribbon(line: Vec2[], color: string, opacity: number, w: number, dashes: boolean): THREE.Mesh {
    const pos: number[] = [], idx: number[] = [];
    let run = 0;
    line.forEach((a, i) => {
      const b = line[(i + 1) % line.length], len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 0.1) return;
      const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len, n = Math.ceil(len / 6);
      for (let k = 0; k < n; k++, run++) {
        if (dashes && run % 3 === 2) continue;
        const base = pos.length / 3;
        // Palat hieman päällekkäin, jotta kulmiin ei jää rakoja.
        for (const t of [(k / n) * len - w * 0.5, ((k + 1) / n) * len + w * 0.5]) for (const q of [-w, w]) {
          const x = a.x + ux * t - uy * q, y = a.y + uy * t + ux * q;
          pos.push(x, this.heightAt(x, y) + 1, -y);
        }
        idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    return new THREE.Mesh(geo, this.lineMat(color, opacity));
  }

  private lineMat(color: string, opacity: number): THREE.Material {
    const key = `ring|${color}|${opacity}`;
    let mat = this.mats.get(key);
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 });
      this.mats.set(key, mat);
    }
    return mat;
  }

  private syncFlags(orders: Record<string, Order> | null): void {
    const want = new Map<string, Vec2>();
    if (orders) for (const o of Object.values(orders)) if (o.type === 'move') want.set(`${Math.round(o.x)},${Math.round(o.y)}`, o);
    for (const [k, f] of this.flags) if (!want.has(k)) { this.pieces.remove(f); this.flags.delete(k); }
    for (const [k, p] of want) {
      if (this.flags.has(k)) continue;
      const s = new THREE.Sprite(this.spriteMat('flag', () => emojiCanvas('📍')));
      s.center.set(0.5, 0);
      s.scale.set(0.05, 0.05, 1);
      s.renderOrder = 12;
      s.position.set(p.x, this.heightAt(p.x, p.y), -p.y);
      this.flags.set(k, s);
      this.pieces.add(s);
    }
  }

  /** Rakennuksen haamu kursorin kohdalla (null = pois). */
  setGhost(type: BuildingType | null, p: Vec2 | null, ok: boolean): void {
    if (!type || !p) {
      if (this.ghost) { this.pieces.remove(this.ghost.group); disposeDeep(this.ghost.group); this.ghost = null; }
      return;
    }
    if (!this.ghost || this.ghost.type !== type || this.ghost.ok !== ok) {
      this.setGhost(null, null, ok);
      const mat = new THREE.MeshLambertMaterial({ color: ok ? '#4ade80' : '#f87171', transparent: true, opacity: 0.55, depthWrite: false });
      const { group } = buildingModel(type, ok ? '#4ade80' : '#f87171', () => mat);
      this.ghost = { group, type, ok };
      this.pieces.add(group);
    }
    this.ghost.group.position.set(p.x, this.heightAt(p.x, p.y), -p.y);
  }

  /** Pelaajan paikka ennen linnaa (komentajaa ei vielä ole joukkojen joukossa). */
  setPlayer(p: Vec2 | null): void {
    if (!p) { if (this.player) this.player.visible = false; return; }
    if (!this.player) {
      this.player = new THREE.Sprite(this.spriteMat('player', () => emojiCanvas('🧍')));
      this.player.center.set(0.5, 0);
      this.player.scale.set(0.07, 0.07, 1);
      this.player.renderOrder = 12;
      this.pieces.add(this.player);
    }
    this.player.visible = true;
    this.player.position.set(p.x, this.heightAt(p.x, p.y), -p.y);
  }

  /** Kaikki pelin kappaleet pois (uusi peli); maasto jää. */
  clearPieces(): void {
    for (const v of this.buildings.values()) { this.pieces.remove(v.group, v.label); (v.label.material as THREE.SpriteMaterial).map?.dispose(); }
    for (const v of this.sites.values()) { this.pieces.remove(v.group, v.label); (v.label.material as THREE.SpriteMaterial).map?.dispose(); disposeDeep(v.group); }
    for (const [id, v] of this.gates) this.dropGate(id, v);
    for (const f of this.flags.values()) this.pieces.remove(f);
    for (const f of this.far.values()) this.pieces.remove(f);
    for (const r of [...this.rings.children]) { this.rings.remove(r); disposeDeep(r); }
    for (const e of this.effects) this.fxGroup.remove(e.obj);
    for (const [id, v] of this.places) this.dropPlace(id, v.label);
    this.buildings.clear(); this.sites.clear(); this.flags.clear(); this.far.clear(); this.squads.clear();
    this.effects = [];
    this.ringKey = '';
    for (const r of this.voices) { this.pieces.remove(r); disposeDeep(r); }
    this.voices = [];
    this.voiceKey = '';
    for (const r of this.sights) { this.pieces.remove(r); disposeDeep(r); }
    this.sights = [];
    this.sightKey = '';
    this.range = this.spell = null;
    this.syncGoal(null, null, '');
    this.setGhost(null, null, false);
  }

  /** Mistä ääniä kuunnellaan: katsottu kohta ja kuuloetäisyys kameran etäisyyden mukaan. */
  listener(): { p: Vec2; r: number } {
    const t = this.controls.target, d = this.camera.position.distanceTo(t);
    return { p: { x: t.x, y: -t.z }, r: Math.max(120, Math.min(900, d * 0.9)) };
  }

  // ---------------------------------------------------------------------------------------------
  // Efektit
  // ---------------------------------------------------------------------------------------------

  pushFx(list: Fx[]): void {
    for (const e of list) {
      if (e.kind === 'shot' && e.from) this.shot(e);
      else if (e.kind === 'hit' && e.big) this.flash(e, '#ffcf6b', 7);
      else if (e.kind === 'die') this.puff(e, '#6e655b', 8);
      else if (e.kind === 'spell') this.spellFx(e);
      else if (e.kind === 'build') this.puff(e, '#b9a27f', 10);
      else if (e.kind === 'gate' || e.kind === 'roar' || (e.kind === 'elim' && e.side < 0)) this.shock(e);
      else if (e.kind === 'capture' || e.kind === 'level' || e.kind === 'treasure') this.flash(e, e.color ?? '#ffe066', 9);
    }
    if (this.effects.length > 400) for (const fx of this.effects.splice(0, this.effects.length - 400)) { this.fxGroup.remove(fx.obj); }
  }

  /** Kuinka korkealla maasta kohta p:n osumat näkyvät (m): leijuvan rakennuksen taistelu käydään saarella. */
  private deckAt(p: Vec2): number {
    if (this.floating?.on) for (const v of [...this.buildings.values(), ...this.sites.values()]) {
      if (Math.hypot(v.group.position.x - p.x, -v.group.position.z - p.y) < 6) return v.deck;
    }
    return 0;
  }

  private shot(e: Fx): void {
    const from = e.from!, dist = Math.hypot(e.x - from.x, e.y - from.y), dur = Math.max(0.15, flightTime(e.weapon, dist)) * 1000;
    const boulder = e.weapon === 'boulder', magic = e.weapon === 'magic' || e.weapon === 'fire';
    const color = e.weapon === 'fire' ? '#ff7a1a' : magic ? e.color ?? '#c77dff' : boulder ? '#77736d' : '#3b2f22';
    const geo = boulder ? SPHERE : magic ? SPHERE : ARROW;
    const obj = new THREE.Mesh(geo, magic ? this.basic(color) : this.lambert(color));
    const air = e.flyer ? (FLY_HEIGHT[e.flyer] ?? 0) : 0, big = e.flyer === 'dragon' || e.flyer === 'drake';
    obj.scale.setScalar(boulder ? 1.1 : big ? 2.6 : magic ? 0.9 : 1);
    const arc = boulder ? dist * 0.35 : magic ? dist * 0.05 : dist * 0.16;
    const y0 = this.heightAt(from.x, from.y) + 3 + air + this.deckAt(from), y1 = this.heightAt(e.x, e.y) + 1.5 + this.deckAt(e), t0 = performance.now();
    const prev = new THREE.Vector3();
    this.fxGroup.add(obj);
    this.effects.push({
      obj,
      update: (t) => {
        const k = (t - t0) / dur;
        if (k >= 1) { if (boulder) this.puff(e, '#8a7a66', 9); else if (magic) this.flash(e, color, big ? 12 : 4); return false; }
        prev.copy(obj.position);
        const x = from.x + (e.x - from.x) * k, y = from.y + (e.y - from.y) * k;
        obj.position.set(x, y0 + (y1 - y0) * k + Math.sin(k * Math.PI) * arc, -y);
        if (!boulder && !magic && k > 0) obj.lookAt(prev.negate().add(obj.position).add(obj.position));
        return true;
      },
    });
  }

  /** Paineaalto maassa: portaali aukeaa, pomo karjaisee tai kaatuu. */
  private shock(e: Fx): void {
    const r = e.r ?? 30;
    this.flash(e, e.color ?? '#d946ef', r * 1.4);
    for (let i = 0; i < (e.kind === 'gate' ? 1 : 3); i++) this.wave(e, i % 2 ? '#ffffff' : e.color ?? '#d946ef', r * 2, i * 220);
    if (e.kind !== 'gate') this.puff(e, '#3a2a40', r);
  }

  private wave(p: Vec2, color: string, r: number, delay: number): void {
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    ring.position.set(p.x, this.heightAt(p.x, p.y) + 2, -p.y);
    ring.visible = false;
    const t0 = performance.now() + delay;
    this.fxGroup.add(ring);
    this.effects.push({
      obj: ring,
      update: (t) => {
        const k = (t - t0) / 1000;
        if (k >= 1) { disposeDeep(ring); return false; }
        ring.visible = k >= 0;
        ring.scale.setScalar(Math.max(0.1, r * k));
        (ring.material as THREE.MeshBasicMaterial).opacity = Math.min(1, 1 - k);
        return true;
      },
    });
  }

  private flash(p: Vec2, color: string, r: number): void {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow(), color, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
    s.position.set(p.x, this.heightAt(p.x, p.y) + 3 + this.deckAt(p), -p.y);
    const t0 = performance.now();
    this.fxGroup.add(s);
    this.effects.push({
      obj: s,
      update: (t) => {
        const k = (t - t0) / 450;
        if (k >= 1) { s.material.dispose(); return false; }
        s.scale.setScalar(r * (0.5 + k * 1.5));
        s.material.opacity = 1 - k;
        return true;
      },
    });
  }

  private puff(p: Vec2, color: string, r: number): void {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow(), color, transparent: true, depthWrite: false, opacity: 0.7 }));
    const t0 = performance.now(), y = this.heightAt(p.x, p.y);
    s.position.set(p.x, y + 2, -p.y);
    this.fxGroup.add(s);
    this.effects.push({
      obj: s,
      update: (t) => {
        const k = (t - t0) / 1100;
        if (k >= 1) { s.material.dispose(); return false; }
        s.scale.setScalar(r * (0.6 + k * 1.6));
        s.position.y = y + 2 + k * 6;
        s.material.opacity = 0.7 * (1 - k);
        return true;
      },
    });
  }

  private spellFx(e: Fx): void {
    const sp = e.spell ?? '', r = e.r ?? 10;
    const color = /fire|meteor/.test(sp) ? '#ff7a1a' : /heal/.test(sp) ? '#5cf08a' : /lightning|storm/.test(sp) ? '#9fd8ff' : /haste/.test(sp) ? '#ffe066' : e.color ?? '#c77dff';
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    const y = this.heightAt(e.x, e.y);
    ring.position.set(e.x, y + 1, -e.y);
    const t0 = performance.now(), fall = /fire|meteor/.test(sp) ? FIREBALL_FALL * 1000 : 0;
    let ball: THREE.Mesh | null = null;
    if (fall) {
      ball = new THREE.Mesh(SPHERE, this.basic(color));
      ball.scale.setScalar(sp === 'meteor' ? 4 : 2.2);
      this.fxGroup.add(ball);
    }
    this.fxGroup.add(ring);
    ring.visible = !fall;
    this.effects.push({
      obj: ring,
      update: (t) => {
        const ms = t - t0;
        if (ball) {
          const k = Math.min(1, ms / fall);
          ball.position.set(e.x - 30 * (1 - k), y + 80 * (1 - k), -e.y);
          if (k >= 1) { this.fxGroup.remove(ball); ball = null; ring.visible = true; this.flash(e, color, r * 1.6); }
          return true;
        }
        const k = (ms - fall) / 800;
        if (k >= 1) { ring.geometry.dispose(); (ring.material as THREE.Material).dispose(); return false; }
        ring.scale.setScalar(Math.max(0.1, r * (0.3 + k)));
        (ring.material as THREE.MeshBasicMaterial).opacity = 1 - k;
        return true;
      },
    });
  }

  private glow(): THREE.Texture {
    return this.texture('glow', () => {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const ctx = c.getContext('2d')!, gr = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, 'rgba(255,255,255,1)');
      gr.addColorStop(0.4, 'rgba(255,255,255,0.6)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gr;
      ctx.fillRect(0, 0, 64, 64);
      return c;
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Kamera, piirto, osoitin
  // ---------------------------------------------------------------------------------------------

  /** Kamera katsomaan pistettä (etäisyys säilyy, ellei annettu). */
  focus(p: Vec2, dist?: number): void {
    const target = new THREE.Vector3(p.x, this.heightAt(p.x, p.y), -p.y);
    const off = this.camera.position.clone().sub(this.controls.target);
    if (dist) off.setLength(dist);
    this.controls.target.copy(target);
    this.camera.position.copy(target).add(off);
    this.controls.update();
  }

  /** Paikallinen piste näytön pisteeksi (canvasin koordinaatit), tai null jos kameran takana. */
  project(p: Vec2, lift = 2): Pt | null {
    const v = new THREE.Vector3(p.x, this.heightAt(p.x, p.y) + lift, -p.y).project(this.camera);
    if (v.z > 1) return null;
    const r = this.canvas.getBoundingClientRect();
    return { x: ((v.x + 1) / 2) * r.width, y: ((1 - v.y) / 2) * r.height };
  }

  /** Näytön piste maastoon. */
  pick(at: Pt): Vec2 | null {
    if (!this.terrain) return null;
    const r = this.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2((at.x / r.width) * 2 - 1, -(at.y / r.height) * 2 + 1), this.camera);
    return this.hitGround(this.ray.ray);
  }

  /** Säteen osuma maanpintaan. Korkeudet luetaan taulukosta, joten tiheäkin pinta on nopea (kolmioita ei käydä läpi). */
  private hitGround({ origin: o, direction: d }: THREE.Ray): Vec2 | null {
    const h = this.size / 2, step = Math.max(1, (this.size / this.f) * 0.6);
    const above = (t: number) => o.y + d.y * t - this.heightAt(o.x + d.x * t, -o.z - d.z * t);
    let t0 = 0, t1 = 6000;
    for (const [p, v] of [[o.x, d.x], [o.z, d.z]]) {
      if (Math.abs(v) < 1e-9) { if (Math.abs(p) > h) return null; continue; }
      const a = (-h - p) / v, b = (h - p) / v;
      t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
    }
    if (t0 >= t1 || above(t0) < 0) return null;
    for (let t = t0 + step; t < t1 + step; t += step) {
      if (above(Math.min(t, t1)) > 0) continue;
      let a = t - step, b = Math.min(t, t1);
      for (let k = 0; k < 12; k++) { const m = (a + b) / 2; if (above(m) > 0) a = m; else b = m; }
      return { x: o.x + d.x * b, y: -o.z - d.z * b };
    }
    return null;
  }

  render(): void {
    if (this.disposed) return;
    const now = performance.now();
    if (!this.ar) this.controls.update();
    this.keepPace(now);
    this.floating?.tick(now);
    const camDist = this.camera.position.distanceTo(this.controls.target);
    this.drawSquads(now, camDist);
    if (this.ar) this.clearView();
    this.wonder?.update(this.camera, now, !!this.outline?.visible);
    this.updateTrees();
    // Osuma voi päivityksen aikana lisätä uusia efektejä (välähdys, pöly): ne kerätään uuteen listaan, jotta ne eivät huku.
    const current = this.effects;
    this.effects = [];
    const alive = current.filter((e) => {
      const on = e.update(now);
      if (!on) this.fxGroup.remove(e.obj);
      return on;
    });
    this.effects = alive.concat(this.effects);
    for (const v of this.sites.values()) if (v.spin && v.spin.visible) v.spin.rotation.y = now / 1400;
    for (const v of this.gates.values()) {   // portaali katsoo kameraan ja kasvaa auki
      v.group.rotation.y = Math.atan2(this.camera.position.x - v.group.position.x, this.camera.position.z - v.group.position.z);
      v.group.scale.setScalar(Math.min(1, 0.05 + (now - v.born) / 1200));
      v.swirls.forEach((m, k) => { m.rotation.z = (now / 900) * (k % 2 ? -1.6 : 1) * (1 + k * 0.4); });
    }
    // Varjokamera seuraa katsottua kohtaa, jotta varjot pysyvät tarkkoina lähellä.
    const t = this.controls.target;
    if (this.ar) {
      // Ei varjoja: valon suunta riittää
    } else if (!this.mobile) {
      this.sun.position.copy(t).add(SUN);
      this.sun.target.position.copy(t);
    } else if (this.stale) {
      // Puhelimella koko alue on yhdessä varjokuvassa, joka piirretään vain muutosten jälkeen.
      this.stale = false;
      this.sun.position.copy(SUN).multiplyScalar(1.6);
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.skyDome.position.copy(this.camera.position);
    this.waterTime.value = (now / 1000) % 1000;
    this.renderer.render(this.scene, this.camera);
  }

  /** AR: rakennuksen alla olevan maan matalin kohta, jotta rinteessä alareuna ei jää ilmaan. */
  private lowest(group: THREE.Group): number {
    const u = group.userData as { reach?: number; full?: number }, r = (u.reach ?? 0) * (group.scale.x / (u.full ?? 1)) * 0.7, { x, z } = group.position;
    let low = this.heightAt(x, -z);
    for (let k = 0; k < 8; k++) low = Math.min(low, this.heightAt(x + Math.cos((k * Math.PI) / 4) * r, -z + Math.sin((k * Math.PI) / 4) * r));
    return low;
  }

  /**
   * AR: rakennus ei saa peittää koko kuvaa. Pelin rakennus tai kohde pienenee, kun pelaaja seisoisi muuten sen sisällä
   * (oma linna on usein aivan vieressä), ja oikean talon päällä oleva jää pois, kun pelaaja on sisällä tai seinän vieressä.
   */
  private clearView(): void {
    const c = this.camera.position, me = { x: c.x, y: -c.z };
    const fit = (group: THREE.Group): number => {
      const u = group.userData as { reach?: number; full?: number };
      u.reach ??= reach(group);
      u.full ??= group.scale.x;
      const k = Math.min(1, (Math.hypot(group.position.x - c.x, group.position.z - c.z) - AR_WALL) / u.reach);
      group.visible = k > AR_SMALL;
      if (group.visible) group.scale.setScalar(u.full * k);
      return Math.max(k, AR_SMALL);
    };
    const air = this.floating?.on ? this.floating : null, islands = new Set<number>();
    // Leijuva on pään yläpuolella, joten se ei peitä kuvaa läheltäkään eikä sitä tarvitse kutistaa.
    const hang = (key: number, group: THREE.Group, r: number, deck: number, grow = 1, flat?: number): number => {
      const u = group.userData as { full?: number }, { x, z } = group.position, up = deck + air!.sway(key, r);
      group.visible = true;
      group.scale.setScalar((u.full ?? 1) * grow);
      group.position.y = this.heightAt(x, -z) + up;
      air!.island(key, x, group.position.y, z, r, r, 0, flat);
      islands.add(key);
      return up;
    };
    for (const [id, v] of this.sites) {
      fit(v.group);
      v.deck = 0;
      if (air) { const r = v.tower ? 10.5 : 8; v.deck = hang(SITE_ISLE + id, v.group, r, deckOf(r)); } else v.group.position.y = this.lowest(v.group);
      v.label.position.y = v.labelY + v.deck;
      // Hallinnan raja pysyy maassa
      if (v.reach) v.reach.position.y = v.reachY! - v.deck;
    }
    for (const [id, v] of this.buildings) {
      const k = fit(v.group), h = v.height * k;
      v.deck = 0;
      if (air) {
        // Keskeneräinen kasvaa saaren päällä
        const r = (v.group.userData as { reach?: number }).reach ?? 8;
        v.deck = hang(id, v.group, r, v.type === 'castle' ? DECK : deckOf(r), v.up, v.type === 'castle' ? 1 : undefined);
        v.label.position.y = v.group.position.y + v.height * v.up + (v.type === 'castle' ? 5 : 2);
        continue;
      }
      v.group.position.y = this.lowest(v.group) - h * (1 - v.up);
      v.label.position.y = v.group.position.y + h + 5 * k;
    }
    // Ihmettelytilassa linnat ja tuli ovat talojen paikalla, ja kattomerkit jäisivät niiden sisään
    const aligning = !!this.outline?.visible, wonder = this.wonder?.mode !== 'off';
    for (const v of this.places.values()) { v.label.visible = !wonder; v.label.position.y = v.y; }
    // Leijuvan alta näkyy oikea talo, joka peittää takanaan olevat
    if (this.hidden) this.hidden.visible = aligning || (!!air && !wonder);
    // Puu leikkaisi linnaan reiän, joka osuisi GPS:n virheen takia väärään kohtaan ja paljastaisi oikean talon. Leijuvassa tilassa reikä paljastaisi heiton.
    for (const t of this.arTrees) t.visible = aligning || !(wonder || air);
    this.landmarks.forEach((l, i) => {
      const { mesh, shade, ring, x, y, h, floor, base } = l;
      const far = Math.hypot(x - me.x, y - me.y);
      shade.visible = !air && far < 150;
      mesh.position.y = 0;
      trimBase(l, !!air);
      if (air) {
        mesh.visible = !aligning && !wonder && far < AR_FAR;
        if (!mesh.visible) return;
        // Ellipsin muotoinen saari on hieman pohjaa isompi, jotta kulmat pysyvät sen päällä
        const key = HOUSE_ISLE + i, rx = base.a * 1.3, rz = base.b * 1.3, r = Math.min(rx, rz);
        mesh.position.y = overHouse(h, r) + air.sway(key, r);
        air.island(key, base.x, floor + mesh.position.y, -base.y, rx, rz, base.turn);
        islands.add(key);
        const label = this.places.size ? [...this.places.values()].find((v) => v.house === i) : undefined;
        if (label) label.label.position.y = label.y + mesh.position.y;
        return;
      }
      // Raja on väljempi näkyvälle, jotta rakennus ei vilku GPS:n heiluessa.
      mesh.visible = !aligning && !wonder && far < AR_FAR && (far > 80 || toWall(ring, me) > (mesh.visible ? AR_WALL - 1 : AR_WALL));
    });
    air?.keepIslands(islands);
  }

  /** Jos puhelin ei jaksa (alle noin 22 kuvaa sekunnissa), piirtotarkkuutta lasketaan portaittain. */
  private keepPace(now: number): void {
    const dt = now - this.lastFrame;
    this.lastFrame = now;
    // Pitkä tauko on taustalla oloa tai latausta, ei hidasta piirtoa.
    if (!this.mobile || !this.terrain || dt > 400) { this.slow = 0; return; }
    this.slow = dt > 45 ? this.slow + 1 : Math.max(0, this.slow - 2);
    const ratio = this.renderer.getPixelRatio();
    if (this.slow < 50 || ratio <= 0.8) return;
    this.slow = 0;
    this.renderer.setPixelRatio(Math.max(0.8, ratio * 0.8));
    this.fit();
  }

  private clampTarget(): void {
    const t = this.controls.target, h = this.size / 2 || 500;
    const x = Math.max(-h, Math.min(h, t.x)), z = Math.max(-h, Math.min(h, t.z));
    if (x !== t.x || z !== t.z) {
      const dx = x - t.x, dz = z - t.z;
      t.x = x; t.z = z;
      this.camera.position.x += dx;
      this.camera.position.z += dz;
    }
  }

  private fit(): void {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Pystynäytöllä katsottu kohta hieman keskikohdan alapuolelle: ylänapit eivät peitä taivaanrantaa.
    if (this.lens) this.camera.fov = this.lens(w, h);
    if (h > w && !this.ar) this.camera.setViewOffset(w, h, 0, -h * 0.05, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }

  private bindPointer(): void {
    const c = this.canvas, local = (e: MouseEvent): Pt => { const r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerdown', (e) => { this.down = { x: e.clientX, y: e.clientY, t: performance.now(), button: e.button }; });
    c.addEventListener('pointerup', (e) => {
      const d = this.down;
      this.down = null;
      if (this.ar || !d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6 || performance.now() - d.t > 600) return;
      const at = local(e), p = this.pick(at);
      if (!p) return;
      if (d.button === 2) this.onRight?.(p, e.shiftKey);
      else if (d.button === 0) this.onClick?.(p, at);
    });
    c.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || this.down) return;
      const at = local(e);
      this.onHover?.(this.pick(at), at);
    });
    c.addEventListener('pointerleave', (e) => this.onHover?.(null, local(e)));
  }

  dispose(): void {
    this.disposed = true;
    this.unlisten();
    this.resize.disconnect();
    this.controls.dispose();
    this.clearWorld();
    disposeDeep(this.scene);
    for (const t of this.textures.values()) t.dispose();
    this.shroud.dispose();
    this.wonder?.dispose();
    this.floating?.dispose();
    this.renderer.dispose();
    this.canvas.remove();
  }

  // ---------- Materiaalit ja tekstuurit ----------

  private lambert(color: string): THREE.Material {
    const key = `l${color}`;
    let m = this.mats.get(key);
    if (!m) { m = new THREE.MeshLambertMaterial({ color, flatShading: true }); this.mats.set(key, m); }
    return m;
  }

  /** Rakennusten materiaali: pisteiden väri tummentaa juuren (ramp), ikkunat hehkuvat. */
  private masonry(color: string): THREE.Material {
    if (color === GLOW) return this.basic(color);
    const key = `w${color}`;
    let m = this.mats.get(key);
    if (!m) { m = new THREE.MeshLambertMaterial({ color, flatShading: true, vertexColors: true }); this.mats.set(key, m); }
    return m;
  }

  private basic(color: string): THREE.Material {
    const key = `b${color}`;
    let m = this.mats.get(key);
    if (!m) { m = new THREE.MeshBasicMaterial({ color }); this.mats.set(key, m); }
    return m;
  }

  private texture(key: string, make: () => HTMLCanvasElement): THREE.Texture {
    let t = this.textures.get(key);
    if (!t) {
      t = new THREE.CanvasTexture(make());
      t.colorSpace = THREE.SRGBColorSpace;
      this.textures.set(key, t);
    }
    return t;
  }

  private spriteMat(key: string, make: () => HTMLCanvasElement): THREE.SpriteMaterial {
    const k = `s${key}`;
    let m = this.mats.get(k) as THREE.SpriteMaterial | undefined;
    if (!m) {
      m = new THREE.SpriteMaterial({ map: this.texture(key, make), depthTest: this.ar, depthWrite: false, transparent: true, sizeAttenuation: false });
      this.mats.set(k, m);
    }
    return m;
  }
}

// ---------------------------------------------------------------------------------------------
// Apufunktiot
// ---------------------------------------------------------------------------------------------

/** Rakennusten koko pienoismallin mitoista: linna hallitsee maisemaa. */
/** Ryhmän säde keskipisteestään vaakatasossa (m). */
function reach(group: THREE.Object3D): number {
  const b = new THREE.Box3().setFromObject(group), p = group.position;
  return Math.max(b.max.x - p.x, p.x - b.min.x, b.max.z - p.z, p.z - b.min.z);
}

const SCALE: Partial<Record<BuildingType, number>> = { castle: 1.6 };
/** Valaistu ikkuna. */
const GLOW = '#ffd98a';

const ARROW = new THREE.CylinderGeometry(0.06, 0.06, 2.2, 4).rotateX(Math.PI / 2);
const SPHERE = new THREE.SphereGeometry(0.7, 8, 6);

/** Kilven paikka hahmon suhteen muodostelman koodin mukaan (hahmon +X = eteen, +Z = oikealle). */
const SHIELD: Record<number, THREE.Matrix4> = (() => {
  const mk = (x: number, y: number, z: number, ry: number, rz: number, s = 1) => new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, rz)), new THREE.Vector3(s, s, s));
  return {
    [SH_SIDE]: mk(0.12, 0.95, -0.3, 0.5, 0),
    [SH_FRONT]: mk(0.36, 0.9, 0, 0, 0, 1.15),
    [SH_ROOF]: mk(0, 1.85, 0, 0, Math.PI / 2, 1.2),
    [SH_LEFT]: mk(0, 0.9, -0.34, Math.PI / 2, 0, 1.1),
    [SH_RIGHT]: mk(0, 0.9, 0.34, Math.PI / 2, 0, 1.1),
    [SH_BACK]: mk(-0.32, 0.9, 0, 0, 0, 1.1),
  };
})();

function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/** Väritetty kopio geometriasta (vertex colors), jotta osat voi yhdistää yhdeksi instanssimuodoksi. */
function colored(geo: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(color), n = g.attributes.position.count, arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.deleteAttribute('uv');
  return g;
}

/** Pisteiden väri korkeuden mukaan (low = alin, high = ylin piste). */
function ramp(geo: THREE.BufferGeometry, low: string, high: string): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo, p = g.attributes.position, a = new THREE.Color(low), b = new THREE.Color(high), c = new THREE.Color();
  g.computeBoundingBox();
  const { min, max } = g.boundingBox!, out = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) c.lerpColors(a, b, (p.getY(i) - min.y) / Math.max(1e-6, max.y - min.y)).toArray(out, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(out, 3));
  g.deleteAttribute('uv');
  return g;
}

/** 3×3 keskiarvo (korkeusmallin puusto ja kohina pois). */
function blur(n: number, v: Float32Array): Float32Array {
  const out = new Float32Array(v.length);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let s = 0, k = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= n || yy >= n) continue;
      s += v[yy * n + xx]; k++;
    }
    out[y * n + x] = s / k;
  }
  return out;
}

const EMOJI_FONT = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",system-ui,sans-serif';

function emojiCanvas(icon: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  const ctx = c.getContext('2d')!;
  ctx.font = `72px ${EMOJI_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  drawIcon(ctx, icon, 48, 50, 90);
  return c;
}

/** Komentajan kohde: kruunu valtakunnan värisessä renkaassa. */
function goalCanvas(color: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  const ctx = c.getContext('2d')!;
  ctx.beginPath();
  ctx.moveTo(48, 94);
  ctx.lineTo(30, 62);
  ctx.lineTo(66, 62);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(48, 40, 34, 0, Math.PI * 2);
  ctx.fillStyle = '#ffd91a';
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = color;
  ctx.stroke();
  ctx.font = `40px ${EMOJI_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  drawIcon(ctx, '👑', 48, 42, 50);
  return c;
}

/** Joukon kuvake kaukaa: valtakunnan värinen pyöreä merkki. */
function iconCanvas(icon: string, color: string, big: boolean): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  const ctx = c.getContext('2d')!;
  medal(ctx, 48, color, big ? '#ffe39a' : undefined);
  ctx.font = `48px ${EMOJI_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  drawIcon(ctx, icon, 48, 48, 60);
  return c;
}

/** Pergamenttimerkki valtakunnan värisellä renkaalla ja musteen reunalla, sama kuin 2D-kartalla. */
function medal(ctx: CanvasRenderingContext2D, y: number, color: string, fill = '#f8e9c2'): void {
  ctx.beginPath();
  ctx.arc(48, y, 40, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 12;
  ctx.strokeStyle = '#2e1c12';
  ctx.stroke();
  ctx.lineWidth = 7;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function buildingLabel(art: IconName | null, icon: string, color: string, wip: boolean, prog: number, bar: number, lvl: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 96; c.height = 120;
  const ctx = c.getContext('2d')!;
  medal(ctx, 48, color);
  ctx.font = `44px ${EMOJI_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  drawIcon(ctx, icon, 48, 48, 62, art);
  if (lvl > 1) {
    ctx.beginPath();
    ctx.arc(80, 14, 13, 0, Math.PI * 2);
    ctx.fillStyle = '#ffd166';
    ctx.fill();
    ctx.fillStyle = '#2a1c0e';
    ctx.font = 'bold 18px system-ui,sans-serif';
    ctx.fillText(String(lvl), 80, 15);
  }
  if (bar >= 0) {
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(10, 98, 76, 14);
    ctx.fillStyle = wip ? '#ffd166' : prog > 0.5 ? '#43d15c' : prog > 0.25 ? '#ffb020' : '#ff4b3e';
    ctx.fillRect(12, 100, 72 * Math.max(0, Math.min(1, prog)), 10);
  }
  return c;
}

function placeLabel(icon: string, color: string, share: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  const x = c.getContext('2d')!, disc = (r: number, fill: string) => { x.beginPath(); x.arc(48, 48, r, 0, 7); x.fillStyle = fill; x.fill(); };
  disc(46, '#2e1c12'); disc(43, color); disc(33, '#f8e9c2');
  if (share > 0) { x.beginPath(); x.arc(48, 48, 38, -Math.PI / 2, -Math.PI / 2 + share * Math.PI * 2); x.lineWidth = 10; x.strokeStyle = '#43d15c'; x.stroke(); }
  x.font = `40px ${EMOJI_FONT}`;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillStyle = '#2e1c12';
  drawIcon(x, icon, 48, 48, 60);
  return c;
}

function siteLabel(icon: string, extra: string, taken?: boolean): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 96; c.height = 120;
  const ctx = c.getContext('2d')!;
  ctx.globalAlpha = taken ? 0.45 : 1;
  ctx.font = `60px ${EMOJI_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  drawIcon(ctx, icon, 48, 48, 72);
  if (extra) {
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.beginPath();
    ctx.roundRect(10, 88, 76, 28, 10);
    ctx.fill();
    ctx.font = `20px ${EMOJI_FONT}`;
    ctx.fillStyle = '#fff';
    ctx.fillText(extra, 48, 103);
  }
  return c;
}

/** Rakennuksen pienoismalli yksinkertaisista kappaleista; katto valtakunnan väriä. */
function buildingModel(type: BuildingType, color: string, mat: (c: string) => THREE.Material): { group: THREE.Group; height: number } {
  const g = new THREE.Group(), stone = mat('#d8cbb0'), wood = mat('#a06a35'), roof = mat(`#${new THREE.Color(color).lerp(new THREE.Color('#fff0d0'), 0.12).getHexString()}`), dark = mat('#3b3530');
  const add = (geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, ry = 0) => {
    const o = new THREE.Mesh(geo, m);
    o.position.set(x, y, z);
    o.rotation.y = ry;
    g.add(o);
    return o;
  };
  const glow = mat(GLOW), plaster = mat('#f0dcb0');
  /** Harjakattotalo: ovi ja valaistut ikkunat etelään, piippu katolla. */
  const house = (x: number, z: number, w: number, d: number, h: number, ry = 0) => {
    const top = h * 0.8, gable = new THREE.BufferGeometry();
    const e = 0.5, W = w / 2 + e, D = d / 2 + e, y0 = h - 0.25, y1 = h + top;
    const tri = (...p: number[][]) => p.flat();
    gable.setAttribute('position', new THREE.Float32BufferAttribute([
      ...tri([-W, y0, D], [W, y0, D], [W, y1, 0], [-W, y0, D], [W, y1, 0], [-W, y1, 0]),
      ...tri([W, y0, -D], [-W, y0, -D], [-W, y1, 0], [W, y0, -D], [-W, y1, 0], [W, y1, 0]),
      ...tri([W, y0, D], [W, y0, -D], [W, y1, 0], [-W, y0, -D], [-W, y0, D], [-W, y1, 0]),
      ...tri([-W, y0, -D], [W, y0, -D], [W, y0, D], [-W, y0, -D], [W, y0, D], [-W, y0, D]),
    ], 3));
    gable.computeVertexNormals();
    add(new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0), plaster, x, 0, z, ry);
    add(gable, roof, x, 0, z, ry);
    add(new THREE.BoxGeometry(1.1, h * 0.55, 0.3).translate(-w * 0.2, h * 0.275, d / 2 + 0.05), dark, x, 0, z, ry);
    add(new THREE.BoxGeometry(1, 1, 0.3).translate(w * 0.22, h * 0.55, d / 2 + 0.05), glow, x, 0, z, ry);
    add(new THREE.BoxGeometry(0.8, h * 0.7, 0.8).translate(w * 0.28, h + top * 0.75, -d * 0.18), stone, x, 0, z, ry);
  };
  /** Pyöreä torni: sakarat, jyrkkä katto ja valaistut ikkunat. */
  const turret = (x: number, z: number, r: number, h: number, cap: number) => {
    add(new THREE.CylinderGeometry(r, r * 1.12, h, 10).translate(0, h / 2, 0), stone, x, 0, z);
    add(new THREE.CylinderGeometry(r * 1.25, r * 1.05, 1.4, 10).translate(0, h, 0), stone, x, 0, z);
    add(new THREE.ConeGeometry(r * 1.35, cap, 10).translate(0, h + 0.7 + cap / 2, 0), roof, x, 0, z);
    for (const a of [0.4, 2.2, 4.1]) add(new THREE.BoxGeometry(0.7, 1.4, 0.4).translate(0, h * 0.72, r * 1.04), glow, x, 0, z, a);
  };
  const merlons = (x: number, z: number, len: number, y: number, ry: number, n: number) => {
    for (let k = 0; k < n; k++) add(new THREE.BoxGeometry(len / n / 1.8, 1.2, 1).translate((k + 0.5 - n / 2) * (len / n), y + 0.6, 0), stone, x, 0, z, ry);
  };
  let height = 12;
  switch (type) {
    case 'castle': {
      // Kivijalka ja linnapiha, ja tie portille
      add(new THREE.CylinderGeometry(18.5, 21, 3, 8).rotateY(Math.PI / 8).translate(0, -0.9, 0), mat('#9d927e'));
      add(new THREE.BoxGeometry(4.4, 0.6, 12).rotateX(0.16).translate(0, 0.1, 18), mat('#dcbf86'));
      for (const [x, z] of [[-11, -11], [11, -11], [-11, 11], [11, 11]]) turret(x, z, 2.8, 12, 7.5);
      for (const [x, z, ry] of [[0, -11, 0], [0, 11, 0], [-11, 0, Math.PI / 2], [11, 0, Math.PI / 2]]) {
        add(new THREE.BoxGeometry(19, 7, 1.8).translate(0, 3.5, 0), stone, x, 0, z, ry);
        merlons(x, z, 17, 7, ry, 6);
      }
      // Porttitorni, viirit ja päätorni kulmatorneineen
      add(new THREE.BoxGeometry(6.5, 9, 3.4).translate(0, 4.5, 0), stone, 0, 0, 11.4);
      merlons(0, 12.6, 6.5, 9, 0, 3);
      add(new THREE.BoxGeometry(3.4, 5, 0.5).translate(0, 2.5, 0), dark, 0, 0, 13.2);
      for (const x of [-5.6, 5.6]) add(new THREE.BoxGeometry(1.8, 4, 0.3).translate(0, 4.4, 0), roof, x, 0, 12.1);
      add(new THREE.BoxGeometry(10, 15, 10).translate(0, 7.5, 0), stone);
      for (const [x, z, ry] of [[0, -4.6, 0], [0, 4.6, 0], [-4.6, 0, Math.PI / 2], [4.6, 0, Math.PI / 2]]) merlons(x, z, 10, 15, ry, 4);
      for (const x of [-2.4, 2.4]) add(new THREE.BoxGeometry(1.3, 2.4, 0.4).translate(0, 11, 0), glow, x, 0, 5.05);
      add(new THREE.ConeGeometry(6, 9, 4).rotateY(Math.PI / 4).translate(0, 19.5, 0), roof);
      turret(-4.6, -4.6, 1.5, 18, 5);
      turret(4.6, -4.6, 1.5, 18, 5);
      add(new THREE.CylinderGeometry(0.18, 0.18, 7).translate(0, 26, 0), wood);
      add(new THREE.BoxGeometry(4, 2.4, 0.2).translate(2, 28, 0), roof);
      height = 30;
      break;
    }
    case 'village':
      house(-5, -3, 6, 5, 3.6, 0.3);
      house(5, -2, 5, 6, 3.2, -0.2);
      house(0, 6, 6, 5, 3.8, 0.1);
      add(new THREE.CylinderGeometry(1.2, 1.2, 1, 10).translate(0, 0.5, 0), stone, 0, 0, 0);
      height = 8;
      break;
    case 'mages':
      turret(0, 0, 2.6, 16, 8);
      add(new THREE.OctahedronGeometry(1).translate(0, 25, 0), mat('#b48cff'));
      height = 26;
      break;
    case 'barracks':
      for (const [x, z] of [[-4, -3], [4, -3], [0, 4]]) add(new THREE.ConeGeometry(3.4, 5, 6).translate(0, 2.5, 0), roof, x, 0, z);
      add(new THREE.CylinderGeometry(0.12, 0.12, 9).translate(0, 4.5, 0), wood, 0, 0, 0);
      height = 9;
      break;
    case 'mine':
      add(new THREE.DodecahedronGeometry(5).scale(1.3, 0.8, 1).translate(0, 2, 0), mat('#7c746a'));
      add(new THREE.BoxGeometry(3, 3.4, 1).translate(0, 1.7, 0), dark, 0, 0, 4.6);
      add(new THREE.BoxGeometry(4, 0.6, 1.4).translate(0, 3.6, 0), roof, 0, 0, 4.8);
      height = 7;
      break;
    case 'farm':
      house(0, 0, 7, 5, 3.5);
      for (let k = 0; k < 4; k++) add(new THREE.BoxGeometry(12, 0.3, 1.2).translate(0, 0.15, 0), mat('#c9a94a'), 0, 0, 5 + k * 2);
      height = 7;
      break;
    case 'lumber':
      house(0, 0, 6, 5, 3.4);
      for (let k = 0; k < 3; k++) add(new THREE.CylinderGeometry(0.5, 0.5, 5, 7).rotateX(Math.PI / 2).translate(0, 0.5 + k * 0.9, 0), wood, 5 - k * 0.5, 0, 0);
      height = 7;
      break;
    case 'workshop':
      house(0, 0, 9, 7, 4.5);
      add(new THREE.CylinderGeometry(0.7, 0.9, 7, 6).translate(0, 3.5, 0), dark, 3, 0, -2);
      height = 9;
      break;
    case 'hive':
      add(new THREE.SphereGeometry(4, 10, 8).scale(1, 1.3, 1).translate(0, 4.5, 0), mat('#c9a14a'));
      add(new THREE.TorusGeometry(3.6, 0.5, 6, 16).rotateX(Math.PI / 2).translate(0, 3, 0), roof);
      add(new THREE.TorusGeometry(3.2, 0.5, 6, 16).rotateX(Math.PI / 2).translate(0, 6, 0), roof);
      height = 10;
      break;
    case 'range':
      house(-3, 0, 6, 5, 3.4);
      add(new THREE.CylinderGeometry(2, 2, 0.4, 16).rotateX(Math.PI / 2).translate(0, 2.4, 0), mat('#f2f2f2'), 5, 0, 0);
      add(new THREE.CylinderGeometry(0.9, 0.9, 0.5, 16).rotateX(Math.PI / 2).translate(0, 2.4, 0), mat('#d93b3b'), 5, 0, 0);
      height = 7;
      break;
    case 'stable':
      house(0, 0, 11, 5, 3.6);
      height = 7;
      break;
    case 'warschool':
      house(0, 0, 8, 8, 5);
      add(new THREE.CylinderGeometry(0.12, 0.12, 8).translate(0, 4, 0), wood, 5, 0, 5);
      add(new THREE.BoxGeometry(0.2, 1.6, 2.6).translate(0, 7, 1.3), roof, 5, 0, 5);
      height = 10;
      break;
    case 'tower':
      turret(0, 0, 2.6, 13, 4.5);
      height = 19;
      break;
    default:
      house(0, 0, 7, 6, 4);
      height = 8;
  }
  return { group: mergeByMaterial(g), height };
}

/** Yhdistää saman materiaalin osat yhdeksi verkoksi: rakennus maksaa muutaman piirtokutsun, vaikka osia on kymmeniä. */
function mergeByMaterial(g: THREE.Group): THREE.Group {
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>(), out = new THREE.Group();
  for (const ch of g.children as THREE.Mesh[]) {
    ch.updateMatrix();
    const flat = ch.geometry.index ? ch.geometry.toNonIndexed() : ch.geometry.clone();
    flat.deleteAttribute('uv');
    const list = byMat.get(ch.material as THREE.Material) ?? [];
    flat.applyMatrix4(ch.matrix);
    // Juuri tummenee kuin varjossa: rakennus istuu maahan
    const p = flat.attributes.position, shade = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) shade.fill(Math.min(1, 0.55 + p.getY(i) * 0.06), i * 3, i * 3 + 3);
    flat.setAttribute('color', new THREE.BufferAttribute(shade, 3));
    list.push(flat);
    byMat.set(ch.material as THREE.Material, list);
    ch.geometry.dispose();
  }
  for (const [m, list] of byMat) out.add(new THREE.Mesh(mergeGeometries(list)!, m));
  return out;
}

function disposeDeep(o: THREE.Object3D): void {
  o.traverse((ch) => {
    const m = ch as THREE.Mesh;
    if (m.geometry && m.geometry !== ARROW && m.geometry !== SPHERE) m.geometry.dispose();
  });
}
