import { AREA_SHAPES, GameArea, type AreaShape } from '../core/gameArea';

/** Laitteelle tallennettavat asetukset (localStorage). */
const KEYS = {
  headingOffset: 'tornipeli.headingOffset',
  arFov: 'tornipeli.arFov',
  arTilt: 'tornipeli.arTilt',
  arWonder: 'tornipeli.arWonder',
  arFloat: 'tornipeli.arFloat',
  area: 'tornipeli.area',
  player: 'tornipeli.player',
  sim: 'tornipeli.sim',
  simStart: 'tornipeli.simStart',
  lastGame: 'tornipeli.lastGame',
  friend: 'tornipeli.kaveri',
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
  /**
   * Kompassin korjaus (°). Kompassin virhe muuttuu paikan ja päivän mukaan, joten vanha korjaus vain kääntäisi suunnan vikaan:
   * se kelpaa puoli tuntia, jotta kohdistus säilyy sivun päivityksessä. Vanhan version pelkkä luku ohitetaan.
   */
  loadHeadingOffset(now = Date.now()): number {
    const v = read<{ deg: number; at: number }>(KEYS.headingOffset);
    return v && Number.isFinite(v.deg) && now - v.at < 30 * 60_000 ? v.deg : 0;
  },
  saveHeadingOffset: (deg: number) => write(KEYS.headingOffset, { deg, at: Date.now() }),
  /** Suunta on joskus kohdistettu, eli pelaaja tuntee kohdistuksen. */
  hasAligned: () => read<unknown>(KEYS.headingOffset) !== null,

  /** Takakameran kuvakulma pitkällä sivulla (°). Selain ei kerro sitä, joten pelaaja säätää sen kohdistuksessa. */
  loadArFov: () => Math.min(90, Math.max(45, read<number>(KEYS.arFov) ?? 65)),
  saveArFov: (v: number) => write(KEYS.arFov, v),
  /** Kameranäkymän kallistuksen korjaus (°): asentoanturi ja kamera eivät ole aivan samassa kulmassa. */
  loadArTilt: () => Math.min(15, Math.max(-15, read<number>(KEYS.arTilt) ?? 0)),
  saveArTilt: (v: number) => write(KEYS.arTilt, v),
  /** Kameranäkymän ihmettelytila ✨ (off, castle, fire). */
  loadWonder: () => read<string>(KEYS.arWonder),
  saveWonder: (v: string) => write(KEYS.arWonder, v),
  /** Kameranäkymän linnat ja joukot leijuvina 🪽. */
  loadArFloat: () => read<boolean>(KEYS.arFloat) === true,
  saveArFloat: (v: boolean) => write(KEYS.arFloat, v),

  /** Pelialue tallennetaan pelikohtaisesti (palvelimen kopio, jotta kartta näkyy heti avattaessa). */
  loadArea(game: string): GameArea | null {
    const a = read<{ lat: number; lon: number; size: number; shape?: AreaShape; poly?: [number, number][] }>(`${KEYS.area}.${game}`);
    if (!a || !Number.isFinite(a.lat) || !Number.isFinite(a.lon)) return null;
    const poly = Array.isArray(a.poly) && a.poly.length >= 3 ? a.poly.map(([x, y]) => ({ x, y })) : null;
    const shape = AREA_SHAPES.includes(a.shape as AreaShape) && (a.shape !== 'custom' || poly) ? a.shape! : 'square';
    return new GameArea({ lat: a.lat, lon: a.lon }, a.size || 1000, shape, shape === 'custom' ? poly : null);
  },
  saveArea: (game: string, a: GameArea) => write(`${KEYS.area}.${game}`, {
    lat: a.center.lat, lon: a.center.lon, size: a.sizeMeters, shape: a.shape,
    poly: a.poly?.map((p) => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10]),
  }),

  loadPlayer: () => read<{ id: string; team: string }>(KEYS.player),
  savePlayer: (p: { id: string; team: string }) => write(KEYS.player, p),

  loadLastGame: () => read<string>(KEYS.lastGame),
  saveLastGame: (code: string) => write(KEYS.lastGame, code),

  /** Tällä laitteella luodun kaveripelin koodi (tämä laite on sen isäntä). */
  loadFriendCode: () => read<string>(KEYS.friend),
  saveFriendCode: (code: string) => write(KEYS.friend, code),
  /** Poistaa pelin alueen ja strategiapelin tallennuksen. */
  dropGame(game: string): void {
    try {
      localStorage.removeItem(`${KEYS.area}.${game}`);
      localStorage.removeItem(`irl-strategia.${game}`);
    } catch { /* ei tallennusta */ }
  },

  loadSim: () => read<boolean>(KEYS.sim) ?? false,
  saveSim: (v: boolean) => write(KEYS.sim, v),
  /** Tietokonetilan aloituspaikka (karkea selainsijainti), jos pelialuetta ei vielä ole. */
  loadSimStart: () => read<{ lat: number; lon: number }>(KEYS.simStart),
  saveSimStart: (c: { lat: number; lon: number }) => write(KEYS.simStart, c),
};
