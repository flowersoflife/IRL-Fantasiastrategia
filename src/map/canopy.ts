// Latvusmalli: Suomen metsäkeskuksen laserkeilattu puuston korkeus, 1 m ruudut, koko Suomi (CC BY 4.0, ei avainta).
import { fromLocalMeters, type GeoCoordinate } from '../core/geo';
import { mercatorPx } from './mercator';
import type { Canopy } from './trees';

const WORLD = 20037508.342789244;
const inFinland = (c: GeoCoordinate) => c.lon > 19 && c.lon < 31.7 && c.lat > 59.5 && c.lat < 70.2;

/** Alue kuvana, yksi pikseli metriä kohden. Palvelin piirtää aina oletustyylillään: valkoinen 0 m, musta 30 m. */
export function canopyUrl(center: GeoCoordinate, size: number): string {
  const meters = (p: GeoCoordinate) => { const q = mercatorPx(p, 0); return [(q.x / 128 - 1) * WORLD, (1 - q.y / 128) * WORLD]; };
  const box = [...meters(fromLocalMeters(center, { x: -size / 2, y: -size / 2 })), ...meters(fromLocalMeters(center, { x: size / 2, y: size / 2 }))].map((v) => v.toFixed(2)).join(',');
  return 'https://avoin.metsakeskus.fi/geoserver/v1/CHM_newest/ows?service=WMS&version=1.3.0&request=GetMap&layers=CHM_newest&styles='
    + `&crs=EPSG:3857&bbox=${box}&width=${size}&height=${size}&format=image/png`;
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

async function read(url: string, n: number): Promise<Canopy> {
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
  return { n, size: n, h };
}
