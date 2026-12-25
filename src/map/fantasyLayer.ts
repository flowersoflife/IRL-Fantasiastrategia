import type { VectorTile } from '@mapbox/vector-tile';
import L from 'leaflet';
import { chance, crag, facing, type Point } from './crag';
import { fantasyBuilding } from './fantasyBuildings';
import { footprints, type LandmarkKind } from './landmarks';
import { loadGrove, TINT_MARGIN, TINT_N, type Grove } from './canopy';
import { Cover, CoverTile, loadCover } from './landCover';
import { loadRelief, ReliefTile } from './elevation';
import { TREE_FOOT, treeSprites } from './treeSprites';
import { loadTile } from './vectorSource';

/**
 * Pergamenttikartta: piirretään OpenStreetMapin vektoritiedoista vanhan käsin piirretyn kartan tyyliin.
 * Symbolit (puut, aallot, korret) sijoitetaan koko maailman pikseliruudukkoon, joten ne jatkuvat saumatta ruudusta toiseen.
 */
const INK = '#43291a';
const SIZE = 256;
const SOURCE_ZOOM = 14;
/** Tiilien päällekkäisyys lähdetiilen kuvapisteinä: tätä leveämpi rantavyöhyke katkeaisi tiilen saumaan. */
const BUFFER = 4;
const MAP_FONT = 'Cinzel';
const PLACES = /^(city|town|village|hamlet|suburb|quarter|neighbourhood|island|islet|isolated_dwelling)$/;

/** Talo kalliona tai fantasiarakennuksena: rajat tiilen yksikköinä, ääriviiva ja pinnat sävyittäin. */
interface Rock { x0: number; y0: number; x1: number; y1: number; kind: LandmarkKind | null; /** Kuinka paljon katto nousee pohjan yläpuolelle kartalla. */ rise: number; readonly art: { outline: Path2D; tones: [string, Path2D][] } }

interface Sheet {
  extent: number;
  fill: Record<string, Path2D>;
  line: Record<string, Path2D>;
  /** Rantaviiva ilman tiilen leikkausreunoja. */
  shore: Path2D | null;
  rocks: Rock[];
  relief: ReliefTile | null;
  cover: CoverTile | null;
  coverTint: HTMLCanvasElement | null;
  /** Maanpeite ilman metsiä: käytössä, kun metsä piirretään oikeista latvuksista. */
  landTint: HTMLCanvasElement | null;
  labels: { text: string; x: number; y: number; big: boolean; water: boolean }[];
}

function prepare(tile: VectorTile, cover: CoverTile | null, relief: ReliefTile | null, tx: number, ty: number): Sheet {
  const s: Sheet = { extent: 4096, fill: {}, line: {}, shore: null, rocks: [], relief, cover, coverTint: cover && tint(cover), landTint: cover && tint(cover, false), labels: [] };
  for (const [name, layer] of Object.entries(tile.layers)) {
    s.extent = layer.extent;
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i), cls = String(f.properties.class ?? '');
      if (name === 'place' || name === 'water_name') {
        const text = f.properties.name, p = f.loadGeometry()[0]?.[0];
        if (f.type === 1 && typeof text === 'string' && p && (name === 'water_name' || PLACES.test(cls))) {
          s.labels.push({ text, x: p.x, y: p.y, big: /^(city|town|village)$/.test(cls), water: name === 'water_name' });
        }
        continue;
      }
      const kind = kindOf(name, cls, f.properties.brunnel === 'tunnel');
      if (!kind || f.type === 1) continue;
      const group = f.type === 3 ? s.fill : s.line, path = (group[kind] ??= new Path2D());
      for (const l of f.loadGeometry()) {
        if (kind === 'water') addShore((s.shore ??= new Path2D()), l, s.extent);
        l.forEach((p, k) => (k ? path.lineTo(p.x, p.y) : path.moveTo(p.x, p.y)));
        if (f.type === 3) path.closePath();
      }
    }
  }
  const unit = tileMeters(ty, SOURCE_ZOOM) / s.extent;
  for (const b of footprints(tile, tx, ty, unit)) s.rocks.push(rockOf(b.ring, tx * s.extent, ty * s.extent, unit, b.kind, b.h));
  // Pohjoisesta etelään: lähempi rakennus peittää kauemman
  s.rocks.sort((a, b) => a.y1 - b.y1);
  return s;
}

/** Karttatiilen leveys metreinä. */
const tileMeters = (y: number, z: number) => (40075016.686 * Math.cos(Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))))) / 2 ** z;

type Ring = { x: number; y: number }[];

/** Rantaviivan osat. Tiilen reunaa pitkin kulkeva sivu on leikkausjälki eikä rantaa. */
function addShore(path: Path2D, ring: Ring, extent: number): void {
  let pen = false;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const cut = (a.x === b.x && (a.x <= 0 || a.x >= extent)) || (a.y === b.y && (a.y <= 0 || a.y >= extent));
    if (cut) { pen = false; continue; }
    if (!pen) path.moveTo(a.x, a.y);
    path.lineTo(b.x, b.y);
    pen = true;
  }
}

/** Kallion sävyt varjosta valoon ja viimeisenä sammal. */
const STONE = ['#645a52', '#81766b', '#9a8e7f', '#aea18d', '#c4b79f', '#98a066'];

/** Kartalla kaukaa näkyvä katon väri. */
const ROOF: Record<LandmarkKind, string> = { temple: '#d9b27a', academy: '#7b5fa8', keep: '#a2503f', market: '#c0743f', inn: '#a5583a', tower: '#4d7f80' };
/** Korkeus piirretään vinosti ylöspäin tässä suhteessa. */
const LEAN = 0.6;

/** Fantasiarakennus vinosti etelästä katsottuna: näkyvät pinnat kaukaa lähelle. */
function drawing(world: Ring, h: number, kind: LandmarkKind, at: (p: Point) => [number, number]): Rock['art'] {
  const outline = new Path2D(), tones: [string, Path2D][] = [];
  world.forEach((p, i) => (i ? outline.lineTo(...at([p.x, p.y, 0])) : outline.moveTo(...at([p.x, p.y, 0]))));
  outline.closePath();
  for (const { pts, color } of fantasyBuilding(world, h, kind).sort((a, b) => a.depth - b.depth)) {
    // Vaakapinta voi olla kovera, jolloin kolme ensimmäistä pistettä eivät kerro suuntaa
    const flat = pts.every((p) => p[2] === pts[0][2]), [nx, ny, nz] = flat ? [0, 0, 1] : facing({ a: pts[0], b: pts[1], c: pts[2], top: false });
    if (nz - ny * LEAN <= 0.01) continue;
    const path = new Path2D(), light = 0.8 + nz * 0.16 + (ny * 0.5 - nx) * 0.24;
    pts.forEach(([x, y, z], i) => { const q = at([x, y + z * LEAN, 0]); if (i) path.lineTo(...q); else path.moveTo(...q); });
    path.closePath();
    tones.push([shade(color, light), path]);
  }
  return { outline, tones };
}

/** Väri valoisuudella kerrottuna. */
const shade = (hex: string, k: number) => `rgb(${[1, 3, 5].map((i) => Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * k))).join()})`;

/** Talo kartalla. Pinnat tehdään vasta, kun talo tulee näkyviin. */
function rockOf(ring: Ring, gx: number, gy: number, unit: number, kind: LandmarkKind | null, h: number): Rock {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of ring) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  let art: Rock['art'] | null = null;
  return {
    // Korkeat osat ulottuvat pohjasta ylöspäin
    x0, y0: kind ? y0 - 24 / unit : y0, x1, y1, kind, rise: ((Math.min(h, 10) + 3) * LEAN) / unit,
    get art() {
      if (art) return art;
      const tones = STONE.map(() => new Path2D()), outline = new Path2D(), used = new Set<number>();
      const at = ([x, y]: Point): [number, number] => [x / unit - gx, -y / unit - gy];
      const world = ring.map((p) => ({ x: (p.x + gx) * unit, y: -(p.y + gy) * unit }));
      if (kind) return (art = drawing(world, h, kind, at));
      const facets = crag(world, 5);
      let pen = false;
      for (const f of facets) {
        const [nx, ny, nz] = facing(f), light = nz * 0.62 + (ny - nx) * 0.55, r = chance(f.a[0] + f.b[0], f.c[1], 21);
        // Sammal kasvaa laikkuina, ei pinta kerrallaan
        const mossy = chance(Math.round(f.a[0] / 9), Math.round(f.a[1] / 9), 22) < 0.3;
        const tone = f.top && nz > 0.8 && mossy ? 5 : Math.max(0, Math.min(4, Math.floor(f.top ? 1.7 + (light - 0.55) * 5 + r * 0.5 : (light + 0.35) * 3.4)));
        const [a, b, c] = [at(f.a), at(f.b), at(f.c)], path = tones[tone];
        path.moveTo(...a); path.lineTo(...b); path.lineTo(...c); path.closePath();
        used.add(tone);
        if (!f.top && !f.a[2] && !f.b[2]) { if (pen) outline.lineTo(...b); else { outline.moveTo(...a); outline.lineTo(...b); pen = true; } }
      }
      outline.closePath();
      return (art = { outline, tones: [...used].map((t) => [STONE[t], tones[t]]) });
    },
  };
}

function kindOf(layer: string, cls: string, tunnel: boolean): string | null {
  if (tunnel) return null;
  switch (layer) {
    case 'landcover':
      return /^(wood|farmland|grass|wetland|rock|sand)$/.test(cls) ? cls : null;
    case 'water':
    case 'building':
      return layer;
    case 'waterway':
      return /^(river|canal)$/.test(cls) ? 'river' : 'stream';
    case 'transportation':
      if (/^(path|track)$/.test(cls)) return 'path';
      if (/^(motorway|trunk|primary|secondary|tertiary)$/.test(cls)) return 'highway';
      return /^(minor|service|busway)$/.test(cls) ? 'road' : null;
    default:
      return null;
  }
}

const COVER_TINTS: Record<number, number[]> = {
  [Cover.FOREST]: [58, 98, 52, 150], [Cover.SPARSE]: [120, 140, 66, 105], [Cover.FIELD]: [226, 172, 58, 128],
  [Cover.WETLAND]: [86, 128, 116, 130], [Cover.ROCK]: [128, 118, 108, 120],
};
/** Maanpeite pienenä värikuvana. Suurennettuna sen reunat pehmenevät vesivärimäisiksi. */
function tint(cover: CoverTile, woods = true): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = CoverTile.full;
  const c = canvas.getContext('2d')!, img = c.createImageData(CoverTile.full, CoverTile.full);
  cover.cells.forEach((type, i) => { if (COVER_TINTS[type] && (woods || (type !== Cover.FOREST && type !== Cover.SPARSE))) img.data.set(COVER_TINTS[type], i * 4); });
  c.putImageData(img, 0, 0);
  return canvas;
}

/** Toistettava satunnaisluku 0..1 ruudukon solulle. */
function rnd(x: number, y: number, salt: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(salt, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

let paper: HTMLCanvasElement | null = null;
/** Saumattomasti toistuva paperi: läiskiä ja syitä. */
function paperTexture(): HTMLCanvasElement {
  if (paper) return paper;
  paper = document.createElement('canvas');
  paper.width = paper.height = SIZE;
  const c = paper.getContext('2d')!;
  c.fillStyle = '#e6d8a6';
  c.fillRect(0, 0, SIZE, SIZE);
  for (let i = 0; i < 46; i++) {
    const r = 18 + rnd(i, 1, 1) * 46, x = rnd(i, 2, 1) * SIZE, y = rnd(i, 3, 1) * SIZE;
    for (const dx of [-SIZE, 0, SIZE]) for (const dy of [-SIZE, 0, SIZE]) {
      const g = c.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
      g.addColorStop(0, i % 2 ? 'rgba(150,105,50,.07)' : 'rgba(255,248,220,.13)');
      g.addColorStop(1, 'rgba(150,105,50,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, SIZE, SIZE);
    }
  }
  for (let i = 0; i < 700; i++) {
    c.fillStyle = `rgba(90,60,25,${0.04 + rnd(i, 4, 1) * 0.08})`;
    c.fillRect(rnd(i, 5, 1) * SIZE, rnd(i, 6, 1) * SIZE, 1 + rnd(i, 7, 1) * 2, 1);
  }
  return paper;
}

/** Symbolien haku ulottuu tiilen reunan yli enintään näin paljon (suurin ruutu 40 px ja sen naapuri). */
const AREA_MARGIN = 80;
/** Osumamaskin tarkkuus: kahden kuvapisteen virhettä ei huomaa puun paikassa. */
const MASK = 0.5;
let maskCtx: CanvasRenderingContext2D | null = null;
/** Yhteinen apukangas osumamaskeille. Se pidetään muistissa eikä näytönohjaimella, koska se luetaan heti takaisin. */
function maskCanvas(n: number): CanvasRenderingContext2D {
  maskCtx ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  maskCtx.canvas.width = maskCtx.canvas.height = n;   // tyhjentää kankaan
  return maskCtx;
}

const TINTS: [string, string][] = [
  ['grass', 'rgba(142,166,70,.42)'], ['farmland', 'rgba(226,172,58,.5)'], ['wood', 'rgba(58,98,52,.58)'],
  ['wetland', 'rgba(86,128,116,.5)'], ['rock', 'rgba(130,120,105,.4)'], ['sand', 'rgba(240,215,140,.6)'],
];

function paint(c: CanvasRenderingContext2D, s: Sheet, grove: Grove | null, z: number, coords: L.Coords, dpr: number): void {
  const step = 2 ** Math.max(0, z - SOURCE_ZOOM), k = (SIZE * step) / s.extent;   // lähdetiilen yksikkö pikseleinä
  const ox = (coords.x % step) * SIZE, oy = (coords.y % step) * SIZE;
  const px = () => c.setTransform(dpr, 0, 0, dpr, 0, 0);
  const units = () => c.setTransform(dpr * k, 0, 0, dpr * k, -ox * dpr, -oy * dpr);
  const zoom = Math.min(1.5, Math.max(0.35, 2 ** ((z - 17) / 2)));
  const stroke = (p: Path2D | undefined, width: number, color: string, dash: number[] = []) => {
    if (!p) return;
    c.lineWidth = width / k;
    c.strokeStyle = color;
    c.setLineDash(dash.map((d) => d / k));
    c.stroke(p);
  };
  const fill = (p: Path2D | undefined, color: string) => {
    if (!p) return;
    c.fillStyle = color;
    c.fill(p);
  };
  /**
   * Osuuko tiilen piste piirrettyyn alaan? Ala piirretään kerran pieneksi maskiksi ja pisteet luetaan siitä.
   * Polkukysely joka puulle (isPointInStroke) pysäytti puhelimen sekunneiksi kaupungissa, jossa teitä ja taloja on satoja.
   */
  const masked = (margin: number, draw: (m: CanvasRenderingContext2D) => void): ((x: number, y: number) => boolean) => {
    const n = Math.ceil((SIZE + 2 * margin) * MASK), m = maskCanvas(n);
    m.setTransform(k * MASK, 0, 0, k * MASK, (margin - ox) * MASK, (margin - oy) * MASK);
    draw(m);
    const { data } = m.getImageData(0, 0, n, n);
    return (x, y) => {
      const i = Math.floor((x + margin) * MASK), j = Math.floor((y + margin) * MASK);
      return i >= 0 && j >= 0 && i < n && j < n && data[(j * n + i) * 4 + 3] > 127;
    };
  };
  const areas = new Map<string, (x: number, y: number) => boolean>();
  /** Onko piste piirretyllä alueella (pelto, metsä, vesi...)? Maski tehdään vasta, kun sitä kysytään. */
  const inArea = (name: string, x: number, y: number): boolean => {
    const path = s.fill[name];
    if (!path) return false;
    let hit = areas.get(name);
    if (!hit) areas.set(name, (hit = masked(AREA_MARGIN, (m) => m.fill(path))));
    return hit(x, y);
  };
  const drawn = ['grass', 'farmland', 'wood', 'wetland', 'water'];
  /** Symbolit ruudukkoon niihin kohtiin, jotka osuvat alueeseen. */
  const scatter = (area: string, types: number[], cell: number, salt: number, draw: (x: number, y: number, r: number) => void) => {
    if (!s.fill[area] && !s.cover) return;
    const gx = coords.x * SIZE, gy = coords.y * SIZE, spots: [number, number, number][] = [];
    for (let row = Math.floor(gy / cell) - 1; row <= Math.floor((gy + SIZE) / cell) + 1; row++) {
      for (let col = Math.floor(gx / cell) - 1; col <= Math.floor((gx + SIZE) / cell) + 1; col++) {
        const x = (col + 0.15 + rnd(col, row, salt) * 0.7) * cell - gx, y = (row + 0.15 + rnd(col, row, salt + 1) * 0.7) * cell - gy;
        const ux = (x + ox) / k, uy = (y + oy) / k;
        // OpenStreetMapiin piirretty alue voittaa maanpeitekartan, kuten pelin säännöissäkin
        const inCover = types.includes(s.cover?.at(ux / s.extent, uy / s.extent) ?? Cover.NONE) && !drawn.some((name) => name !== area && inArea(name, x, y));
        if (inCover || inArea(area, x, y)) spots.push([x, y, rnd(col, row, salt + 2)]);
      }
    }
    px();
    c.setLineDash([]);
    for (const [x, y, r] of spots.sort((a, b) => a[1] - b[1])) draw(x, y, r);
  };

  /** Tekstuurimainen kuva (maanpeite, varjostus) tiilen kohdalle; margin = reunan leveys kuvan ruutuina. */
  const spread = (img: HTMLCanvasElement, n: number, margin: number) => {
    const cell = (SIZE * step) / n, at = -margin * cell;
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    c.drawImage(img, at - ox, at - oy, img.width * cell, img.height * cell);
  };

  px();
  c.drawImage(paperTexture(), 0, 0, SIZE, SIZE);
  c.lineCap = c.lineJoin = 'round';
  // Avomaa vihertää, pergamentti kuultaa läpi
  c.fillStyle = 'rgba(146,168,72,.3)';
  c.fillRect(0, 0, SIZE, SIZE);
  const land = grove ? s.landTint : s.coverTint;
  if (land) spread(land, CoverTile.n, CoverTile.margin);
  units();
  for (const [kind, color] of TINTS) if (!grove || kind !== 'wood') fill(s.fill[kind], color);
  if (grove) { px(); spread(grove.tint, TINT_N, TINT_MARGIN); units(); }
  stroke(s.fill.farmland, 1.4, 'rgba(104,68,24,.55)', [6, 4]);

  // Peltojen vaot: samansuuntaisia pätkiä, suunta vaihtuu lohkoittain
  scatter('farmland', [Cover.FIELD], 30, 21, (x, y, r) => {
    const plot = rnd(Math.floor((coords.x * SIZE + x) / 260), Math.floor((coords.y * SIZE + y) / 260), 22) * Math.PI;
    c.save();
    c.translate(x, y);
    c.rotate(plot);
    c.lineWidth = 1.2;
    for (let i = -1; i <= 1; i++) {
      c.strokeStyle = i ? 'rgba(122,78,20,.42)' : 'rgba(255,236,160,.6)';
      c.beginPath();
      c.moveTo(-11 + r * 4, i * 6);
      c.quadraticCurveTo(0, i * 6 - 2, 11 - r * 3, i * 6);
      c.stroke();
    }
    c.restore();
  });

  // Mäet: valo luoteesta ja jyrkimpiin rinteisiin vanhan kartan rinneviivat
  if (s.relief) {
    const relief = s.relief, cell = 13, gx = coords.x * SIZE, gy = coords.y * SIZE;
    px();
    spread(relief.shade, relief.n, ReliefTile.margin);
    if (z >= 15) {
      c.beginPath();
      for (let row = Math.floor(gy / cell) - 1; row <= (gy + SIZE) / cell + 1; row++) for (let col = Math.floor(gx / cell) - 1; col <= (gx + SIZE) / cell + 1; col++) {
        const x = (col + rnd(col, row, 81)) * cell - gx, y = (row + rnd(col, row, 82)) * cell - gy;
        const [sx, sy] = relief.slope((x + ox) / (SIZE * step), (y + oy) / (SIZE * step)), steep = Math.hypot(sx, sy);
        if (steep < 0.15 || rnd(col, row, 83) > steep * 3.2) continue;
        const len = Math.min(13, 4 + steep * 28) / steep;
        c.moveTo(x, y);
        c.lineTo(x - sx * len, y - sy * len);
      }
      c.strokeStyle = 'rgba(70,42,22,.36)';
      c.lineWidth = 1.1;
      c.setLineDash([]);
      c.stroke();
    }
  }

  // Vesi: syvä meri, rannassa vaalenevat vyöhykkeet ja musteviivat vanhojen merikarttojen tapaan
  const w = s.fill.water;
  units();
  if (w) {
    fill(w, '#3f7f88');
    if (s.shore) {
      c.save();
      c.clip(w);
      const reach = Math.min(34 * zoom, BUFFER * step * 0.95);
      for (const [d, color] of [[1, '#54939a'], [0.62, '#74b0ac'], [0.3, '#a6d2bf']] as const) {
        stroke(s.shore, 2 * reach * d + 1.4, 'rgba(24,62,74,.55)');
        stroke(s.shore, 2 * reach * d, color);
      }
      c.restore();
      stroke(s.shore, 4.5 * Math.max(0.6, zoom), 'rgba(248,232,184,.9)');
      stroke(s.shore, 1.8, '#27444a');
    }
  }
  stroke(s.line.stream, 4.4 * zoom, '#27444a');
  stroke(s.line.stream, 2.8 * zoom, '#74b0ac');
  stroke(s.line.river, 10 * zoom, '#27444a');
  stroke(s.line.river, 7 * zoom, '#74b0ac');

  scatter('water', [], 40, 11, (x, y, r) => {
    if (r > 0.6) return;
    for (const [dy, color] of [[1.4, 'rgba(18,54,66,.5)'], [0, 'rgba(226,246,232,.75)']] as const) {
      c.strokeStyle = color;
      c.lineWidth = 1.3;
      c.beginPath();
      c.arc(x - 5, y + dy, 5, Math.PI * 1.1, Math.PI * 1.9);
      c.arc(x + 5, y + dy, 5, Math.PI * 1.1, Math.PI * 1.9);
      c.stroke();
    }
  });
  const tufts = (area: string, types: number[], cell: number, salt: number, color: string) => scatter(area, types, cell, salt, (x, y, r) => {
    if (r > 0.6) return;
    c.strokeStyle = color;
    c.lineWidth = 1.2;
    c.beginPath();
    for (const d of [-3, 0, 3]) { c.moveTo(x + d * 0.4, y); c.lineTo(x + d, y - 5 - (d ? 0 : 2)); }
    c.stroke();
  });
  tufts('grass', [Cover.NONE], 38, 31, 'rgba(92,112,40,.6)');
  tufts('wetland', [Cover.WETLAND], 22, 41, 'rgba(30,78,68,.8)');

  // Tiet ja polut: pehmeä varjo, muste ja vaalea hiekka
  units();
  stroke(s.line.path, 4.4 * zoom, 'rgba(250,232,186,.55)');
  stroke(s.line.path, 2.2 * zoom, 'rgba(88,50,24,.9)', [5 * zoom, 4.5 * zoom]);
  stroke(s.line.road, 11 * zoom, 'rgba(60,35,15,.2)');
  stroke(s.line.highway, 16 * zoom, 'rgba(60,35,15,.2)');
  stroke(s.line.road, 7.4 * zoom, INK);
  stroke(s.line.highway, 11.5 * zoom, INK);
  stroke(s.line.road, 4.8 * zoom, '#ecd296');
  stroke(s.line.highway, 8.4 * zoom, '#e6bd74');
  stroke(s.line.highway, 1.2 * zoom, 'rgba(120,76,34,.6)', [7 * zoom, 6 * zoom]);

  /** Rakennusten taakse jäävä ala: puu ei saa kasvaa katolla. */
  const behind = new Path2D();
  // Talot rosoisina kallioina ja fantasiarakennuksina: varjo, lohkopinnat (valo luoteesta) ja muste
  if (z >= 15 && s.fill.building) {
    const lift = 3.2 * zoom / k, edge = 8 / k, x0 = ox / k - edge, y0 = oy / k - edge, x1 = (ox + SIZE) / k + edge, y1 = (oy + SIZE) / k + edge;
    const seen = s.rocks.filter((r) => r.x1 > x0 && r.x0 < x1 && r.y1 > y0 && r.y0 < y1);
    c.translate(lift, lift * 1.1);
    const plain = z < 16;
    if (plain) fill(s.fill.building, 'rgba(50,28,12,.45)'); else for (const r of seen) fill(r.art.outline, 'rgba(50,28,12,.45)');
    units();
    // Kaukaa lohkopinnat olisivat alle kuvapisteen kokoisia: riittää valoisa laki tummalla tyvellä.
    if (plain) {
      stroke(s.fill.building, 1.5, INK);
      fill(s.fill.building, STONE[1]);
      c.translate(-0.8 / k, -0.8 / k);
      fill(s.fill.building, STONE[3]);
      for (const r of seen) if (r.kind) fill(r.art.outline, ROOF[r.kind]);
      units();
    } else for (const r of seen) {
      if (!r.kind) fill(r.art.outline, STONE[1]);
      else stroke(r.art.outline, 1.5, INK);
      for (const [color, path] of r.art.tones) { fill(path, color); if (r.kind) stroke(path, 0.55 * zoom, INK); }
      if (!r.kind) stroke(r.art.outline, 1.5, INK);
      else for (const up of [0.5, 1]) behind.addPath(r.art.outline, new DOMMatrix().translate(0, -up * r.rise));
    }
  }

  // Puut viimeisenä, jotta metsä peittää hieman reunojaan
  const size = 8.5 * Math.max(0.65, zoom), trees = treeSprites(size * 2.5, dpr);
  /** Puulaji: lehtipuut ryppäinä, laji vaihtuu isommissa laikuissa eikä puu kerrallaan. gx, gy = maailman pikselit, r = arpa. */
  const spriteOf = (list: typeof trees, gx: number, gy: number, r: number) => {
    const grown = rnd(Math.floor(gx / 90), Math.floor(gy / 90), 53), leafy = r * 31 % 1 < (grown > 0.7 ? 0.75 : 0.1);
    return list[leafy ? 6 + Math.floor(r * 97 % 1 * 3) : Math.floor(r * 57 % 1 * 6)];
  };
  /** Tiet, vesi ja talot jätetään näkyviin. */
  const blocker = (margin: number, reach: number) => masked(margin, (m) => {
    m.lineWidth = reach / k;
    m.lineCap = m.lineJoin = 'round';
    for (const p of [s.line.road, s.line.highway, s.line.river]) if (p) m.stroke(p);
    for (const p of [w, s.fill.building, behind]) if (p) m.fill(p);
  });
  if (grove) {
    // Oikeat puut paikoillaan. Kaukaa ne eivät mahdu vierekkäin, joten jokaisesta ruudusta piirretään vain korkein.
    const tile = SIZE * step, crown = (h: number) => 2.2 + 0.17 * h, meters = tileMeters(coords.y, z) / SIZE;
    const tall = Math.max(size * 2.5, crown(18) / meters / 0.72), list = treeSprites(tall, dpr), cell = Math.max(8.5, tall * 0.42), reach = tall * 2;
    const wx = coords.x * SIZE, wy = coords.y * SIZE, taken = new Set<string>(), blocked = blocker(reach, Math.min(size * 1.4, 6 / meters)), spots: [number, number, number, number][] = [];
    for (const t of grove.trees) {
      const x = t.x * tile - ox, y = t.y * tile - oy;
      if (x < -reach || y < -reach || x > SIZE + reach || y > SIZE + reach) continue;
      const cx = Math.floor((x + wx) / cell), cy = Math.floor((y + wy) / cell), key = `${cx}|${cy}`;
      if (taken.has(key)) continue;
      taken.add(key);
      if (!blocked(x, y)) spots.push([x, y, crown(t.h) / crown(18), rnd(Math.round(x + wx), Math.round(y + wy), 57)]);
    }
    px();
    for (const [x, y, q, r] of spots.sort((a, b) => a[1] - b[1])) {
      const t = spriteOf(list, x + wx, y + wy, r);
      c.drawImage(t.img, x - (t.w * q) / 2, y - t.h * q * TREE_FOOT, t.w * q, t.h * q);
    }
  } else if (z >= 13) {
    const blocked = blocker(AREA_MARGIN, size * 2);
    scatter('wood', [Cover.FOREST, Cover.SPARSE], size * 1.75, 51, (x, y, r) => {
      const ux = (x + ox) / k, uy = (y + oy) / k;
      const sparse = s.cover?.at(ux / s.extent, uy / s.extent) === Cover.SPARSE;
      if (sparse && r * 7 % 1 > 0.3) return;   // harvapuustoinen alue
      if (blocked(x, y)) return;
      const t = spriteOf(trees, coords.x * SIZE + x, coords.y * SIZE + y, r), q = 0.78 + r * 0.42;
      c.drawImage(t.img, x - (t.w * q) / 2, y - t.h * q * TREE_FOOT, t.w * q, t.h * q);
    });
  }

  px();
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  for (const l of s.labels) {
    c.font = `${l.water ? 'italic ' : ''}700 ${l.big ? 21 : 15}px ${MAP_FONT}, Georgia, "Noto Serif", serif`;
    c.lineWidth = 5;
    c.lineJoin = 'round';
    c.strokeStyle = l.water ? 'rgba(20,56,68,.6)' : 'rgba(248,234,194,.92)';
    c.fillStyle = l.water ? '#e6f4e4' : '#4a1f14';
    const x = l.x * k - ox, y = l.y * k - oy;
    c.strokeText(l.text, x, y);
    c.fillText(l.text, x, y);
  }
}

let font: Promise<unknown> | null = null;
/** Paikannimien kirjasin. Hidas tai puuttuva kirjasin ei saa viivästyttää karttaa kauan. */
function mapFont(): Promise<unknown> {
  font ??= Promise.race([document.fonts?.load(`700 16px ${MAP_FONT}`).catch(() => null), new Promise((done) => setTimeout(done, 1500))]);
  return font;
}

const sheets = new Map<string, Promise<Sheet>>();
function sheet(z: number, x: number, y: number): Promise<Sheet> {
  const key = `${z}/${x}/${y}`;
  let s = sheets.get(key);
  if (!s) {
    const cover = loadCover(z, x, y).catch((e) => {
      console.warn('Maanpeitekartta ei toiminut', e);
      setTimeout(() => sheets.delete(key), 15000);
      return null;
    });
    // Ilman korkeuksia kartta piirtyy muuten samana, vain varjostus puuttuu
    const relief = loadRelief(z, x, y).catch((e) => { console.warn('Kartan korkeusvarjostus ei toiminut', e); return null; });
    s = Promise.all([loadTile(z, x, y), cover, relief, mapFont()]).then(([tile, c, r]) => prepare(tile, c, r, x, y));
    s.catch(() => sheets.delete(key));
    sheets.set(key, s);
    if (sheets.size > 40) sheets.delete(sheets.keys().next().value!);
  }
  return s;
}

const groves = new Map<string, Promise<Grove | null>>();
/** Oikeat puut läheltä katsottuun karttaan. Ilman niitä metsät piirretään maanpeitteestä arvotuilla puilla. */
function groveOf(x: number, y: number): Promise<Grove | null> {
  const key = `${x}/${y}`;
  let g = groves.get(key);
  if (!g) {
    g = loadGrove(x, y).catch((e) => {
      console.warn('Kartan puita ei saatu', e);
      setTimeout(() => groves.delete(key), 15000);
      return null;
    });
    groves.set(key, g);
    if (groves.size > 12) groves.delete(groves.keys().next().value!);
  }
  return g;
}

/** Aika, jonka tiilien piirto saa viedä yhdestä kuvasta (ms). Vähintään yksi tiili piirretään aina. */
const PAINT_BUDGET = 6;
const queue: { canvas: HTMLCanvasElement; run: () => void }[] = [];
let painting = false;
/** Tiilet piirretään muutama kuvaa kohden, jotta raahaus ja zoomaus eivät pysähdy, kun uusia tiilejä tulee kerralla monta. */
function enqueue(canvas: HTMLCanvasElement, run: () => void): void {
  queue.push({ canvas, run });
  if (painting) return;
  painting = true;
  requestAnimationFrame(paintQueue);
}
function paintQueue(): void {
  const t0 = performance.now();
  while (queue.length && performance.now() - t0 < PAINT_BUDGET) {
    const { canvas, run } = queue.shift()!;
    if (canvas.isConnected) run();   // jo pois vieritettyä tiiltä ei kannata piirtää
  }
  painting = queue.length > 0;
  if (painting) requestAnimationFrame(paintQueue);
}

const FantasyLayer = L.GridLayer.extend({
  createTile(this: L.GridLayer, coords: L.Coords, done: L.DoneCallback): HTMLElement {
    const canvas = document.createElement('canvas'), dpr = Math.min(2, Math.max(1, Math.ceil(window.devicePixelRatio || 1)));
    canvas.width = canvas.height = SIZE * dpr;
    const z = Math.min(coords.z, SOURCE_ZOOM), step = 2 ** (coords.z - z), c = canvas.getContext('2d')!;
    const tx = Math.floor(coords.x / step), ty = Math.floor(coords.y / step);
    Promise.all([sheet(z, tx, ty), coords.z > SOURCE_ZOOM ? groveOf(tx, ty) : null]).then(
      ([s, grove]) => enqueue(canvas, () => {
        try { paint(c, s, grove, coords.z, coords, dpr); } finally { done(undefined, canvas); }
      }),
      (e: Error) => {
        c.drawImage(paperTexture(), 0, 0, canvas.width, canvas.height);
        done(e, canvas);
      }
    );
    return canvas;
  },
}) as unknown as new (options: L.GridLayerOptions) => L.GridLayer;

export function fantasyLayer(attribution: string): L.GridLayer {
  return new FantasyLayer({ attribution, maxZoom: 20, noWrap: true });
}
