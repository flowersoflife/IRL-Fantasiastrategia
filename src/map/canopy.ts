// Latvusmalli: Suomen metsäkeskuksen laserkeilattu puuston korkeus, 1 m ruudut, koko Suomi (CC BY 4.0, ei avainta).
import { fromLocalMeters, type GeoCoordinate } from '../core/geo';
import { mercatorPx } from './mercator';
import { canopyShare, findTrees, type Canopy, type Tree } from './trees';

const WORLD = 20037508.342789244;
const inFinland = (c: GeoCoordinate) => c.lon > 19 && c.lon < 31.7 && c.lat > 59.5 && c.lat < 70.2;

/** Alue kuvana, yksi pikseli metriä kohden. Palvelin piirtää aina oletustyylillään: valkoinen 0 m, musta 30 m. */
export function canopyUrl(center: GeoCoordinate, size: number): string {
  const meters = (p: GeoCoordinate) => { const q = mercatorPx(p, 0); return [(q.x / 128 - 1) * WORLD, (1 - q.y / 128) * WORLD]; };
  const box = [...meters(fromLocalMeters(center, { x: -size / 2, y: -size / 2 })), ...meters(fromLocalMeters(center, { x: size / 2, y: size / 2 }))];
  return imageUrl(box, size);
}

function imageUrl(box: number[], size: number): string {
  return 'https://avoin.metsakeskus.fi/geoserver/v1/CHM_newest/ows?service=WMS&version=1.3.0&request=GetMap&layers=CHM_newest&styles='
    + `&crs=EPSG:3857&bbox=${box.map((v) => v.toFixed(3)).join(',')}&width=${size}&height=${size}&format=image/png`;
}

let last: { key: string; canopy: Promise<Canopy | null> } | null = null;

/** Alueen latvusmalli, tai null, jos sitä ei saada (alue ei ole Suomessa tai palvelin ei vastaa). */
export function loadCanopy(center: GeoCoordinate, size: number): Promise<Canopy | null> {
  if (!inFinland(center)) return Promise.resolve(null);
  const key = canopyUrl(center, Math.round(size));
  if (last?.key === key) return last.canopy;
  const canopy = read(key, Math.round(size)).catch((e) => {
    console.warn('Latvusmallia ei saatu, puut arvotaan metsiin', e);
    if (last?.key === key) last = null;
    return null;
  });
  last = { key, canopy };
  return canopy;
}

async function read(url: string, n: number, size = n): Promise<Canopy> {
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!r.ok || !r.headers.get('content-type')?.startsWith('image/')) throw new Error(`Latvusmalli: HTTP ${r.status}`);
  const bitmap = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none' }), canvas = document.createElement('canvas');
  canvas.width = canvas.height = n;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  c.fillStyle = '#fff';
  c.fillRect(0, 0, n, n);
  c.drawImage(bitmap, 0, 0);
  const { data } = c.getImageData(0, 0, n, n), h = new Uint8Array(n * n);
  for (let i = 0; i < h.length; i++) h[i] = 255 - data[i * 4];
  return { n, size, h };
}

/** Karttatiilen (zoom 14) latvusto: tarkkuus ja naapureista mukaan otettu reuna pikseleinä. */
export const TILE_PX = 1024, TILE_PAD = 48;

/** Karttatiilen puut. Pikselit ovat kaikissa tiilissä samassa ruudukossa, joten rajalla oleva puu löytyy molemmista samasta kohdasta. */
export interface Grove {
  /** x ja y tiilen osuuksina (0–1, yli menevät ovat naapuritiilen puita), korkeimmat ensin. */
  trees: Tree[];
  /** Latvusto harvennettuna kuvana metsän pohjaväriksi. */
  tint: HTMLCanvasElement;
}

const SHRINK = 4, FULL = TILE_PX + 2 * TILE_PAD;
export const TINT_N = TILE_PX / SHRINK, TINT_MARGIN = TILE_PAD / SHRINK;

const pause = () => new Promise<void>((done) => setTimeout(done));

export async function loadGrove(x: number, y: number): Promise<Grove | null> {
  const world = 2 ** 14, lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / world))) * 180) / Math.PI;
  if (!inFinland({ lat, lon: ((x + 0.5) / world) * 360 - 180 })) return null;
  const px = (2 * WORLD) / world / TILE_PX, west = x * TILE_PX * px - WORLD, north = WORLD - y * TILE_PX * px, pad = TILE_PAD * px;
  const c = await read(imageUrl([west - pad, north - TILE_PX * px - pad, west + TILE_PX * px + pad, north + pad], FULL), FULL, FULL * px * Math.cos((lat * Math.PI) / 180));
  // Raskaat vaiheet omiin kuviinsa, jotta kartta ehtii liikkua välissä
  await pause();
  const share = canopyShare(c, FULL / SHRINK), k = FULL / TILE_PX / c.size, n = FULL / SHRINK;
  const tint = document.createElement('canvas');
  tint.width = tint.height = n;
  const ctx = tint.getContext('2d')!, img = ctx.createImageData(n, n);
  // Osuuden rivit ovat etelästä pohjoiseen, kuvan pohjoisesta etelään
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) img.data.set([58, 98, 52, 165 * share[(n - 1 - j) * n + i]], (j * n + i) * 4);
  ctx.putImageData(img, 0, 0);
  await pause();
  return { trees: findTrees(c).map((t) => ({ x: t.x * k + 0.5, y: 0.5 - t.y * k, h: t.h })).sort((p, q) => q.h - p.h), tint };
}
