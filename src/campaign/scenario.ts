// Skenaariot: kohteet, joista pelaajat kilpailevat. Ne sijoitetaan pelaajien väliin maaston mukaan:
// kultasuoni kukkulalle tai vuorelle, manalähde veden äärelle tai huipulle, aarre mieluiten metsään.

import type { Vec2 } from '../core/geo';
import { RELIEF } from './relief';
import { CELL, T, type Grid } from './terrain';

export type SiteKind = 'mana' | 'gold' | 'treasure' | 'horse' | 'obelisk';
export interface Site extends Vec2 {
  id: number;
  kind: SiteKind;
  /** -1 = ei kenenkään, muuten valtakunnan indeksi. */
  owner: number;
  /** Valtauksen eteneminen sekunteina valtakunnalle cap. */
  hold: number;
  cap?: number;
  /** Aarre on jo noudettu. */
  taken?: boolean;
  /** Obeliski on herännyt, ja paikalla on useampi valtakunta (victory.ts). */
  awake?: boolean; contested?: boolean;
  /** Vartijoiden määrä aloituksessa (hirviöleiri kohteen vieressä). */
  guards: number;
}

export const SITES: Record<SiteKind, { name: string; icon: string; info: string }> = {
  mana: { name: 'Manalähde', icon: '🔮', info: 'Vallattuna tuottaa manaa komentajan taikoihin ja velhoille' },
  gold: { name: 'Kultasuoni', icon: '💰', info: 'Vallattuna tuottaa kultaa, kultakaivos vieressä vielä enemmän' },
  treasure: { name: 'Aarre', icon: '💎', info: 'Komentaja noutaa aarteen kävelemällä sen luo' },
  horse: { name: 'Hevoslaidun / pyöräparkki', icon: '🐎', info: 'Komentaja saa täältä hevosen: pyörällä pysyy mukana' },
  obelisk: { name: 'Obeliski', icon: '🗼', info: 'Voittotavan kohde: kello käy sille, joka on täällä yksin' },
};

export type ScenarioId = 'mixed' | 'goldrush' | 'manawell' | 'treasure';
interface ScenarioDef { name: string; info: string; sites: { kind: SiteKind; guards: number }[] }
export const SCENARIOS: Record<ScenarioId, ScenarioDef> = {
  mixed: {
    name: 'Sekalainen', info: 'Manalähde, kultasuoni ja kaksi aarretta',
    sites: [{ kind: 'mana', guards: 0 }, { kind: 'gold', guards: 0 }, { kind: 'treasure', guards: 3 }, { kind: 'treasure', guards: 0 }],
  },
  goldrush: {
    name: 'Kultaryntäys', info: 'Kolme kultasuonta keskellä, yksi vartioitu aarre',
    sites: [{ kind: 'gold', guards: 0 }, { kind: 'gold', guards: 0 }, { kind: 'gold', guards: 2 }, { kind: 'treasure', guards: 3 }],
  },
  manawell: {
    name: 'Suuri manalähde', info: 'Vahvasti vartioitu manalähde aivan keskellä ja pienempi sivussa',
    sites: [{ kind: 'mana', guards: 5 }, { kind: 'mana', guards: 0 }, { kind: 'treasure', guards: 0 }],
  },
  treasure: {
    name: 'Aarteenetsintä', info: 'Neljä aarretta, joista kahta vartioivat hirviöt',
    sites: [{ kind: 'treasure', guards: 0 }, { kind: 'treasure', guards: 3 }, { kind: 'treasure', guards: 4 }, { kind: 'treasure', guards: 0 }],
  },
};

const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

/** Voiko kohteen vallata (aarre ja laidun haetaan käymällä). */
export const capturable = (kind: SiteKind) => kind === 'mana' || kind === 'gold';

/** Kuinka hyvin ruutu sopii kohteelle (suurempi on parempi). */
export function siteFit(g: Grid, i: number, kind: SiteKind): number {
  const p = g.center(i), r = 3;
  let water = 0, forest = 0, open = 0;
  const cx = i % g.n, cy = Math.floor(i / g.n);
  for (let y = Math.max(0, cy - r); y <= Math.min(g.n - 1, cy + r); y++) for (let x = Math.max(0, cx - r); x <= Math.min(g.n - 1, cx + r); x++) {
    const t = g.cells[y * g.n + x];
    if (t === T.WATER || t === T.DITCH) water++;
    if (t === T.FOREST) forest++;
    if (t === T.FIELD || t === T.OPEN || t === T.ROAD) open++;
  }
  const level = g.level(p);
  switch (kind) {
    case 'gold': return level * 40 + (level === RELIEF.FLAT ? 0 : 20);
    case 'mana': return Math.min(water, 12) * 4 + level * 25;
    case 'treasure': return Math.min(forest, 20) * 2;
    case 'horse': return Math.min(open, 40) - level * 20;
    case 'obelisk': return 0;   // oma paikanhaku: victory.ts
  }
}

/**
 * Sijoittaa skenaarion kohteet linnan ja linnakkeen väliin. reachable kertoo, pääseekö ruutuun maitse.
 * Ensimmäinen kohde menee lähimmäs keskikohtaa, muut levittäytyvät sen ympärille.
 */
export function placeSites(g: Grid, scenario: ScenarioId, a: Vec2, b: Vec2, reachable: (p: Vec2) => boolean, random: () => number, firstId: number): Site[] {
  const sites: Site[] = [], span = dist(a, b), mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const candidates: number[] = [];
  for (let i = 0; i < g.cells.length; i += 1) {
    if (!g.passable(i)) continue;
    const p = g.center(i), da = dist(p, a), db = dist(p, b), share = da / (da + db);
    if (share < 0.28 || share > 0.72 || da < 60 || db < 60) continue;
    if (Math.abs(p.x) > g.size / 2 - CELL * 2 || Math.abs(p.y) > g.size / 2 - CELL * 2) continue;
    candidates.push(i);
  }
  SCENARIOS[scenario].sites.forEach((want, k) => {
    let best = -1, score = -Infinity;
    for (let tries = 0; tries < 400 && candidates.length; tries++) {
      const i = candidates[Math.floor(random() * candidates.length)], p = g.center(i);
      if (sites.some((s) => dist(s, p) < Math.max(60, span * 0.18)) || !reachable(p)) continue;
      // Ensimmäinen kohde keskelle, muut sivuille. Tasapuolisuus: etäisyydet pelaajiin lähes samat.
      const fair = -Math.abs(dist(p, a) - dist(p, b)) * 0.6;
      const place = k === 0 ? -dist(p, mid) * 0.8 : -Math.abs(dist(p, mid) - span * 0.22) * 0.4;
      const v = siteFit(g, i, want.kind) + fair + place + random() * 15;
      if (v > score) { score = v; best = i; }
    }
    if (best < 0) return;
    const p = g.center(best);
    sites.push({ id: firstId + k, kind: want.kind, x: p.x, y: p.y, owner: -1, hold: 0, guards: want.guards });
  });
  return sites;
}
