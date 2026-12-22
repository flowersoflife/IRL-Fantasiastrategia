/**
 * Pergamenttikartan korkeusvarjostus AWS:n avoimista Terrarium-korkeustiilistä (sama lähde kuin pelin mäillä, relief.ts).
 * Yksi zoomin 12 tiili kattaa 16 karttatiiltä, joten koko pelialueelle riittää yleensä yksi lataus.
 */
const Z = 12, PX = 256;
/** Kuinka monta pikseliä naapurista tarvitaan tasoitukseen ja kaltevuuteen, jotta varjostus jatkuu saumatta. */
const PAD = 4;

const tiles = new Map<string, Promise<Float32Array>>();
function heights(x: number, y: number): Promise<Float32Array> {
  const key = `${x}/${y}`;
  let t = tiles.get(key);
  if (!t) {
    t = (async () => {
      const r = await fetch(`https://elevation-tiles-prod.s3.amazonaws.com/terrarium/${Z}/${x}/${y}.png`, { signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw new Error(`Korkeudet: HTTP ${r.status}`);
      const bitmap = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none' });
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = PX;
      const c = canvas.getContext('2d', { willReadFrequently: true })!;
      c.drawImage(bitmap, 0, 0);
      const { data } = c.getImageData(0, 0, PX, PX), out = new Float32Array(PX * PX);
      for (let i = 0; i < out.length; i++) out[i] = Math.max(0, data[i * 4] * 256 + data[i * 4 + 1] + data[i * 4 + 2] / 256 - 32768);
      return out;
    })();
    t.catch(() => tiles.delete(key));
    tiles.set(key, t);
    if (tiles.size > 12) tiles.delete(tiles.keys().next().value!);
  }
  return t;
}

/** Kaltevuudet neliöikkunasta, jonka reunoilla on PAD pikseliä ylimääräistä: [itään, etelään] metriä metrillä. */
export function slopes(raw: Float32Array, w: number, metersPerPx: number): { gx: Float32Array; gy: Float32Array } {
  let v = raw;
  // Kaksi pehmeää kierrosta: pintamallin puusto ei saa näyttää kuopilta.
  for (let pass = 0; pass < 2; pass++) {
    const o = new Float32Array(v.length);
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
      let s = 0, k = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= w) continue;
        s += v[yy * w + xx]; k++;
      }
      o[y * w + x] = s / k;
    }
    v = o;
  }
  const gx = new Float32Array(v.length), gy = new Float32Array(v.length), d = 2 * metersPerPx;
  for (let y = 1; y < w - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    gx[i] = (v[i + 1] - v[i - 1]) / d;
    gy[i] = (v[i + w] - v[i - w]) / d;
  }
  return { gx, gy };
}

export class ReliefTile {
  /** Varjostus pienenä kuvana: tumma varjorinne, vaalea valorinne. margin = reunan leveys, n = tiilen osuus pikseleinä. */
  readonly shade: HTMLCanvasElement;
  static readonly margin = PAD - 2;
  constructor(readonly n: number, private readonly gx: Float32Array, private readonly gy: Float32Array) {
    const m = ReliefTile.margin, full = n + 2 * m, w = n + 2 * PAD;
    this.shade = document.createElement('canvas');
    this.shade.width = this.shade.height = full;
    const c = this.shade.getContext('2d')!, img = c.createImageData(full, full);
    for (let y = 0; y < full; y++) for (let x = 0; x < full; x++) {
      const i = (y + PAD - m) * w + x + PAD - m;
      const lit = gx[i] * 0.72 + gy[i] * 0.7;   // valo luoteesta: koilliseen ja kaakkoon laskevat rinteet jäävät varjoon
      const a = Math.min(1, Math.abs(lit) * 4.2);
      img.data.set(lit < 0 ? [54, 30, 24, a * 135] : [255, 246, 205, a * 150], (y * full + x) * 4);
    }
    c.putImageData(img, 0, 0);
  }

  /** Kaltevuus tiilen osuuksissa (0–1). */
  slope(u: number, v: number): [number, number] {
    const w = this.n + 2 * PAD, q = (t: number) => Math.min(w - 2, Math.max(1, Math.floor(t * this.n) + PAD)), i = q(v) * w + q(u);
    return [this.gx[i], this.gy[i]];
  }
}

/** Karttatiilen varjostus, tai null, jos zoom on liian kaukana. Heittää virheen, jos korkeuksia ei saada. */
export async function loadRelief(z: number, x: number, y: number): Promise<ReliefTile | null> {
  if (z < Z) return null;
  const k = 2 ** (z - Z), n = PX / k, w = n + 2 * PAD, world = 2 ** Z;
  const ox = x * n - PAD, oy = y * n - PAD, raw = new Float32Array(w * w);
  const x0 = Math.floor(ox / PX), x1 = Math.floor((ox + w - 1) / PX), y0 = Math.floor(oy / PX), y1 = Math.floor((oy + w - 1) / PX);
  const parts = new Map<string, Float32Array>();
  const jobs: Promise<unknown>[] = [];
  for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) jobs.push(heights((tx + world) % world, ty).then((h) => parts.set(`${tx}/${ty}`, h)));
  await Promise.all(jobs);
  for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
    const px = ox + i, py = oy + j, tx = Math.floor(px / PX), ty = Math.floor(py / PX);
    raw[j * w + i] = parts.get(`${tx}/${ty}`)![(py - ty * PX) * PX + px - tx * PX];
  }
  const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / 2 ** z)));
  const { gx, gy } = slopes(raw, w, (40075016.686 * Math.cos(lat)) / world / PX);
  return new ReliefTile(n, gx, gy);
}
