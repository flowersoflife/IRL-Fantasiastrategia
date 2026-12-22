// Tarkka maanpinta: Mapterhornin avoimet korkeustiilet (Suomessa Maanmittauslaitoksen 2 m korkeusmalli, ei avainta).
// Malli kuvaa paljasta maata ilman puita ja taloja, joten ojat, kalliot ja penkereet näkyvät sellaisinaan.
import { fromLocalMeters, type GeoCoordinate, type Vec2 } from '../core/geo';
import { mercatorPx } from './mercator';

/** Zoomilla 14 pikseli on Suomessa noin 1,2 m (tiilet 512 px), eli kaikki mallin tarkkuus on mukana. */
const Z = 14, PX = 512;
const URL_OF = (x: number, y: number) => `https://tiles.mapterhorn.com/${Z}/${x}/${y}.webp`;

export class Dem {
  /** v = korkeudet (m) riveittäin pohjoisesta etelään; pikseli = a + paikallinen metri × b. */
  constructor(readonly w: number, readonly h: number, private readonly v: Float32Array, private readonly ax: number, private readonly bx: number, private readonly ay: number, private readonly by: number) {}

  /** Korkeus merenpinnasta (m) paikallisessa pisteessä. */
  at(p: Vec2): number {
    const x = Math.min(this.w - 1.001, Math.max(0, this.ax + p.x * this.bx)), y = Math.min(this.h - 1.001, Math.max(0, this.ay + p.y * this.by));
    const i = Math.floor(x), j = Math.floor(y), u = x - i, k = j * this.w + i, v = this.v;
    return (v[k] * (1 - u) + v[k + 1] * u) * (1 - y + j) + (v[k + this.w] * (1 - u) + v[k + this.w + 1] * u) * (y - j);
  }
}

async function loadTile(x: number, y: number): Promise<Uint8ClampedArray> {
  const r = await fetch(URL_OF(x, y), { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`Korkeusmalli: HTTP ${r.status}`);
  const bitmap = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none' }), canvas = document.createElement('canvas');
  canvas.width = canvas.height = PX;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  c.drawImage(bitmap, 0, 0);
  return c.getImageData(0, 0, PX, PX).data;
}

let last: { key: string; dem: Promise<Dem> } | null = null;

/** Alueen maanpinta. Viimeisin alue jää muistiin, koska peli ja 3D-näkymä käyttävät samaa. */
export function loadDem(center: GeoCoordinate, size: number): Promise<Dem> {
  const key = `${center.lat},${center.lon},${size}`;
  if (last?.key === key) return last.dem;
  const dem = fetchDem(center, size);
  last = { key, dem };
  dem.catch(() => { if (last?.dem === dem) last = null; });
  return dem;
}

async function fetchDem(center: GeoCoordinate, size: number): Promise<Dem> {
  // 256 px tiilten zoom Z + 1 vastaa 512 px tiilten zoomia Z
  const half = size / 2, a = mercatorPx(fromLocalMeters(center, { x: -half, y: half }), Z + 1), b = mercatorPx(fromLocalMeters(center, { x: half, y: -half }), Z + 1);
  const x0 = Math.floor(a.x) - 2, y0 = Math.floor(a.y) - 2, w = Math.ceil(b.x) + 3 - x0, h = Math.ceil(b.y) + 3 - y0, v = new Float32Array(w * h);
  const jobs: Promise<void>[] = [];
  for (let ty = Math.floor(y0 / PX); ty * PX < y0 + h; ty++) for (let tx = Math.floor(x0 / PX); tx * PX < x0 + w; tx++) {
    jobs.push(loadTile(tx, ty).then((d) => {
      const left = Math.max(x0, tx * PX), right = Math.min(x0 + w, (tx + 1) * PX), top = Math.max(y0, ty * PX), bottom = Math.min(y0 + h, (ty + 1) * PX);
      for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
        const o = ((y - ty * PX) * PX + x - tx * PX) * 4;
        v[(y - y0) * w + x - x0] = d[o] * 256 + d[o + 1] + d[o + 2] / 256 - 32768;
      }
    }));
  }
  await Promise.all(jobs);
  // Pikselin arvo on sen keskellä, siksi −0,5
  return new Dem(w, h, v, (a.x + b.x) / 2 - x0 - 0.5, (b.x - a.x) / size, (a.y + b.y) / 2 - y0 - 0.5, (a.y - b.y) / size);
}
