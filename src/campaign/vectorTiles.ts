import type { VectorTile } from '@mapbox/vector-tile';
import { GameArea } from '../core/gameArea';
import { toLocalMeters, type GeoCoordinate, type Vec2 } from '../core/geo';
import type { House } from '../view3d/houses';
import { loadCanopy } from '../map/canopy';
import { Cover, loadCover } from '../map/landCover';
import { canopyShare } from '../map/trees';
import { loadTile } from '../map/vectorSource';
import { buildGrid, fetchFromOverpass, T, type BaseTerrain, type Grid, type OsmElement } from './terrain';

/**
 * OpenStreetMapin tiedot vektoritiilinä OpenFreeMapista (maksuton, ei avainta, OpenMapTiles-rakenne).
 * Tiilet tulevat sisällönjakeluverkosta, joten ne toimivat varmemmin kuin Overpass, joka jää varalle.
 */
const Z = 14;

type Tags = Record<string, string>;
const COVER: Record<string, Tags> = {
  wood: { natural: 'wood' },
  grass: { landuse: 'meadow' },
  farmland: { landuse: 'farmland' },
  wetland: { natural: 'wetland' },
};

/** Tiilen kohteen luokka peliä varten OSM-tageiksi, tai null, jos kohde ei vaikuta maastoon. */
function tagsFor(layer: string, p: Record<string, unknown>): Tags | null {
  const cls = String(p.class ?? '');
  switch (layer) {
    case 'landcover':
      return COVER[cls] ?? null;
    case 'water':
      return p.brunnel === 'tunnel' ? null : { natural: 'water' };
    case 'waterway':
      return p.brunnel === 'tunnel' ? null : { waterway: cls };
    case 'building':
      return { building: 'yes' };
    case 'transportation':
      if (/^(path|track)$/.test(cls)) return { highway: cls };
      return /^(motorway|trunk|primary|secondary|tertiary|minor|service|busway)$/.test(cls) ? { highway: cls } : null;
    default:
      return null;
  }
}

const tileX = (lon: number) => ((lon + 180) / 360) * 2 ** Z;
const tileY = (lat: number) => ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** Z;
const toGeo = (x: number, y: number): GeoCoordinate => ({
  lon: (x / 2 ** Z) * 360 - 180,
  lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** Z))) * 180) / Math.PI,
});

export function tilesFor(center: GeoCoordinate, size: number): { x: number; y: number }[] {
  const [sw, ne] = new GameArea(center, size).bounds(), out = [];
  for (let x = Math.floor(tileX(sw.lon)); x <= Math.floor(tileX(ne.lon)); x++) {
    for (let y = Math.floor(tileY(ne.lat)); y <= Math.floor(tileY(sw.lat)); y++) out.push({ x, y });
  }
  return out;
}

export function tileElements(tile: VectorTile, x: number, y: number): OsmElement[] {
  const out: OsmElement[] = [];
  for (const [name, layer] of Object.entries(tile.layers)) {
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i), tags = tagsFor(name, f.properties);
      if (!tags || f.type === 1) continue;
      const lines = f.loadGeometry().map((l) => l.map((p) => toGeo(x + p.x / layer.extent, y + p.y / layer.extent)));
      if (f.type === 3) out.push({ type: 'relation', tags, members: lines.map((geometry) => ({ type: 'way', geometry })) });
      else for (const geometry of lines) out.push({ type: 'way', tags, geometry });
    }
  }
  return out;
}

const COVER_TERRAIN: Record<number, number> = { [Cover.FOREST]: T.FOREST, [Cover.FIELD]: T.FIELD, [Cover.WETLAND]: T.WETLAND };

/** Maanpeitekartan metsät, pellot ja kosteikot. Ilman sitä käytetään pelkkää OpenStreetMapia. */
async function coverTerrain(center: GeoCoordinate, size: number): Promise<BaseTerrain | undefined> {
  try {
    const tiles = new Map(await Promise.all(tilesFor(center, size).map(async ({ x, y }) => [`${x}/${y}`, await loadCover(Z, x, y)] as const)));
    return (p) => {
      const tx = tileX(p.lon), ty = tileY(p.lat), x = Math.floor(tx), y = Math.floor(ty);
      return COVER_TERRAIN[tiles.get(`${x}/${y}`)?.at(tx - x, ty - y) ?? Cover.NONE] ?? T.OPEN;
    };
  } catch (e) {
    console.warn('Maanpeitekartta ei toiminut, metsiä voi puuttua', e);
    return undefined;
  }
}

/** Latvuston osuus, josta ruutu on metsää, ja osuus, jonka alla metsä on hakattu aukeaksi. */
const WOODED = 0.4, CLEARED = 0.1;

/** Metsän rajat laserkeilatusta latvustosta: pelin metsä on siellä, missä puut oikeasti ovat. */
export function applyCanopy(g: Grid, share: Float32Array): Grid {
  g.cells.forEach((c, i) => {
    if ((c === T.OPEN || c === T.FIELD) && share[i] >= WOODED) g.cells[i] = T.FOREST;
    else if (c === T.FOREST && share[i] < CLEARED) g.cells[i] = T.OPEN;
  });
  g.refreshDensity();
  return g;
}

export async function fetchTerrain(center: GeoCoordinate, size: number): Promise<Grid> {
  const canopy = loadCanopy(center, size), grid = await mapTerrain(center, size), c = await canopy;
  return c ? applyCanopy(grid, canopyShare(c, grid.n)) : grid;
}

/** Alueen rakennukset: jokainen ulkoreuna omana talonaan, korkeus metreinä. */
export async function fetchHouses(center: GeoCoordinate, size: number): Promise<House[]> {
  const parts = await Promise.all(tilesFor(center, size).map(async ({ x, y }) => tileHouses(await loadTile(Z, x, y), x, y, center)));
  return parts.flat().filter((b) => b.ring.some((p) => Math.abs(p.x) < size / 2 && Math.abs(p.y) < size / 2));
}

export function tileHouses(tile: VectorTile, x: number, y: number, center: GeoCoordinate): House[] {
  const out: House[] = [], layer = tile.layers.building;
  for (let i = 0; layer && i < layer.length; i++) {
    const f = layer.feature(i), given = Number(f.properties.render_height) || 5;
    if (f.type !== 3) continue;
    for (const line of f.loadGeometry()) {
      const pts = line.slice(0, -1);
      let area = 0, cx = 0, cy = 0;
      pts.forEach((p, k) => { const q = pts[(k + 1) % pts.length]; area += p.x * q.y - q.x * p.y; cx += p.x / pts.length; cy += p.y / pts.length; });
      // Reiät kiertävät toisin päin. Tiilen rajalla oleva talo on molemmissa tiilissä: se otetaan siitä, jossa sen keskus on.
      if (area <= 0 || cx < 0 || cy < 0 || cx >= layer.extent || cy >= layer.extent) continue;
      const ring: Vec2[] = pts.map((p) => toLocalMeters(center, toGeo(x + p.x / layer.extent, y + p.y / layer.extent)));
      // 5 m on kartan oletus, kun korkeutta ei tiedetä: silloin koko ratkaisee.
      const big = Math.abs(area) * ((40075016.686 * Math.cos((center.lat * Math.PI) / 180)) / 2 ** Z / layer.extent) ** 2 / 2;
      out.push({ ring, h: given === 5 ? (big < 45 ? 2.6 : big < 260 ? 4.2 : 6) : Math.max(2.6, given) });
    }
  }
  return out;
}

async function mapTerrain(center: GeoCoordinate, size: number): Promise<Grid> {
  const cover = coverTerrain(center, size);
  try {
    const parts = await Promise.all(
      tilesFor(center, size).map(async ({ x, y }) => tileElements(await loadTile(Z, x, y), x, y))
    );
    const elements = parts.flat();
    if (!elements.length) throw new Error('Tiilissä ei ollut maastoa');
    return buildGrid(center, size, elements, await cover);
  } catch (e) {
    console.warn('Vektoritiilet eivät toimineet, kokeillaan Overpassia', e);
    return fetchFromOverpass(center, size, undefined, await cover);
  }
}
