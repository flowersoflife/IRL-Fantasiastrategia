// Komentajan näkölinja 👁️: mitä yhdestä paikasta oikeasti näkee.
//
// Joka suuntaan kuljetaan säde kerrallaan ulospäin ja muistetaan jyrkin este (mäki, talo, kallio, metsän latvat).
// Kohde näkyy, jos se nousee esteen yli. Metsään näkee sisään vain vähän matkaa, tiheään vähemmän, eikä sen läpi,
// mutta kukkulalta näkee latvojen yli. Pellolla ja aukiolla mikään ei katkaise näköä ennen tähystyksen rajaa.
// Tulos on pieni taulukko (suunta × etäisyys), joten kysely on halpa: moottori, sumu ja muut näkymät käyttävät samaa.
import type { Vec2 } from '../core/geo';
import { CELL, T, type Grid } from './terrain';

/** Suuntia täydessä ympyrässä ja askeleen pituus (m). */
const RAYS = 240;
const STEP = CELL / 2;
const TURN = Math.PI * 2;

export const SIGHT = {
  /**
   * Komentajan silmät korkeusluokittain (tasainen, kukkula, vuori) ja kohteen näkyvä yläosa maasta (m). Hieman yli miehen mitan:
   * korkeusmallin pikkukumpareet eivät peitä, ja kukkulalta näkee oman rinteen reunan yli.
   */
  eye: [3, 7, 11], target: 3,
  /** Esteiden korkeus (m): latvusto ja talot (kalliot). */
  canopy: 14, house: 9,
  /** Kuinka syvälle metsään näkee (m) tiheyden mukaan (–, harva, tavallinen, tiheä). Sama kuin piilon huomaaminen (RULES.hide). */
  forest: [0, 40, 30, 20],
  /** Ilman korkeusmallia: kukkulan ja vuoren arvioitu korkeus luokittain (m). */
  level: [0, 14, 30],
};

/** Näköala: paikka, enimmäisetäisyys r (m) ja joka suunnalle näkyvät askeleet. */
export interface Sight extends Vec2 { r: number; steps: number; open: Uint8Array }

/** Laskee näköalan paikasta p enintään reach metriin. */
export function lookAround(grid: Grid, p: Vec2, reach: number): Sight {
  const steps = Math.ceil(reach / STEP), open = new Uint8Array(RAYS * steps);
  const height = (i: number) => grid.ground ? grid.ground[i] : SIGHT.level[grid.relief[i]];
  const eye = height(grid.index(p)) + SIGHT.eye[grid.level(p)], half = grid.size / 2;
  for (let k = 0; k < RAYS; k++) {
    const a = (k / RAYS) * TURN, dx = Math.cos(a) * STEP, dy = Math.sin(a) * STEP;
    let x = p.x, y = p.y, steepest = -Infinity, murk = 0;
    for (let s = 0; s < steps; s++) {
      x += dx; y += dy;
      if (Math.abs(x) > half || Math.abs(y) > half) break;
      const d = (s + 1) * STEP, i = grid.index({ x, y }), h = height(i) - eye;
      if (murk < 1 && s < 2 || (h + SIGHT.target) / d >= steepest) open[k * steps + s] = 1;
      let top = h;
      if (grid.cells[i] === T.HOUSE) top += SIGHT.house;
      else if (grid.cells[i] === T.FOREST) {
        murk += STEP / SIGHT.forest[grid.dense[i]];
        if (murk >= 1) top += SIGHT.canopy;
      }
      if (top / d > steepest) steepest = top / d;
    }
  }
  return { x: p.x, y: p.y, r: reach, steps, open };
}

/** Näkyykö piste q. */
export function inSight(v: Sight, q: Vec2): boolean {
  const dx = q.x - v.x, dy = q.y - v.y, d = Math.hypot(dx, dy);
  if (d > v.r) return false;
  if (d < STEP) return true;
  const k = ((Math.round((Math.atan2(dy, dx) / TURN) * RAYS) % RAYS) + RAYS) % RAYS;
  return v.open[k * v.steps + Math.min(v.steps - 1, Math.round(d / STEP) - 1)] === 1;
}

/** Kauimmainen näkyvä kohta joka suunnassa: näköraja kartalle. */
export function sightEdge(v: Sight): Vec2[] {
  const out: Vec2[] = [];
  for (let k = 0; k < RAYS; k++) {
    let s = v.steps - 1;
    while (s > 0 && !v.open[k * v.steps + s]) s--;
    const a = (k / RAYS) * TURN, d = Math.min(v.r, (s + 1) * STEP);
    out.push({ x: v.x + Math.cos(a) * d, y: v.y + Math.sin(a) * d });
  }
  return out;
}

/** Piirtää näkyvät alueet polkuina: draw saa jokaisen yhtenäisen kaistaleen kulmat (hieman päällekkäin, jotta saumoja ei jää). */
export function sightWedges(v: Sight, draw: (corners: Vec2[]) => void): void {
  const half = (0.62 / RAYS) * TURN, at = (a: number, d: number) => ({ x: v.x + Math.cos(a) * d, y: v.y + Math.sin(a) * d });
  for (let k = 0; k < RAYS; k++) {
    const a = (k / RAYS) * TURN;
    for (let s = 0; s < v.steps; s++) {
      if (!v.open[k * v.steps + s]) continue;
      const from = s;
      while (s + 1 < v.steps && v.open[k * v.steps + s + 1]) s++;
      const near = Math.max(0, from - 0.1) * STEP, far = Math.min(v.r, (s + 1) * STEP);
      draw([at(a - half, near), at(a - half, far), at(a + half, far), at(a + half, near)]);
    }
  }
}
