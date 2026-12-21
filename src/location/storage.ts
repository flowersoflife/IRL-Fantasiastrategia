import { AREA_SHAPES, GameArea, type AreaShape } from '../core/gameArea';

/** Laitteelle tallennettavat asetukset (localStorage). */
const KEYS = {
  headingOffset: 'tornipeli.headingOffset',
  area: 'tornipeli.area',
  player: 'tornipeli.player',
  sim: 'tornipeli.sim',
  simStart: 'tornipeli.simStart',
  lastGame: 'tornipeli.lastGame',
};

function read<T>(key: string): T | null {
  try {
    const s = localStorage.getItem(key);
    return s ? (JSON.parse(s) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* yksityinen selaustila tms. */
  }
}

export const Storage = {
  loadHeadingOffset: () => read<number>(KEYS.headingOffset) ?? 0,
  saveHeadingOffset: (v: number) => write(KEYS.headingOffset, v),

  /** Pelialue tallennetaan pelikohtaisesti (palvelimen kopio, jotta kartta näkyy heti avattaessa). */
  loadArea(game: string): GameArea | null {
    const a = read<{ lat: number; lon: number; size: number; shape?: AreaShape }>(`${KEYS.area}.${game}`);
    return a && Number.isFinite(a.lat) && Number.isFinite(a.lon) ? new GameArea({ lat: a.lat, lon: a.lon }, a.size || 1000, AREA_SHAPES.includes(a.shape as AreaShape) ? a.shape : 'square') : null;
  },
  saveArea: (game: string, a: GameArea) => write(`${KEYS.area}.${game}`, { lat: a.center.lat, lon: a.center.lon, size: a.sizeMeters, shape: a.shape }),

  loadPlayer: () => read<{ id: string; team: string }>(KEYS.player),
  savePlayer: (p: { id: string; team: string }) => write(KEYS.player, p),

  loadLastGame: () => read<string>(KEYS.lastGame),
  saveLastGame: (code: string) => write(KEYS.lastGame, code),

  loadSim: () => read<boolean>(KEYS.sim) ?? false,
  saveSim: (v: boolean) => write(KEYS.sim, v),
  /** Tietokonetilan aloituspaikka (karkea selainsijainti), jos pelialuetta ei vielä ole. */
  loadSimStart: () => read<{ lat: number; lon: number }>(KEYS.simStart),
  saveSimStart: (c: { lat: number; lon: number }) => write(KEYS.simStart, c),
};
