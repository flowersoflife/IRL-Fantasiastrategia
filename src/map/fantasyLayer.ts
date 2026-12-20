import type { VectorTile } from '@mapbox/vector-tile';
import L from 'leaflet';
import { Cover, CoverTile, loadCover } from './landCover';
import { loadTile } from './vectorSource';

/**
 * Pergamenttikartta: piirretään OpenStreetMapin vektoritiedoista vanhan käsin piirretyn kartan tyyliin.
 * Symbolit (puut, aallot, korret) sijoitetaan koko maailman pikseliruudukkoon, joten ne jatkuvat saumatta ruudusta toiseen.
 */
const INK = '#4a3220';
const SIZE = 256;
const SOURCE_ZOOM = 14;
const PLACES = /^(city|town|village|hamlet|suburb|quarter|neighbourhood|island|islet|isolated_dwelling)$/;

interface Sheet {
  extent: number;
  fill: Record<string, Path2D>;
  line: Record<string, Path2D>;
  cover: CoverTile | null;
  coverTint: HTMLCanvasElement | null;
  labels: { text: string; x: number; y: number; big: boolean; water: boolean }[];
}

function prepare(tile: VectorTile, cover: CoverTile | null): Sheet {
  const s: Sheet = { extent: 4096, fill: {}, line: {}, cover, coverTint: cover && tint(cover), labels: [] };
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
        l.forEach((p, k) => (k ? path.lineTo(p.x, p.y) : path.moveTo(p.x, p.y)));
        if (f.type === 3) path.closePath();
      }
    }
  }
  return s;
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
  [Cover.FOREST]: [96, 122, 58, 107], [Cover.SPARSE]: [140, 150, 80, 75], [Cover.FIELD]: [222, 178, 74, 97],
  [Cover.WETLAND]: [110, 140, 120, 100], [Cover.ROCK]: [130, 120, 105, 95],
};
/** Maanpeite pienenä värikuvana. Suurennettuna sen reunat pehmenevät vesivärimäisiksi. */
function tint(cover: CoverTile): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = CoverTile.full;
  const c = canvas.getContext('2d')!, img = c.createImageData(CoverTile.full, CoverTile.full);
  cover.cells.forEach((type, i) => { if (COVER_TINTS[type]) img.data.set(COVER_TINTS[type], i * 4); });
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
  c.fillStyle = '#ecdcb4';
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

const TINTS: [string, string][] = [
  ['grass', 'rgba(160,170,85,.35)'], ['farmland', 'rgba(222,178,74,.38)'], ['wood', 'rgba(96,122,58,.42)'],
  ['wetland', 'rgba(110,140,120,.4)'], ['rock', 'rgba(130,120,105,.4)'], ['sand', 'rgba(240,215,140,.6)'],
];

function paint(c: CanvasRenderingContext2D, s: Sheet, z: number, coords: L.Coords, dpr: number): void {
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
  const drawn = ['grass', 'farmland', 'wood', 'wetland', 'water'].flatMap((name) => s.fill[name] ?? []);
  /** Symbolit ruudukkoon niihin kohtiin, jotka osuvat alueeseen. */
  const scatter = (area: Path2D | undefined, types: number[], cell: number, salt: number, draw: (x: number, y: number, r: number) => void) => {
    if (!area && !s.cover) return;
    const gx = coords.x * SIZE, gy = coords.y * SIZE, spots: [number, number, number][] = [];
    for (let row = Math.floor(gy / cell) - 1; row <= Math.floor((gy + SIZE) / cell) + 1; row++) {
      for (let col = Math.floor(gx / cell) - 1; col <= Math.floor((gx + SIZE) / cell) + 1; col++) {
        const x = (col + 0.15 + rnd(col, row, salt) * 0.7) * cell - gx, y = (row + 0.15 + rnd(col, row, salt + 1) * 0.7) * cell - gy;
        c.setTransform(1, 0, 0, 1, 0, 0);
        const ux = (x + ox) / k, uy = (y + oy) / k;
        // OpenStreetMapiin piirretty alue voittaa maanpeitekartan, kuten pelin säännöissäkin
        const inCover = types.includes(s.cover?.at(ux / s.extent, uy / s.extent) ?? Cover.NONE) && !drawn.some((p) => p !== area && c.isPointInPath(p, ux, uy));
        if (inCover || (area && c.isPointInPath(area, ux, uy))) spots.push([x, y, rnd(col, row, salt + 2)]);
      }
    }
    px();
    c.setLineDash([]);
    for (const [x, y, r] of spots.sort((a, b) => a[1] - b[1])) draw(x, y, r);
  };

  px();
  c.drawImage(paperTexture(), 0, 0, SIZE, SIZE);
  c.lineCap = c.lineJoin = 'round';
  if (s.coverTint) {
    const cell = (SIZE * step) / CoverTile.n, at = -CoverTile.margin * cell;
    c.imageSmoothingEnabled = true;
    c.drawImage(s.coverTint, at - ox, at - oy, CoverTile.full * cell, CoverTile.full * cell);
  }
  units();
  for (const [kind, color] of TINTS) fill(s.fill[kind], color);
  stroke(s.fill.farmland, 1, 'rgba(120,85,35,.45)', [5, 4]);

  // Vesi: tumma ranta ja sen sisällä vaaleneva reunus
  const w = s.fill.water;
  if (w) {
    fill(w, '#9dbdb5');
    c.save();
    c.clip(w);
    stroke(w, 26 * zoom, 'rgba(60,105,110,.16)');
    stroke(w, 13 * zoom, 'rgba(60,105,110,.22)');
    c.restore();
    stroke(w, 1.8, '#37565a');
  }
  stroke(s.line.stream, 2.6 * zoom, '#5f8f90');
  stroke(s.line.river, 9 * zoom, '#37565a');
  stroke(s.line.river, 6.5 * zoom, '#9dbdb5');

  scatter(w, [], 46, 11, (x, y, r) => {
    if (r > 0.55) return;
    c.strokeStyle = 'rgba(45,80,85,.6)';
    c.lineWidth = 1.1;
    c.beginPath();
    c.arc(x - 4, y, 4, Math.PI * 1.1, Math.PI * 1.9);
    c.arc(x + 4, y, 4, Math.PI * 1.1, Math.PI * 1.9);
    c.stroke();
  });
  const tufts = (area: Path2D | undefined, types: number[], cell: number, salt: number, color: string) => scatter(area, types, cell, salt, (x, y, r) => {
    if (r > 0.6) return;
    c.strokeStyle = color;
    c.lineWidth = 1;
    c.beginPath();
    for (const d of [-3, 0, 3]) { c.moveTo(x + d * 0.4, y); c.lineTo(x + d, y - 5 - (d ? 0 : 2)); }
    c.stroke();
  });
  tufts(s.fill.farmland, [Cover.FIELD], 26, 21, 'rgba(125,88,25,.6)');
  tufts(s.fill.grass, [], 44, 31, 'rgba(85,100,40,.55)');
  tufts(s.fill.wetland, [Cover.WETLAND], 24, 41, 'rgba(45,85,75,.75)');

  // Tiet ja polut musteella
  units();
  stroke(s.line.path, 2 * zoom, 'rgba(96,60,30,.85)', [5 * zoom, 4 * zoom]);
  stroke(s.line.road, 7 * zoom, INK);
  stroke(s.line.highway, 11 * zoom, INK);
  stroke(s.line.road, 4.6 * zoom, '#dcbf85');
  stroke(s.line.highway, 8 * zoom, '#d9a860');

  // Talot: varjo, seinä ja katto
  if (z >= 15 && s.fill.building) {
    const b = s.fill.building;
    c.translate(2.5 * zoom / k, 3 * zoom / k);
    fill(b, 'rgba(60,35,15,.4)');
    units();
    fill(b, '#b5654a');
    stroke(b, 1.2, INK);
  }

  // Puut viimeisenä, jotta metsä peittää hieman reunojaan
  const size = 8.5 * Math.max(0.65, zoom);
  if (z >= 13) scatter(s.fill.wood, [Cover.FOREST, Cover.SPARSE], size * 2.1, 51, (x, y, r) => {
    // Tiet, vesi ja talot jätetään näkyviin
    c.setTransform(1, 0, 0, 1, 0, 0);
    const ux = (x + ox) / k, uy = (y + oy) / k;
    const sparse = s.cover?.at(ux / s.extent, uy / s.extent) === Cover.SPARSE;
    if (sparse && r * 7 % 1 > 0.3) return;   // harvapuustoinen alue
    c.lineWidth = (size * 2) / k;
    c.setLineDash([]);
    const onRoad = [s.line.road, s.line.highway, s.line.river].some((p) => p && c.isPointInStroke(p, ux, uy));
    const blocked = onRoad || [w, s.fill.building].some((p) => p && c.isPointInPath(p, ux, uy));
    px();
    if (blocked) return;
    const h = size * (0.85 + r * 0.5);
    c.strokeStyle = INK;
    c.lineWidth = 1;
    c.fillStyle = r < 0.5 ? '#6f8548' : '#5d7640';
    c.beginPath();
    if (r < 0.7) {
      c.moveTo(x, y - h * 1.5);
      c.lineTo(x + h * 0.6, y);
      c.lineTo(x - h * 0.6, y);
      c.closePath();
    } else {
      c.arc(x, y - h * 0.7, h * 0.6, 0, Math.PI * 2);
    }
    c.fill();
    c.stroke();
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x, y + h * 0.3);
    c.stroke();
  });

  px();
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  for (const l of s.labels) {
    c.font = `${l.water ? 'italic ' : 'bold '}${l.big ? 20 : 15}px Georgia, "Palatino Linotype", "Noto Serif", serif`;
    c.lineWidth = 4;
    c.strokeStyle = l.water ? 'rgba(190,212,203,.85)' : 'rgba(240,226,190,.9)';
    c.fillStyle = l.water ? '#2d5358' : '#3a2413';
    const x = l.x * k - ox, y = l.y * k - oy;
    c.strokeText(l.text, x, y);
    c.fillText(l.text, x, y);
  }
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
    s = Promise.all([loadTile(z, x, y), cover]).then(([tile, c]) => prepare(tile, c));
    s.catch(() => sheets.delete(key));
    sheets.set(key, s);
    if (sheets.size > 40) sheets.delete(sheets.keys().next().value!);
  }
  return s;
}

const FantasyLayer = L.GridLayer.extend({
  createTile(this: L.GridLayer, coords: L.Coords, done: L.DoneCallback): HTMLElement {
    const canvas = document.createElement('canvas'), dpr = Math.min(2, Math.max(1, Math.ceil(window.devicePixelRatio || 1)));
    canvas.width = canvas.height = SIZE * dpr;
    const z = Math.min(coords.z, SOURCE_ZOOM), step = 2 ** (coords.z - z), c = canvas.getContext('2d')!;
    sheet(z, Math.floor(coords.x / step), Math.floor(coords.y / step)).then(
      (s) => {
        paint(c, s, coords.z, coords, dpr);
        done(undefined, canvas);
      },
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
