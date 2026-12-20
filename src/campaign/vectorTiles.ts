import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { GameArea } from '../core/gameArea';
import type { GeoCoordinate } from '../core/geo';
import { buildGrid, fetchFromOverpass, type Grid, type OsmElement } from './terrain';

/**
 * OpenStreetMapin tiedot vektoritiilinä OpenFreeMapista (maksuton, ei avainta, OpenMapTiles-rakenne).
 * Tiilet tulevat sisällönjakeluverkosta, joten ne toimivat varmemmin kuin Overpass, joka jää varalle.
 */
const INDEX = 'https://tiles.openfreemap.org/planet';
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

export function tileElements(data: ArrayBuffer, x: number, y: number): OsmElement[] {
  const tile = new VectorTile(new PbfReader(new Uint8Array(data))), out: OsmElement[] = [];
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

async function get(url: string): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r;
    } catch (e) {
      if (attempt >= 2) throw e;
      await new Promise((done) => setTimeout(done, 1000));
    }
  }
}

export async function fetchTerrain(center: GeoCoordinate, size: number): Promise<Grid> {
  try {
    const index = (await (await get(INDEX)).json()) as { tiles: string[] };
    const parts = await Promise.all(
      tilesFor(center, size).map(async ({ x, y }) => {
        const r = await get(index.tiles[0].replace('{z}', String(Z)).replace('{x}', String(x)).replace('{y}', String(y)));
        return tileElements(await r.arrayBuffer(), x, y);
      })
    );
    const elements = parts.flat();
    if (!elements.length) throw new Error('Tiilissä ei ollut maastoa');
    return buildGrid(center, size, elements);
  } catch (e) {
    console.warn('Vektoritiilet eivät toimineet, kokeillaan Overpassia', e);
    return fetchFromOverpass(center, size);
  }
}
