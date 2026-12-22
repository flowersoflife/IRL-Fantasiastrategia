// Ilmakuva: samat tiilet 2D-karttaan (aerialLayer) ja 3D-maaston pintaan (aerialCanvas).
// Kaikkialta ei ole kuvaa tarkimmalla tasolla. Silloin puuttuva tiili leikataan karkeammasta, joten karttaan ei jää aukkoja.
import L from 'leaflet';
import { fromLocalMeters, type GeoCoordinate } from '../core/geo';
import type { TileSource } from './tileSources';

/** Kuinka monta tasoa karkeampaan kuvaan korkeintaan palataan. */
const FALLBACK = 5;
const EQUATOR = 40075016.686;

/** Kuvan osa: koko tiili tai karkeamman tiilen pala. */
export interface Piece { img: CanvasImageSource; x: number; y: number; size: number }
type Load = (z: number, x: number, y: number) => Promise<CanvasImageSource>;

/** Lataa tiilen, tai jos sitä ei ole, vastaavan palan lähimmästä karkeammasta tiilestä. */
export async function pieceOf(load: Load, z: number, x: number, y: number): Promise<Piece> {
  for (let up = 0; ; up++) {
    const k = 2 ** up, size = 256 / k;
    try {
      return { img: await load(z - up, Math.floor(x / k), Math.floor(y / k)), x: (x % k) * size, y: (y % k) * size, size };
    } catch (e) {
      if (up >= FALLBACK || z - up <= 0) throw e;
    }
  }
}

function loader(src: TileSource): Load {
  // Sama karkea tiili korvaa monta tarkkaa, joten lataukset jaetaan.
  const tiles = new Map<string, Promise<HTMLImageElement>>();
  return (z, x, y) => {
    const url = src.url.replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`);
    let t = tiles.get(url);
    if (!t) {
      t = new Promise((ok, fail) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => ok(img);
        img.onerror = () => fail(new Error(`Ilmakuvatiiltä ${z}/${x}/${y} ei saatu`));
        img.src = url;
      });
      tiles.set(url, t);
      if (tiles.size > 96) tiles.delete(tiles.keys().next().value!);
    }
    return t;
  };
}

/** Pikselikoordinaatit zoomilla z (Web Mercator, 256 px tiilet). */
export function mercatorPx(c: GeoCoordinate, z: number): { x: number; y: number } {
  const world = 256 * 2 ** z;
  return { x: ((c.lon + 180) / 360) * world, y: ((1 - Math.asinh(Math.tan((c.lat * Math.PI) / 180)) / Math.PI) / 2) * world };
}

/** Zoom, jonka pikseli vastaa parhaiten pinnan pikseliä: tarkempi vain lataisi turhaan. */
export function photoZoom(lat: number, meters: number, pixels: number, max: number): number {
  const full = (EQUATOR * Math.cos((lat * Math.PI) / 180)) / 256;
  return Math.max(0, Math.min(max, Math.round(Math.log2((full * pixels) / meters))));
}

/** Koko pelialueen ilmakuva neliönä, pohjoinen ylhäällä. null, jos yhtään tiiltä ei saatu. */
export async function aerialCanvas(src: TileSource, center: GeoCoordinate, size: number, pixels: number): Promise<HTMLCanvasElement | null> {
  const z = photoZoom(center.lat, size, pixels, src.maxNativeZoom), load = loader(src);
  const a = mercatorPx(fromLocalMeters(center, { x: -size / 2, y: size / 2 }), z), b = mercatorPx(fromLocalMeters(center, { x: size / 2, y: -size / 2 }), z);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = pixels;
  const c = canvas.getContext('2d', { alpha: false })!, kx = pixels / (b.x - a.x), ky = pixels / (b.y - a.y);
  c.fillStyle = '#4c5a3c';
  c.fillRect(0, 0, pixels, pixels);
  c.imageSmoothingQuality = 'high';
  let drawn = 0;
  const jobs: Promise<void>[] = [];
  for (let y = Math.floor(a.y / 256); y * 256 < b.y; y++) for (let x = Math.floor(a.x / 256); x * 256 < b.x; x++) {
    jobs.push(pieceOf(load, z, x, y).then((p) => {
      // Kokonaisiin pikseleihin pyöristetyt reunat: tiilten väliin ei jää saumaa.
      const x0 = Math.round((x * 256 - a.x) * kx), x1 = Math.round(((x + 1) * 256 - a.x) * kx);
      const y0 = Math.round((y * 256 - a.y) * ky), y1 = Math.round(((y + 1) * 256 - a.y) * ky);
      c.drawImage(p.img, p.x, p.y, p.size, p.size, x0, y0, x1 - x0, y1 - y0);
      drawn++;
    }, () => undefined));
  }
  await Promise.all(jobs);
  return drawn ? canvas : null;
}

const AerialLayer = L.GridLayer.extend({
  createTile(this: { load: Load; dense: number }, at: L.Coords, done: L.DoneCallback): HTMLElement {
    const k = this.dense, canvas = document.createElement('canvas'), world = 2 ** (at.z + k - 1);
    canvas.width = canvas.height = 256 * k;
    const c = canvas.getContext('2d')!;
    const jobs: Promise<void>[] = [];
    for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) {
      const x = (((at.x * k + i) % world) + world) % world;
      jobs.push(pieceOf(this.load, at.z + k - 1, x, at.y * k + j).then((p) => c.drawImage(p.img, p.x, p.y, p.size, p.size, i * 256, j * 256, 256, 256)));
    }
    Promise.all(jobs).then(() => done(undefined, canvas), (e: Error) => done(e, canvas));
    return canvas;
  },
}) as unknown as new (options: L.GridLayerOptions) => L.GridLayer & { load: Load; dense: number };

/** Ilmakuva 2D-karttana. Tarkalla näytöllä (puhelimet) haetaan yhtä tasoa tarkempi kuva. */
export function aerialLayer(src: TileSource): L.GridLayer {
  const dense = devicePixelRatio > 1.25 ? 2 : 1;
  const layer = new AerialLayer({ attribution: src.attribution, maxZoom: 20, maxNativeZoom: src.maxNativeZoom - dense + 1 });
  layer.dense = dense;
  layer.load = loader(src);
  return layer;
}
