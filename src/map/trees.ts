// Yksittäisten puiden tunnistus latvusmallista: jokainen latvan huippu on puu, jonka korkeus luetaan huipusta.

/** Puu paikallisina metreinä alueen keskeltä (x = itä, y = pohjoinen), h = korkeus metreinä. */
export interface Tree { x: number; y: number; h: number }

/** Latvusmalli neliönä: korkeudet CANOPY_STEP-askelin, rivit pohjoisesta etelään. */
export interface Canopy { n: number; size: number; h: Uint8Array }

/** Metsäkeskuksen kuvassa valkoinen on 0 m ja musta 30 m, joten yksi sävy on noin 12 cm. */
export const CANOPY_STEP = 30 / 255;
/** Tätä matalampi kasvusto on pensaikkoa eikä puu (m). */
export const MIN_TREE = 3;

/** Pehmennys poistaa saman latvan sivuhuiput. */
function smooth({ n, h }: Canopy): Float32Array {
  const row = new Float32Array(n * n), out = new Float32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x;
    row[i] = (h[x ? i - 1 : i] + 2 * h[i] + h[x < n - 1 ? i + 1 : i]) / 4;
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x;
    out[i] = (row[y ? i - n : i] + 2 * row[i] + row[y < n - 1 ? i + n : i]) / 4;
  }
  return out;
}

/** Latvojen huiput: pikseli, jota korkeampaa ei ole lähellä. Isolla puulla on leveä latva, joten sen ikkuna on suurempi. */
export function findTrees(c: Canopy): Tree[] {
  const { n, size } = c, s = smooth(c), out: Tree[] = [], m = size / n, min = MIN_TREE / CANOPY_STEP;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, v = s[i];
    // Huippu on aina itsekin latvaa; pehmennys madaltaa sen reunoja.
    if (c.h[i] < min || v < min * 0.6) continue;
    const r = Math.max(1, Math.round((c.h[i] * CANOPY_STEP > 7 ? 2 : 1) / m));
    let top = true;
    for (let dy = -r; top && dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if ((!dx && !dy) || dx * dx + dy * dy > r * r + 1) continue;
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= n || yy >= n) continue;
      const o = s[yy * n + xx];
      // Tasapelissä ensimmäinen voittaa, joten tasaisesta latvasta tulee yksi puu.
      if (o > v || (o === v && (dy < 0 || (dy === 0 && dx < 0)))) { top = false; break; }
    }
    if (top) out.push({ x: (x + 0.5) * m - size / 2, y: size / 2 - (y + 0.5) * m, h: c.h[i] * CANOPY_STEP });
  }
  return out;
}

/** Latvuston osuus (0–1) jokaisessa pelin ruudussa, rivit etelästä pohjoiseen kuten ruudukossa. */
export function canopyShare(c: Canopy, cells: number): Float32Array {
  const out = new Float32Array(cells * cells), all = new Uint32Array(cells * cells), min = MIN_TREE / CANOPY_STEP;
  for (let y = 0; y < c.n; y++) for (let x = 0; x < c.n; x++) {
    const k = (cells - 1 - Math.floor((y * cells) / c.n)) * cells + Math.floor((x * cells) / c.n);
    all[k]++;
    if (c.h[y * c.n + x] >= min) out[k]++;
  }
  for (let k = 0; k < out.length; k++) out[k] /= all[k] || 1;
  return out;
}
