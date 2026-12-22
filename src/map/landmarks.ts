// Mikä oikea talo saa kallion sijaan fantasiarakennuksen. Kartan tiedot (kirkko, koulu, kauppa…) ratkaisevat ensin,
// ja lisäksi osa muista taloista arvotaan, jotta rakennuksia on maallakin. Sama valinta 2D- ja 3D-näkymässä.
import type { VectorTile } from '@mapbox/vector-tile';
import type { Vec2 } from '../core/geo';
import { chance, ringArea, toEdge } from './crag';

export type LandmarkKind = 'temple' | 'academy' | 'keep' | 'market' | 'inn' | 'tower';

/** Tärkein ensin: talossa voi olla monta kohdetta. */
const RULES: [LandmarkKind, RegExp][] = [
  ['temple', /^place_of_worship$/],
  ['academy', /^(school|college|university|library|museum|art_gallery|theatre|cinema)$/],
  ['keep', /^(town_hall|police|fire_station|hospital|railway|prison|castle)$/],
  ['market', /^(shop|grocery|bank|clothing_store|bakery|pharmacy|alcohol_shop|hardware|department_store|furniture|car|fuel)$/],
  ['inn', /^(restaurant|bar|beer|cafe|fast_food|lodging|post)$/],
];
/** Osuus muista taloista, jotka saavat rakennuksen arvalla: kaupungissa ja maalla, jossa taloja on tiilellä alle SPARSE. */
const LUCKY = 0.24, LUCKY_RURAL = 0.6, SPARSE = 150;
/** Kohdepiste voi olla hieman talon seinän ulkopuolella (metriä). */
const NEAR = 6;

export interface Footprint { /** Ulkoreuna tiilen yksikköinä, ei toistettua loppupistettä. */ ring: Vec2[]; /** Korkeus metreinä. */ h: number; kind: LandmarkKind | null }

const inside = (p: Vec2, r: readonly Vec2[]) => r.reduce((is, a, i) => {
  const b = r[(i + r.length - 1) % r.length];
  return (a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x ? !is : is;
}, false);

/** Arvottu laji talon koon ja muodon mukaan (area = pinta-ala, slim = lyhyt sivu / pitkä sivu). */
export function luckyKind(area: number, slim: number, r: number, s: number, lucky = LUCKY): LandmarkKind | null {
  if (r > lucky || area < 35) return null;
  if (area < 170) return slim > 0.62 && s < 0.6 ? 'tower' : 'inn';
  if (area < 700) return s < 0.45 ? 'inn' : s < 0.75 ? 'market' : s < 0.9 ? 'keep' : 'temple';
  return s < 0.4 ? 'keep' : s < 0.7 ? 'academy' : 'market';
}

/** Tiilen talot ja niiden lajit. unit = metriä tiilen yksikköä kohden. */
export function footprints(tile: VectorTile, x: number, y: number, unit: number): Footprint[] {
  const out: (Footprint & { cut: boolean; sure: boolean; x0: number; y0: number; x1: number; y1: number })[] = [], layer = tile.layers.building, poi = tile.layers.poi;
  for (let i = 0; layer && i < layer.length; i++) {
    const f = layer.feature(i);
    if (f.type !== 3) continue;
    for (const line of f.loadGeometry()) {
      const ring = line.slice(0, -1).map((p) => ({ x: p.x, y: p.y })), area = ringArea(ring) * unit * unit;
      // Reiät (sisäpihat) kiertävät toisin päin
      if (ring.length < 3 || area < 6) continue;
      const xs = ring.map((p) => p.x), ys = ring.map((p) => p.y);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), at = (salt: number) => chance(x * layer.extent + x0, y * layer.extent + y0, salt);
      const around = ring.reduce((s, p, k) => s + Math.hypot(p.x - ring[(k + 1) % ring.length].x, p.y - ring[(k + 1) % ring.length].y), 0) * unit;
      // Suorakaiteen sivut pinta-alasta ja piiristä
      const half = around / 4, root = Math.sqrt(Math.max(0, half * half - area)), slim = (half - root) / (half + root);
      // 5 m on kartan oletus, kun korkeutta ei tiedetä: silloin koko ratkaisee.
      const given = Number(f.properties.render_height) || 5, h = given === 5 ? (area < 45 ? 2.6 : area < 260 ? 4.2 : 6) : Math.max(2.6, given);
      // Tiilen reuna leikkaa talon kahtia: puolikkaat jakautuisivat eri tavalla, joten talo jää kallioksi
      const cut = x0 < 0 || y0 < 0 || x1 > layer.extent || y1 > layer.extent;
      out.push({ ring, h, cut, sure: false, kind: cut ? null : luckyKind(area, slim, at(31), at(32), layer.length < SPARSE ? LUCKY_RURAL : LUCKY), x0, y0, x1, y1 });
    }
  }
  const rank = new Map<Footprint, number>(), near = NEAR / unit;
  for (let i = 0; poi && i < poi.length; i++) {
    const f = poi.feature(i), cls = String(f.properties.class ?? ''), n = RULES.findIndex(([, re]) => re.test(cls)), p = n >= 0 && f.loadGeometry()[0]?.[0];
    if (!p) continue;
    let best: (typeof out)[number] | null = null, gap = near;
    for (const b of out) {
      if (b.cut || p.x < b.x0 - near || p.x > b.x1 + near || p.y < b.y0 - near || p.y > b.y1 + near) continue;
      const d = inside(p, b.ring) ? 0 : toEdge(p, b.ring);
      if (d < gap) { gap = d; best = b; }
    }
    if (best && ringArea(best.ring) * unit * unit > 35 && n < (rank.get(best) ?? Infinity)) { rank.set(best, n); best.kind = RULES[n][0]; best.sure = true; }
  }
  return merged(out);
}

/**
 * Kartassa sama talo voi olla kahdesti: koko talo ja sen osat päällekkäin. Fantasiarakennus nielee osansa,
 * ja jos vain osalla on oma laji kartan tietojen mukaan, koko talo saa sen.
 */
function merged<B extends Footprint & { cut: boolean; sure: boolean; x0: number; y0: number; x1: number; y1: number }>(list: B[]): Footprint[] {
  const kept: B[] = [], size = new Map(list.map((b) => [b, ringArea(b.ring)]));
  for (const b of [...list].sort((p, q) => size.get(q)! - size.get(p)!)) {
    const x = b.ring.reduce((s, p) => s + p.x, 0) / b.ring.length, y = b.ring.reduce((s, p) => s + p.y, 0) / b.ring.length;
    const whole = kept.find((k) => x > k.x0 && x < k.x1 && y > k.y0 && y < k.y1 && inside({ x, y }, k.ring));
    if (whole && b.sure && !whole.sure && !whole.cut) { whole.kind = b.kind; whole.sure = true; }
    if (whole?.kind) continue;
    if (whole) b.kind = null;
    kept.push(b);
  }
  return kept;
}
