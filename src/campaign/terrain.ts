// Maasto: hakee alueen kohteet OpenStreetMapista ja muuttaa ne ruudukoksi, jossa joukot liikkuvat.
// Paikalliset koordinaatit ovat metrejä alueen keskeltä: x = itä, y = pohjoinen.

import { fromLocalMeters, toLocalMeters, type GeoCoordinate, type Vec2 } from '../core/geo';
import { insideShape, type GameArea } from '../core/gameArea';

export const CELL = 10;
/** Liikkeen kerroin korkeusluokan mukaan: tasainen, kukkula, vuori. */
export const RELIEF_SPEED = [1, 0.85, 0.6];
/** Metsän kulkukerroin tiheyden mukaan: 1 harva (reuna, pieni metsikkö), 2 tavallinen, 3 tiheä (yhtenäinen metsä). */
export const FOREST_SPEED = [0.55, 0.8, 0.6, 0.42];
/** Mäet: ylämäki hidastaa (1 / (1 + up × kaltevuus)), alamäki nopeuttaa enintään downMax. */
export const SLOPE = { up: 5, upMin: 0.4, down: 1.5, downMax: 0.25 };

export const T = { OPEN: 0, ROAD: 1, PATH: 2, FIELD: 3, FOREST: 4, WETLAND: 5, DITCH: 6, WATER: 7, HOUSE: 8, OUT: 9 };

// speed = liikkeen kerroin (0 = ei pääse)
// def = puolustajan lisäpuolustus lähitaistelussa, shot = lisäys kaukohyökkäyksen osumarajaan (metsä suojaa)
// food / hammers = tuotto minuutissa ruutua kohden, kun ruutu on oman rakennuksen keruualueella
export const TERRAIN = [
  { name: 'avomaa', speed: 1, def: 0, shot: 0, food: 0.2, hammers: 0, color: [200, 200, 150] },
  { name: 'tie', speed: 1.6, def: 0, shot: 0, food: 0, hammers: 0, color: [240, 200, 90] },
  { name: 'polku', speed: 1.25, def: 0, shot: 0, food: 0, hammers: 0, color: [205, 160, 100] },
  { name: 'pelto', speed: 0.8, def: 0, shot: 0, food: 1, hammers: 0, color: [225, 215, 95] },
  { name: 'metsä', speed: 0.55, def: 1, shot: 1, food: 0.1, hammers: 1, color: [40, 120, 55] },
  { name: 'suo', speed: 0.35, def: 0, shot: 0, food: 0.2, hammers: 0, color: [110, 130, 110] },
  { name: 'oja', speed: 0.3, def: -1, shot: 0, food: 0.2, hammers: 0, color: [90, 170, 220] },
  { name: 'vesi', speed: 0, def: 0, shot: 0, food: 0.8, hammers: 0, color: [40, 100, 200] },
  { name: 'rakennus', speed: 0, def: 0, shot: 0, food: 0, hammers: 0, color: [120, 90, 80] },
  { name: 'reuna', speed: 0, def: 0, shot: 0, food: 0, hammers: 0, color: [30, 40, 30] },
];

/** Alueen muoto ruudukkoon: muodon ulkopuoliset ruudut reunaksi (ei kulkua, ei rakentamista). */
export function applyShape(cells: Uint8Array, area: Pick<GameArea, 'sizeMeters' | 'shape' | 'poly'>): Uint8Array {
  if (area.shape === 'square') return cells;
  const g = new Grid(area.sizeMeters, cells);
  for (let i = 0; i < cells.length; i++) if (!insideShape(area.shape, g.size, g.center(i), area.poly)) cells[i] = T.OUT;
  return cells;
}

/** OpenStreetMapin kohde Overpass-vastauksessa (out geom). */
type Geometry = ({ lat: number; lon: number } | null)[];
export interface OsmElement {
  type: string;
  tags?: Record<string, string>;
  geometry?: Geometry;
  members?: { type: string; geometry?: Geometry }[];
}
type Line = Vec2[];
type HeapItem = [number, number];

export class Grid {
  readonly n: number;
  readonly size: number;
  readonly cells: Uint8Array;
  /** Korkeusluokka ruuduittain: 0 tasainen, 1 kukkula, 2 vuori (relief.ts). */
  readonly relief: Uint8Array;

  /** Tasoitettu maanpinnan korkeus (m) ruuduittain, jos korkeusmalli saatiin. */
  readonly ground: Float32Array | null;
  /** Metsän tiheys ruuduittain (0 = ei metsää, 1–3), laskettu metsän yhtenäisyydestä 50 m ikkunassa. */
  readonly dense: Uint8Array;

  constructor(size: number, cells?: Uint8Array, relief?: Uint8Array, ground?: Float32Array | null) {
    this.n = Math.round(size / CELL);
    this.size = this.n * CELL;
    this.cells = cells || new Uint8Array(this.n * this.n);
    this.relief = relief && relief.length === this.n * this.n ? relief : new Uint8Array(this.n * this.n);
    this.ground = ground && ground.length === this.n * this.n ? ground : null;
    this.dense = new Uint8Array(this.n * this.n);
    this.refreshDensity();
  }

  /** Metsän tiheys: mitä suurempi osa ympäröivistä ruuduista (5 × 5) on metsää, sitä tiheämpää. */
  refreshDensity(): void {
    const n = this.n, c = this.cells, F = T.FOREST;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x;
      if (c[i] !== F) { this.dense[i] = 0; continue; }
      let f = 0, all = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= n || yy >= n) continue;
        all++;
        if (c[yy * n + xx] === F) f++;
      }
      const share = f / all;
      this.dense[i] = share >= 0.9 ? 3 : share >= 0.55 ? 2 : 1;
    }
  }

  /** Maanpinnan korkeus pisteessä (m), tai 0 ilman korkeusmallia. */
  heightAt(p: Vec2): number { return this.ground ? this.ground[this.index(p)] : 0; }

  /** Mäen kerroin liikkeelle suuntaan (dx, dy): ylämäki hidastaa, alamäki nopeuttaa. */
  slopeFactor(p: Vec2, dx: number, dy: number): number {
    if (!this.ground) return 1;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return 1;
    const ahead = { x: Math.max(-this.size / 2, Math.min(this.size / 2, p.x + (dx / len) * CELL)), y: Math.max(-this.size / 2, Math.min(this.size / 2, p.y + (dy / len) * CELL)) };
    const grade = (this.heightAt(ahead) - this.heightAt(p)) / CELL;
    if (grade >= 0) return Math.max(SLOPE.upMin, 1 / (1 + SLOPE.up * grade));
    return 1 + Math.min(SLOPE.downMax, SLOPE.down * -grade);
  }
  col(v: number): number { return Math.min(this.n - 1, Math.max(0, Math.floor((v + this.size / 2) / CELL))); }
  index(p: Vec2): number { return this.col(p.y) * this.n + this.col(p.x); }
  center(i: number): Vec2 { return { x: (i % this.n + 0.5) * CELL - this.size / 2, y: (Math.floor(i / this.n) + 0.5) * CELL - this.size / 2 }; }
  inside(p: Vec2): boolean { return Math.abs(p.x) <= this.size / 2 && Math.abs(p.y) <= this.size / 2; }
  type(p: Vec2): number { return this.cells[this.index(p)]; }
  info(p: Vec2) { return TERRAIN[this.type(p)]; }
  level(p: Vec2): number { return this.relief[this.index(p)]; }
  /** Liikkeen kerroin: maasto ja korkeus. Korkeusmallin kanssa mäet lasketaan suunnan mukaan (slopeFactor), ilman sitä kukkula ja vuori hidastavat aina. */
  speedAt(i: number): number {
    const c = this.cells[i], base = c === T.FOREST ? FOREST_SPEED[this.dense[i]] : TERRAIN[c].speed;
    return this.ground ? base : base * RELIEF_SPEED[this.relief[i]];
  }
  passable(i: number): boolean { return TERRAIN[this.cells[i]].speed > 0; }

  nearestPassable(i: number): number {
    if (this.passable(i)) return i;
    const c = this.center(i);
    let best = -1, bd = Infinity;
    for (let j = 0; j < this.cells.length; j++) {
      if (!this.passable(j)) continue;
      const q = this.center(j), d = (q.x - c.x) ** 2 + (q.y - c.y) ** 2;
      if (d < bd) { bd = d; best = j; }
    }
    return best;
  }

  /** Naapurit, joihin pääsee. Viistoon ei saa oikaista esteen kulman yli. */
  neighbours(i: number, out: number[]): number[] {
    const n = this.n, x = i % n, y = (i - x) / n;
    out.length = 0;
    const w = x > 0 && this.passable(i - 1), e = x < n - 1 && this.passable(i + 1);
    const s = y > 0 && this.passable(i - n), t = y < n - 1 && this.passable(i + n);
    if (w) out.push(i - 1);
    if (e) out.push(i + 1);
    if (s) out.push(i - n);
    if (t) out.push(i + n);
    if (w && s && this.passable(i - n - 1)) out.push(i - n - 1);
    if (e && s && this.passable(i - n + 1)) out.push(i - n + 1);
    if (w && t && this.passable(i + n - 1)) out.push(i + n - 1);
    if (e && t && this.passable(i + n + 1)) out.push(i + n + 1);
    return out;
  }

  /**
   * Lyhin kuljettava reitti ruudusta toiseen metreinä mitattuna (A*, maaston hidastus ei vaikuta).
   * Palauttaa ruudut alusta loppuun, tai null, jos perille ei pääse.
   */
  shortestPath(from: number, to: number): number[] | null {
    if (from < 0 || to < 0 || !this.passable(from) || !this.passable(to)) return null;
    const n = this.n, cost = new Float32Array(this.cells.length).fill(Infinity), prev = new Int32Array(this.cells.length).fill(-1);
    const tx = to % n, ty = Math.floor(to / n), nb: number[] = [];
    const ahead = (i: number) => {
      const dx = Math.abs(i % n - tx), dy = Math.abs(Math.floor(i / n) - ty);
      return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
    };
    const heap: HeapItem[] = [[ahead(from), from]];
    cost[from] = 0;
    while (heap.length) {
      const [d, i] = pop(heap);
      if (i === to) {
        const out = [to];
        for (let j = to; j !== from; ) out.push(j = prev[j]);
        return out.reverse();
      }
      if (d > cost[i] + ahead(i) + 1e-3) continue;
      for (const j of this.neighbours(i, nb)) {
        const diag = i % n !== j % n && Math.floor(i / n) !== Math.floor(j / n), nd = cost[i] + (diag ? Math.SQRT2 : 1);
        if (nd < cost[j] - 1e-3) { cost[j] = nd; prev[j] = i; push(heap, [nd + ahead(j), j]); }
      }
    }
    return null;
  }

  /** Matka-aika joka ruudusta kohteeseen (Dijkstra). Yksi kenttä palvelee kaikkia samaan paikkaan kulkevia. */
  distanceField(target: number): Float32Array {
    const dist = new Float32Array(this.cells.length).fill(Infinity);
    if (target < 0) return dist;
    const heap: HeapItem[] = [[0, target]], nb: number[] = [], n = this.n;
    dist[target] = 0;
    while (heap.length) {
      const [d, i] = pop(heap);
      if (d > dist[i] + 1e-3) continue;
      for (const j of this.neighbours(i, nb)) {
        const diag = i % n !== j % n && Math.floor(i / n) !== Math.floor(j / n);
        const step = CELL * (diag ? Math.SQRT2 : 1) * 0.5 * (1 / this.speedAt(i) + 1 / this.speedAt(j));
        const nd = dist[i] + step;
        if (nd < dist[j] - 1e-3) { dist[j] = nd; push(heap, [nd, j]); }
      }
    }
    return dist;
  }

  shares() {
    const count = TERRAIN.map(() => 0);
    for (const c of this.cells) count[c]++;
    return count.map((c, i) => ({ type: i, name: TERRAIN[i].name, share: c / this.cells.length }))
      .filter(s => s.share > 0.005).sort((a, b) => b.share - a.share);
  }
}

function push(h: HeapItem[], v: HeapItem): void {
  let i = h.push(v) - 1;
  while (i > 0) { const p = (i - 1) >> 1; if (h[p][0] <= v[0]) break; h[i] = h[p]; i = p; }
  h[i] = v;
}
function pop(h: HeapItem[]): HeapItem {
  const top = h[0], v = h.pop()!;
  if (h.length) {
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= h.length) break;
      if (c + 1 < h.length && h[c + 1][0] < h[c][0]) c++;
      if (h[c][0] >= v[0]) break;
      h[i] = h[c]; i = c;
    }
    h[i] = v;
  }
  return top;
}

// ---------- OpenStreetMap ----------

const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

export function overpassQuery(center: GeoCoordinate, size: number): string {
  const h = size / 2 + 20, a = fromLocalMeters(center, { x: -h, y: -h }), b = fromLocalMeters(center, { x: h, y: h });
  const box = [a.lat, a.lon, b.lat, b.lon].map(v => v.toFixed(5)).join(',');
  const areas = ['["natural"~"^(water|wood|wetland|scrub)$"]', '["landuse"~"^(forest|farmland|meadow|grass|orchard|basin|reservoir)$"]', '["waterway"="riverbank"]'];
  return `[out:json][timeout:25][maxsize:67108864];(way["highway"](${box});way["waterway"](${box});way["natural"="coastline"](${box});way["building"](${box});`
    + areas.map(f => `way${f}(${box});relation${f}(${box});`).join('') + ');out geom;';
}

/**
 * Julkiset palvelimet ovat usein ruuhkaisia, joten kokeillaan niitä limittäin: seuraava otetaan mukaan,
 * kun edellinen epäonnistuu tai viipyy. Ensimmäinen kelvollinen vastaus voittaa ja muut perutaan.
 */
export async function fetchFromOverpass(center: GeoCoordinate, size: number, wait = 6000, base?: BaseTerrain): Promise<Grid> {
  const abort = new AbortController(), body = overpassQuery(center, size), tries = [...SERVERS, ...SERVERS];
  const ask = async (url: string): Promise<OsmElement[]> => {
    const r = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: body }), signal: abort.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = (await r.json()) as { remark?: string; elements?: OsmElement[] };
    if (!data.elements || (data.remark && /error|timed out/i.test(data.remark))) throw new Error(data.remark ?? 'Tyhjä vastaus');
    return data.elements;
  };
  const limit = setTimeout(() => abort.abort(), 60000);
  try {
    const running: Promise<OsmElement[]>[] = [];
    let done = false;
    for (const url of tries) {
      if (done) break;
      const request = ask(url);
      running.push(request);
      await new Promise<void>((next) => {
        const timer = setTimeout(next, wait);
        request.catch(() => setTimeout(next, wait / 6));
        Promise.any(running).then(() => { done = true; clearTimeout(timer); next(); }, () => {});
      });
    }
    return buildGrid(center, size, await Promise.any(running), base);
  } finally {
    clearTimeout(limit);
    abort.abort();
  }
}

/** Maasto, jonka päälle OpenStreetMapin kohteet piirretään (esim. maanpeitekartan metsät). */
export type BaseTerrain = (p: GeoCoordinate) => number;

export function buildGrid(center: GeoCoordinate, size: number, elements: OsmElement[], base?: BaseTerrain): Grid {
  const g = new Grid(size);
  if (base) g.cells.forEach((_, i) => { g.cells[i] = base(fromLocalMeters(center, g.center(i))); });
  const pts = (geom?: Geometry): Line => (geom ?? []).flatMap(p => (p ? [toLocalMeters(center, p)] : []));
  const rings = (el: OsmElement): Line[] => el.type === 'relation'
    ? joinRings((el.members ?? []).filter(m => m.type === 'way').map(m => pts(m.geometry)))
    : [pts(el.geometry)];
  type Test = (t: Record<string, string>) => boolean;
  const each = (test: Test, fn: (el: OsmElement) => void) => { for (const el of elements) if (test(el.tags ?? {})) fn(el); };
  const area = (type: number, test: Test) => each(test, el => {
    const r = rings(el).filter(q => q.length > 3 && same(q[0], q[q.length - 1]));
    if (r.length) fillRings(g, r, type);
  });
  const line = (type: number, test: Test) => each(test, el => { if (el.type === 'way') drawLine(g, pts(el.geometry), type); });

  // Myöhemmin piirretty voittaa: tie kulkee sillalla veden yli.
  area(T.FIELD, t => /^(farmland|meadow|grass|orchard)$/.test(t.landuse));
  area(T.FOREST, t => t.landuse === 'forest' || /^(wood|scrub)$/.test(t.natural));
  area(T.WETLAND, t => t.natural === 'wetland');
  fillSea(g, elements.filter(e => e.type === 'way' && e.tags?.natural === 'coastline').map(e => pts(e.geometry)));
  area(T.WATER, t => t.natural === 'water' || t.waterway === 'riverbank' || /^(basin|reservoir)$/.test(t.landuse));
  line(T.DITCH, t => /^(stream|ditch|drain)$/.test(t.waterway) && !t.tunnel);
  line(T.WATER, t => /^(river|canal)$/.test(t.waterway) && !t.tunnel);
  area(T.HOUSE, t => !!t.building && t.building !== 'no');
  // Pienetkin talot ovat esteitä (kuin kallioita, yli vain lentäen): myös kulmapisteiden ruudut, vaikka ruudun keskipiste jää ulos.
  each(t => !!t.building && t.building !== 'no', el => {
    for (const q of rings(el)) for (const v of q) if (g.inside(v)) g.cells[g.index(v)] = T.HOUSE;
  });
  const trail = /^(path|footway|track|cycleway|bridleway|steps)$/;
  line(T.PATH, t => trail.test(t.highway));
  line(T.ROAD, t => !!t.highway && !trail.test(t.highway) && !/^(proposed|construction|platform|corridor)$/.test(t.highway));
  return g;
}

const same = (a: Vec2, b: Vec2) => Math.abs(a.x - b.x) < 0.05 && Math.abs(a.y - b.y) < 0.05;

/** Relaation reuna voi olla monessa osassa; liitetään osat suljetuiksi renkaiksi. */
export function joinRings(parts: Line[]): Line[] {
  const left = parts.filter(p => p.length > 1).map(p => p.slice()), out: Line[] = [];
  while (left.length) {
    let ring = left.pop()!;
    while (!same(ring[0], ring[ring.length - 1])) {
      const end = ring[ring.length - 1];
      const i = left.findIndex(p => same(p[0], end) || same(p[p.length - 1], end));
      if (i < 0) break;
      const next = left.splice(i, 1)[0];
      if (!same(next[0], end)) next.reverse();
      ring = ring.concat(next.slice(1));
    }
    out.push(ring);
  }
  return out;
}

function fillRings(g: Grid, rings: Line[], type: number): void {
  for (let row = 0; row < g.n; row++) {
    const y = (row + 0.5) * CELL - g.size / 2, xs: number[] = [];
    for (const r of rings) for (let i = 1; i < r.length; i++) {
      const a = r[i - 1], b = r[i];
      if ((a.y > y) !== (b.y > y)) xs.push(a.x + (y - a.y) / (b.y - a.y) * (b.x - a.x));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil((xs[k] + g.size / 2) / CELL - 0.5));
      const to = Math.min(g.n - 1, Math.floor((xs[k + 1] + g.size / 2) / CELL - 0.5));
      for (let c = from; c <= to; c++) g.cells[row * g.n + c] = type;
    }
  }
}

/** Kulkee viivan lyhyin askelin. visit(piste, suunta) vain alueen sisällä. */
function walk(g: Grid, p: Line, visit: (q: Vec2, dir: Vec2) => void): void {
  const h = g.size / 2;
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1], b = p[i], len = Math.hypot(b.x - a.x, b.y - a.y);
    if (!len || Math.max(a.x, b.x) < -h || Math.min(a.x, b.x) > h || Math.max(a.y, b.y) < -h || Math.min(a.y, b.y) > h) continue;
    const steps = Math.ceil(len / (CELL / 4)), dir = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    for (let s = 0; s <= steps; s++) {
      const q = { x: a.x + (b.x - a.x) * s / steps, y: a.y + (b.y - a.y) * s / steps };
      if (g.inside(q)) visit(q, dir);
    }
  }
}

function drawLine(g: Grid, p: Line, type: number): void { walk(g, p, q => { g.cells[g.index(q)] = type; }); }

/** Merta ei ole OSM:ssä alueena, vain rantaviivana, jonka oikealla puolella on vesi. Täytetään siitä käsin. */
function fillSea(g: Grid, lines: Line[]): void {
  const shore = new Uint8Array(g.cells.length), votes = new Int32Array(g.cells.length);
  for (const l of lines) walk(g, l, q => { shore[g.index(q)] = 1; });
  for (const l of lines) walk(g, l, (q, d) => {
    for (const side of [1, -1]) {
      const p = { x: q.x + d.y * CELL * 1.5 * side, y: q.y - d.x * CELL * 1.5 * side };
      if (g.inside(p)) votes[g.index(p)] += side;
    }
  });
  const sea = new Int8Array(g.cells.length), queue: number[] = [];
  for (let i = 0; i < votes.length; i++) if (votes[i] && !shore[i]) { sea[i] = Math.sign(votes[i]); queue.push(i); }
  for (let k = 0; k < queue.length; k++) {
    const i = queue[k], x = i % g.n;
    for (const j of [x > 0 ? i - 1 : -1, x < g.n - 1 ? i + 1 : -1, i - g.n, i + g.n]) {
      if (j < 0 || j >= sea.length || sea[j] || shore[j]) continue;
      sea[j] = sea[i];
      queue.push(j);
    }
  }
  for (let i = 0; i < sea.length; i++) if (sea[i] > 0) g.cells[i] = T.WATER;
}
