// Simulaattori: satunnaiset kartat ja bottiottelut ilman näyttöä. Käytetään tasapainotukseen (npm run sim)
// ja testeissä varmistamaan, että ottelut etenevät ja päättyvät.
import { Bot, type BotStyle } from './ai';
import { BUILDINGS, Game, newGame, UNITS, type BuildingType, type FactionSetup, type RaceId, type UnitType } from './rules';
import { makePlaces } from './places';
import type { ScenarioId } from './scenario';
import { GOALS, type GoalId, type GoalLength } from './victory';
import type { LandmarkKind } from '../map/landmarks';
import { newWaves } from './waves';
import { CELL, Grid, T } from './terrain';

/** Toistettava satunnaisluku (mulberry32). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Arvokohina ruudukolle: sileä 0..1. */
function noise(n: number, scale: number, rand: () => number): Float32Array {
  const g = Math.ceil(n / scale) + 2, pts = new Float32Array(g * g).map(() => rand()), out = new Float32Array(n * n);
  const sm = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const fx = x / scale, fy = y / scale, ix = Math.floor(fx), iy = Math.floor(fy), tx = sm(fx - ix), ty = sm(fy - iy);
    const a = pts[iy * g + ix], b = pts[iy * g + ix + 1], c = pts[(iy + 1) * g + ix], d = pts[(iy + 1) * g + ix + 1];
    out[y * n + x] = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  }
  return out;
}

export type MapKind = 'mixed' | 'forest' | 'lakes' | 'fields' | 'hills' | 'open';
export const MAP_KINDS: MapKind[] = ['mixed', 'forest', 'lakes', 'fields', 'hills', 'open'];

/** Satunnainen suomalainen maasto: metsää, järviä, peltoja, teitä, ojia ja kukkuloita. */
export function randomMap(size: number, rand: () => number, kind: MapKind = 'mixed'): { cells: Uint8Array; relief: Uint8Array } {
  const grid = new Grid(size), n = grid.n, cells = grid.cells, relief = new Uint8Array(n * n);
  const k = { mixed: [0.55, 0.2, 0.62, 0.72], forest: [0.42, 0.15, 0.72, 0.75], lakes: [0.6, 0.3, 0.65, 0.78], fields: [0.68, 0.14, 0.5, 0.78], hills: [0.55, 0.12, 0.62, 0.55], open: [0.85, 0.08, 0.8, 0.85] }[kind];
  const [forestAt, waterAt, fieldAt, hillAt] = k;
  const forest = noise(n, 9, rand), water = noise(n, 14, rand), field = noise(n, 7, rand), hills = noise(n, 16, rand);
  for (let i = 0; i < n * n; i++) {
    if (water[i] < waterAt) cells[i] = T.WATER;
    else if (water[i] < waterAt + 0.03) cells[i] = T.WETLAND;
    else if (forest[i] > forestAt) cells[i] = T.FOREST;
    else if (field[i] > fieldAt) cells[i] = T.FIELD;
    relief[i] = hills[i] > hillAt + 0.15 ? 2 : hills[i] > hillAt ? 1 : 0;
  }
  // Tiet: muutama kiemurteleva tie poikki alueen, polkuja ja ojia.
  const line = (type: number, count: number, wiggle: number) => {
    for (let r = 0; r < count; r++) {
      const vertical = rand() < 0.5;
      let a = Math.floor(rand() * n);
      for (let b = 0; b < n; b++) {
        a = Math.max(0, Math.min(n - 1, a + (rand() < wiggle ? (rand() < 0.5 ? -1 : 1) : 0)));
        const i = vertical ? b * n + a : a * n + b;
        if (type === T.DITCH && cells[i] === T.WATER) continue;
        cells[i] = type;
      }
    }
  };
  line(T.ROAD, 1 + Math.floor(rand() * 2), 0.25);
  line(T.PATH, 2, 0.4);
  line(T.DITCH, Math.floor(rand() * 3), 0.2);
  for (let h = 0; h < n * n * 0.004; h++) {
    const i = Math.floor(rand() * n * n);
    if (cells[i] !== T.WATER) cells[i] = T.HOUSE;
  }
  void CELL;
  return { cells, relief };
}

/** Fantasiarakennuksia satunnaisiin paikkoihin, lajit samassa suhteessa kuin Keravalla. */
function randomPlaces(grid: Grid, count: number, rand: () => number) {
  const mix: LandmarkKind[] = ['inn', 'inn', 'inn', 'inn', 'market', 'market', 'keep', 'tower', 'temple', 'academy'];
  return makePlaces(Array.from({ length: count }, () => {
    const x = (rand() - 0.5) * grid.size * 0.95, y = (rand() - 0.5) * grid.size * 0.95;
    return { kind: mix[Math.floor(rand() * mix.length)], ring: [{ x, y }, { x: x + 14, y }, { x: x + 14, y: y + 9 }, { x, y: y + 9 }] };
  }), grid);
}

export interface SimOptions {
  seed: number; size?: number; map?: MapKind; scenario?: ScenarioId; maxTime?: number; dt?: number;
  /** castle = linnan ylin taso, johon botti rakentaa. */
  factions?: { race: RaceId; style: BotStyle; castle?: number }[];
  /** Käskyt kulkevat komentajalta 📯 (oletus päällä). */
  relay?: boolean;
  /** Voittotapa (oletus valloitus) ja sen pituus. */
  goal?: GoalId; length?: GoalLength;
  /** Loputtomat aallot: yksi botti hirviöitä vastaan. */
  waves?: boolean;
  /** Fantasiarakennuksia kartalla: maalla noin 20, kaupungissa satoja (oletus 0). */
  places?: number;
  /** Kutsutaan joka askeleen jälkeen ennen tapahtumien tyhjennystä (vianetsintään). */
  trace?: (game: Game, time: number) => void;
}
export interface FactionResult {
  race: RaceId; style: BotStyle; place: number; alive: boolean; kills: number; lost: number; level: number; walked: number;
  villages: number; buildings: number; army: number; score: number; built: Partial<Record<BuildingType, number>>; trained: Partial<Record<UnitType, number>>;
  /** Linnan sallittu ja saavutettu taso sekä milloin (s) kukin taso saavutettiin. */
  cap?: number; castle: number; reached: number[];
}
export interface SimResult { seed: number; map: MapKind; time: number; winner: number; reason: string; factions: FactionResult[]; ms: number; /** Aalto, johon peli päättyi, ja torjutut aallot. */ wave?: number; beaten?: number }

/** Pelaa yhden bottiottelun loppuun ilman näyttöä. */
export function runMatch(o: SimOptions): SimResult {
  const t0 = Date.now(), rand = seeded(o.seed), size = o.size ?? 1000, mapKind = o.map ?? 'mixed';
  const { cells, relief } = randomMap(size, rand, mapKind);
  const list: NonNullable<SimOptions['factions']> = o.factions ?? [{ race: 'human', style: 'balanced' }, { race: 'orc', style: 'balanced' }, { race: 'elf', style: 'balanced' }];
  const setups: FactionSetup[] = list.map((f) => ({ race: f.race, bot: true, style: f.style }));
  const state = newGame({ lat: 60, lon: 22 }, size, cells, relief, o.scenario ?? 'mixed', setups, 'bots');
  state.maxTime = o.maxTime ?? 2400;
  state.relay = o.relay ?? true;
  if (o.goal) { state.goal = o.goal; state.goalLength = o.length ?? 'normal'; }
  if (o.waves) state.waves = newWaves();
  const game = new Game(state, rand);
  if (o.places) state.places = randomPlaces(game.grid, o.places, seeded(o.seed + 7));
  game.autoStart();
  const bots = state.factions.map((f) => new Bot(game, f.id, rand));
  bots.forEach((b, i) => { b.maxCastle = list[i].castle ?? b.maxCastle; });
  const reached: number[][] = list.map(() => [0]);
  const built: Partial<Record<BuildingType, number>>[] = list.map(() => ({}));
  const trained: Partial<Record<UnitType, number>>[] = list.map(() => ({}));
  const seenB = new Set<number>(), seenU = new Set<number>();
  const dt = o.dt ?? 0.5;
  let clock = 0;
  while (!game.over) {
    for (const b of bots) b.tick(dt);
    game.tick(dt);
    o.trace?.(game, state.time);
    game.fx.length = 0;
    game.events.length = 0;
    if ((clock += dt) >= 5) {
      clock = 0;
      state.factions.forEach((f, i) => { if (f.alive && f.castleLevel > reached[i].length) reached[i].push(Math.round(state.time)); });
      for (const b of state.buildings) if (b.side >= 0 && !seenB.has(b.id)) { seenB.add(b.id); built[b.side][b.type] = (built[b.side][b.type] ?? 0) + 1; }
      for (const u of state.units) if (u.side >= 0 && !seenU.has(u.id)) { seenU.add(u.id); trained[u.side][u.type] = (trained[u.side][u.type] ?? 0) + 1; }
    }
  }
  return {
    seed: o.seed, map: mapKind, time: Math.round(state.time), winner: state.winner ?? -1, reason: state.reason ?? '', ms: Date.now() - t0, wave: state.waves?.n, beaten: state.waves?.beaten,
    factions: state.factions.map((f, i) => ({
      race: f.race, style: list[i].style, place: f.place ?? 0, alive: f.alive, kills: f.kills, lost: f.lost, level: game.level(i), walked: Math.round(f.walked),
      villages: state.buildings.filter((b) => b.side === i && b.type === 'village').length, buildings: state.buildings.filter((b) => b.side === i).length,
      army: state.units.filter((u) => u.side === i).length, score: Math.round(game.score(i)), built: built[i], trained: trained[i], cap: list[i].castle, castle: f.castleLevel, reached: reached[i],
    })),
  };
}

/** Yhteenveto monesta ottelusta: voittoprosentit tyyleittäin ja roduittain, kesto ja käytetyimmät rakennukset. */
export function summarize(results: SimResult[]): string {
  const lines: string[] = [];
  const by = (key: (f: FactionResult) => string) => {
    const m = new Map<string, { games: number; wins: number; place: number }>();
    for (const r of results) for (const f of r.factions) {
      const k = key(f), e = m.get(k) ?? { games: 0, wins: 0, place: 0 };
      e.games++; e.place += f.place; if (f.place === 1) e.wins++;
      m.set(k, e);
    }
    return [...m].sort((a, b) => b[1].wins / b[1].games - a[1].wins / a[1].games).map(([k, e]) => `  ${k.padEnd(12)} voitot ${String(Math.round(100 * e.wins / e.games)).padStart(3)} %  ka. sija ${(e.place / e.games).toFixed(2)}  (${e.games} peliä)`);
  };
  const times = results.map((r) => r.time).sort((a, b) => a - b);
  lines.push(`Otteluita ${results.length}, kesto mediaani ${Math.round(times[times.length >> 1] / 60)} min (min ${Math.round(times[0] / 60)}, max ${Math.round(times[times.length - 1] / 60)})`);
  lines.push(`Aikaraja: ${results.filter((r) => r.reason === '⏰').length}, komentaja kaatui: ${results.filter((r) => r.reason.startsWith('💀')).length}, linna tuhottiin: ${results.filter((r) => r.reason.startsWith('🏰')).length}`);
  for (const d of Object.values(GOALS)) { const n = results.filter((r) => r.reason === `${d.icon} ${d.name}`).length; if (n) lines.push(`${d.name}: ${n}`); }
  const waves = results.flatMap((r) => (r.wave ? [r.wave] : [])).sort((a, b) => a - b);
  if (waves.length) {
    lines.push(`Aalto, johon peli päättyi: mediaani ${waves[waves.length >> 1]}, vaihtelu ${waves[0]}–${waves[waves.length - 1]}`);
    lines.push('  ' + [...new Set(waves)].map((n) => `${n}: ${waves.filter((x) => x === n).length}`).join('  '));
  }
  lines.push('Tyylit:', ...by((f) => f.style));
  lines.push('Rodut:', ...by((f) => f.race));
  if (results.some((r) => r.factions.some((f) => f.cap))) lines.push('Linnan sallittu taso:', ...by((f) => `taso ${f.cap}`));
  const mid = (l: number) => { const xs = results.flatMap((r) => r.factions.map((f) => f.reached[l - 1])).filter((x) => x > 0).sort((a, b) => a - b); return xs.length ? `${Math.round(xs[xs.length >> 1] / 60)} min (${xs.length} linnaa)` : '-'; };
  lines.push(`Linnan taso 2: ${mid(2)}, taso 3: ${mid(3)} (mediaani)`);
  const avg = (fn: (f: FactionResult) => number, pick: (f: FactionResult) => boolean = () => true) => {
    const xs = results.flatMap((r) => r.factions.filter(pick).map(fn));
    return xs.length ? (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(1) : '-';
  };
  lines.push(`Voittajan ka.: taso ${avg((f) => f.level, (f) => f.place === 1)}, kävely ${avg((f) => f.walked, (f) => f.place === 1)} m, kyliä ${avg((f) => f.villages, (f) => f.place === 1)}, tappoja ${avg((f) => f.kills, (f) => f.place === 1)}`);
  lines.push(`Kaikki ka.: taso ${avg((f) => f.level)}, kävely ${avg((f) => f.walked)} m, kyliä ${avg((f) => f.villages)}, tappoja ${avg((f) => f.kills)}`);
  const sum = (pick: (f: FactionResult) => Partial<Record<string, number>>) => {
    const m = new Map<string, number>();
    for (const r of results) for (const f of r.factions) for (const [k, v] of Object.entries(pick(f))) m.set(k, (m.get(k) ?? 0) + (v ?? 0));
    return [...m].sort((a, b) => b[1] - a[1]);
  };
  lines.push('Rakennettu (yht.): ' + sum((f) => f.built).map(([k, v]) => `${BUILDINGS[k as BuildingType]?.icon ?? k}${v}`).join(' '));
  lines.push('Koulutettu (yht.): ' + sum((f) => f.trained).map(([k, v]) => `${UNITS[k as UnitType]?.icon ?? k}${v}`).join(' '));
  return lines.join('\n');
}
