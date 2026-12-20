/**
 * Maanpeite Suomesta: SYKE, CORINE Land Cover 2024, 20 m (avoin aineisto, CC BY 4.0, ei avainta).
 * OpenStreetMapista metsät puuttuvat monin paikoin, joten metsät, pellot ja kosteikot luetaan ensisijaisesti tästä.
 * Palvelin antaa kuvan, jonka väri kertoo luokan.
 */
export const Cover = { NONE: 0, FOREST: 1, SPARSE: 2, FIELD: 3, WETLAND: 4, ROCK: 5 } as const;

const COLORS: Record<number, number> = {
  0x7ffe00: Cover.FOREST, 0x00a500: Cover.FOREST, 0x00be00: Cover.FOREST,
  0xa5e500: Cover.SPARSE, 0xf2cca6: Cover.SPARSE,
  0xf5fea7: Cover.FIELD, 0xf1a500: Cover.FIELD, 0xf1f143: Cover.FIELD, 0xe6cc4d: Cover.FIELD, 0xcbe54c: Cover.FIELD,
  0xa5a5fe: Cover.WETLAND, 0xcbcbfd: Cover.WETLAND, 0xf0f0f0: Cover.WETLAND,
  0xc8c8c8: Cover.ROCK,
};

export const coverOfColor = (r: number, g: number, b: number): number => COLORS[(r << 16) | (g << 8) | b] ?? Cover.NONE;

const N = 128, MARGIN = 4, FULL = N + 2 * MARGIN;
const WORLD = 20037508.342789244;

/** Yhden karttatiilen maanpeite. Reunoilla on hieman naapuritiiltä, jotta piirros jatkuu saumatta. */
export class CoverTile {
  static readonly n = N;
  static readonly margin = MARGIN;
  static readonly full = FULL;
  constructor(readonly cells: Uint8Array) {}

  /** u ja v ovat tiilen osuuksia: 0 = länsi- tai pohjoisreuna, 1 = itä- tai eteläreuna. */
  at(u: number, v: number): number {
    const c = Math.floor(u * N) + MARGIN, r = Math.floor(v * N) + MARGIN;
    return c < 0 || r < 0 || c >= FULL || r >= FULL ? Cover.NONE : this.cells[r * FULL + c];
  }
}

const inFinland = (z: number, x: number, y: number): boolean => {
  const lon = ((x + 0.5) / 2 ** z) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / 2 ** z))) * 180) / Math.PI;
  return lon > 19 && lon < 31.7 && lat > 59.5 && lat < 70.2;
};

export function coverUrl(z: number, x: number, y: number): string {
  const size = (2 * WORLD) / 2 ** z, pad = (size * MARGIN) / N, west = x * size - WORLD, north = WORLD - y * size;
  const box = [west - pad, north - size - pad, west + size + pad, north + pad].map((v) => v.toFixed(2)).join(',');
  return (
    'https://paikkatiedot.ymparisto.fi/geoserver/inspire_lc/wms?service=WMS&version=1.3.0&request=GetMap' +
    `&layers=LC.LandCoverRaster.2024&styles=&crs=EPSG:3857&bbox=${box}&width=${FULL}&height=${FULL}&format=image/png`
  );
}

/** Palauttaa null, jos alue ei ole Suomessa. Heittää virheen, jos palvelin ei vastaa. */
export async function loadCover(z: number, x: number, y: number): Promise<CoverTile | null> {
  if (z < 11 || !inFinland(z, x, y)) return null;
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(coverUrl(z, x, y), { signal: AbortSignal.timeout(12000) });
      if (!r.ok || !r.headers.get('content-type')?.startsWith('image/')) throw new Error(`Maanpeite: HTTP ${r.status}`);
      const bitmap = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none' });
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = FULL;
      const c = canvas.getContext('2d', { willReadFrequently: true })!;
      c.drawImage(bitmap, 0, 0);
      const { data } = c.getImageData(0, 0, FULL, FULL), cells = new Uint8Array(FULL * FULL);
      for (let i = 0; i < cells.length; i++) cells[i] = coverOfColor(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
      return new CoverTile(cells);
    } catch (e) {
      if (attempt >= 2) throw e;
      await new Promise((done) => setTimeout(done, 800));
    }
  }
}
