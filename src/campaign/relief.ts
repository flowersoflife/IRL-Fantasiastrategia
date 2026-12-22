// Korkeuserot: kukkulat ja vuoret korkeusmallista.
//
// Korkeudet tulevat Mapterhornin tarkasta maanpintamallista (dem.ts, Suomessa 2 m, ei puita eikä taloja).
// Jos sitä ei saada, käytetään AWS:n avoimia Terrarium-tiiliä. Se on pintamalli, joten puusto nostaa sitä hieman:
// siksi korkeuksia tasoitetaan ennen luokittelua.

import { fromLocalMeters, type GeoCoordinate } from '../core/geo';
import { loadDem } from '../map/dem';
import { CELL } from './terrain';

export const RELIEF = { FLAT: 0, HILL: 1, MOUNTAIN: 2 } as const;
export const RELIEF_INFO = [
  { name: '', def: 0, hammers: 0 },
  { name: 'kukkula', def: 1, hammers: 0.6 },
  { name: 'vuori', def: 2, hammers: 1.4 },
];

const Z = 15;
const URL_OF = (x: number, y: number) => `https://elevation-tiles-prod.s3.amazonaws.com/terrarium/${Z}/${x}/${y}.png`;

/** Hakee korkeuden (metriä merenpinnasta) jokaisen ruudun keskeltä. Ruudut riveittäin etelästä pohjoiseen. */
export async function fetchHeights(center: GeoCoordinate, size: number): Promise<Float32Array> {
  const n = Math.round(size / CELL), world = 2 ** Z;
  try {
    const dem = await loadDem(center, size);
    return Float32Array.from({ length: n * n }, (_, i) => dem.at({ x: ((i % n) + 0.5) * CELL - (n * CELL) / 2, y: (Math.floor(i / n) + 0.5) * CELL - (n * CELL) / 2 }));
  } catch (e) {
    console.warn('Tarkkaa korkeusmallia ei saatu, käytetään karkeampaa', e);
  }
  const px = (c: GeoCoordinate) => ({
    x: ((c.lon + 180) / 360) * world * 256,
    y: ((1 - Math.asinh(Math.tan((c.lat * Math.PI) / 180)) / Math.PI) / 2) * world * 256,
  });
  const points: { x: number; y: number }[] = [];
  for (let row = 0; row < n; row++) for (let col = 0; col < n; col++) {
    points.push(px(fromLocalMeters(center, { x: (col + 0.5) * CELL - (n * CELL) / 2, y: (row + 0.5) * CELL - (n * CELL) / 2 })));
  }
  const tiles = new Map<string, Promise<ImageData>>();
  const tile = (tx: number, ty: number) => {
    const key = `${tx}/${ty}`;
    let t = tiles.get(key);
    if (!t) { t = loadTile(URL_OF(tx, ty)); tiles.set(key, t); }
    return t;
  };
  for (const p of points) void tile(Math.floor(p.x / 256), Math.floor(p.y / 256)).catch(() => {});
  const out = new Float32Array(points.length);
  for (let i = 0; i < points.length; i++) {
    const p = points[i], img = await tile(Math.floor(p.x / 256), Math.floor(p.y / 256));
    const ix = Math.min(255, Math.floor(p.x) % 256), iy = Math.min(255, Math.floor(p.y) % 256), o = (iy * 256 + ix) * 4;
    out[i] = img.data[o] * 256 + img.data[o + 1] + img.data[o + 2] / 256 - 32768;
  }
  return out;
}

async function loadTile(url: string): Promise<ImageData> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const bmp = await createImageBitmap(await r.blob());
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  return ctx.getImageData(0, 0, 256, 256);
}

/** Liukuva keskiarvo neliöikkunassa (säde r ruutua) summataulukolla. */
function boxMean(n: number, v: Float32Array, r: number): Float32Array {
  const s = new Float64Array((n + 1) * (n + 1)), out = new Float32Array(v.length);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) s[(y + 1) * (n + 1) + x + 1] = v[y * n + x] + s[y * (n + 1) + x + 1] + s[(y + 1) * (n + 1) + x] - s[y * (n + 1) + x];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const x0 = Math.max(0, x - r), x1 = Math.min(n, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(n, y + r + 1);
    out[y * n + x] = (s[y1 * (n + 1) + x1] - s[y0 * (n + 1) + x1] - s[y1 * (n + 1) + x0] + s[y0 * (n + 1) + x0]) / ((x1 - x0) * (y1 - y0));
  }
  return out;
}

const percentile = (v: Float32Array, p: number) => { const a = Float32Array.from(v).sort(); return a[Math.min(a.length - 1, Math.floor(a.length * p))]; };

/**
 * Luokittelee ruudut: tasainen, kukkula tai vuori.
 * Ratkaisee ympäristöä korkeampi kohta (suhteellinen korkeus noin 250 m ikkunassa) tai jyrkkä rinne.
 * Rajat mukautuvat alueeseen (ylin viidennes on kukkulaa), mutta tasaisella alueella vähintään 3 m / 9 m.
 */
export function classifyRelief(n: number, heights: Float32Array): Uint8Array {
  const out = new Uint8Array(n * n);
  if (heights.length !== n * n || heights.some((h) => !isFinite(h))) return out;
  const smooth = boxMean(n, boxMean(n, heights, 2), 1), around = boxMean(n, smooth, 12);
  const rel = smooth.map((h, i) => h - around[i]);
  const hill = Math.max(3, percentile(rel, 0.8)), mountain = Math.max(9, percentile(rel, 0.96));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, at = (dx: number, dy: number) => smooth[Math.min(n - 1, Math.max(0, y + dy)) * n + Math.min(n - 1, Math.max(0, x + dx))];
    const slope = Math.hypot(at(2, 0) - at(-2, 0), at(0, 2) - at(0, -2)) / (4 * CELL);
    out[i] = rel[i] >= mountain || slope >= 0.3 ? RELIEF.MOUNTAIN : rel[i] >= hill || slope >= 0.14 ? RELIEF.HILL : RELIEF.FLAT;
  }
  return out;
}

/** Maanpinnan korkeus liikkumista varten: tasoitettu (pintamallin puusto ei tee metsän reunasta mäkeä). */
export function smoothGround(n: number, heights: Float32Array): Float32Array | null {
  if (heights.length !== n * n || heights.some((h) => !isFinite(h))) return null;
  return boxMean(n, boxMean(n, heights, 2), 1);
}

/** Korkeusluokat ja tasoitettu maanpinta yhdellä haulla. Virhe: tasainen maa ilman korkeuksia. */
export async function fetchElevation(center: GeoCoordinate, size: number): Promise<{ relief: Uint8Array; ground: Float32Array | null }> {
  const n = Math.round(size / CELL);
  try {
    const h = await fetchHeights(center, size);
    return { relief: classifyRelief(n, h), ground: smoothGround(n, h) };
  } catch (e) {
    console.warn('Korkeusmallia ei saatu, maasto oletetaan tasaiseksi', e);
    return { relief: new Uint8Array(n * n), ground: null };
  }
}

/** Maaston korkeusluokat suoraan kartalta. Virhe palauttaa tasaisen maan, jotta peli toimii silti. */
export async function fetchRelief(center: GeoCoordinate, size: number): Promise<Uint8Array> {
  const n = Math.round(size / CELL);
  try {
    return classifyRelief(n, await fetchHeights(center, size));
  } catch (e) {
    console.warn('Korkeusmallia ei saatu, maasto oletetaan tasaiseksi', e);
    return new Uint8Array(n * n);
  }
}
