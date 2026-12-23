import L from 'leaflet';
import { GameArea } from '../core/gameArea';
import { fromLocalMeters, toLocalMeters } from '../core/geo';
import type { GeoCoordinate, Vec2 } from '../core/geo';
import { askOrientation, attitude } from '../location/attitude';
import { PoseSwitch } from '../ar/optics';
import { h } from '../ui/dom';
import { iconHtml, rich, setText } from '../ui/icons';
import { BUILDING_ICON } from './art';
import { Bot, BOT_STYLE_IDS, type BotStyle } from './ai';
import { FogLayer } from './fogLayer';
import { openLibrary } from './library';
import { FxLayer } from './fxLayer';
import { fetchElevation, fetchHeights } from './relief';
import { loadCanopy } from '../map/canopy';
import { loadDem } from '../map/dem';
import { findTrees } from '../map/trees';
import {
  BUILDINGS, decodeGround, encodeGround, Game, GROUPS, newGame, RACE_IDS, RACES, RULES, SPELLS, TERRAIN_VERSION, UNITS, XP_LEVELS,
  type Building, type BuildingType, type CampaignState, type Eye, type SightRing, type FactionSetup, type Group, type Order, type SpellId, HORSE_MODES,
} from './rules';
import { voiceAreas } from './relay';
import { makePlaces, placeAt, shownPlaces, type Place } from './places';
import { SCENARIOS, type Site } from './scenario';
import { goalStrip } from './viewGoal';
import { alertText, BossBanner, waveStrip } from './viewWaves';
import { bossesOf, newWaves } from './waves';
import { GOALS, LENGTHS } from './victory';
import { Sfx } from './sfx';
import { SquadLayer } from './squadLayer';
import { applyShape, CELL, Grid } from './terrain';
import { fetchHouses, fetchTerrain } from './vectorTiles';
import { clock, meter, Tips, Toasts } from './viewKit';
import { MapPieces } from './viewMap';
import { AREA_SIZES, Panels, type AreaCfg, type BotSetup, type Host, type Pick, type Rival, type GoalSetup, type SoloSetup } from './viewPanels';
import { aerialCanvas } from '../map/aerial';
import type { TileSource } from '../map/tileSources';
import type { ArView, Mark } from '../ar/arView';
import type { Orientation } from '../location/orientation';
import type { Detail, World3D } from '../view3d/world3d';
import { GUEST_FID, HOST_FID, RemoteGame } from './duel';
import type { DuelGuest, DuelHost } from './duelSession';

/** Moottorin askel (s peliaikaa). */
const STEP = 0.25;
/** Tietokonetilassa komentaja pysyy napsautuskävelyn mukana (3,5 m/s), mutta ei juoksun. */
const DESKTOP_PACE = 1.8;
/** Enintään näin monta askelta yhdellä kuvalla (16× nopeus hitaalla laitteella), ja aikaraja millisekunteina. */
const MAX_STEPS = 8, STEP_BUDGET_MS = 14;
/** Bottiottelun nopeudet. */
const SPEEDS = [0, 1, 4, 16];
/** 3D-näkymän valinta laitteella. */
const PREF_3D = 'tornipeli.3d';
/** Komentajan näkymä nostosta: '1' = käytössä, '0' = pois, puuttuu = ei vielä kokeiltu (nosto kysyy). */
const PREF_AR = 'tornipeli.ar';
const prefAr = () => { try { return localStorage.getItem(PREF_AR); } catch { return null; } };
const setPrefAr = (v: '0' | '1') => { try { localStorage.setItem(PREF_AR, v); } catch { /* ei tallennusta */ } };
/** Yläpalkin lisätiedot auki laitteella. */
const PREF_MORE = 'tornipeli.ylapalkki';
const TERRAIN_ICONS: Record<string, string> = { avomaa: '🟩', tie: '🛣️', polku: '🥾', pelto: '🌾', metsä: '🌲', suo: '🟫', oja: '〰️', vesi: '💧', rakennus: '🏠', reuna: '🚫' };

export interface ViewOptions {
  /** solo = oma peli GPS:llä, bots = bottiottelu katsottavana. */
  mode?: 'solo' | 'bots';
  /** Alarivin paikka toimintonapeille (Hud). Puuttuessa näkymä tekee oman rivin. */
  bar?: HTMLElement;
  /** Koko pelialue näkyviin. */
  fitArea?: () => void;
  /** Kartta takaisin pelaajan kohdalle ja seuraamaan. */
  recenter?: () => void;
  /** Kaveripeli: tämän laitteen osuus ja kutsulinkin jakaminen. */
  duel?: { session: DuelHost | DuelGuest; share: () => void };
  /** Uusi kaveripeli tällä alueella (yksinpelin aloitusasetuksista). */
  friend?: () => void;
  /** Peli ilman GPS:ää tietokonetilassa. */
  goDesktop?: () => void;
}

/**
 * Pelinäkymä: yhdistää moottorin (rules.ts), botit (ai.ts), kartan ja käyttöliittymän.
 * Yksinpelissä pelaajan GPS-sijainti on komentaja; bottiottelussa kaikki valtakunnat ovat botteja ja peliä katsotaan.
 * Peli etenee vain, kun sivu on näkyvissä. Yksinpeli tallentuu laitteelle, bottiottelu ei.
 */
export class CampaignView implements Host {
  game: Game | null = null;
  /** Ihmispelaajan valtakunta (yksinpelissä 0). */
  fid = 0;
  selected: Group | 'all' = 'all';
  readonly mode: 'solo' | 'bots';
  readonly tips: Tips;
  readonly sfx = new Sfx();
  private readonly toasts = new Toasts();
  private readonly panels: Panels;
  private readonly pieces: MapPieces;
  private squads: SquadLayer;
  private readonly fx: FxLayer;
  private bots: Bot[] = [];
  private area: GameArea | null = null;
  private pos: GeoCoordinate | null = null;
  private accuracy = Infinity;
  private hasFix = false;
  private loading = 0;
  private last = 0;
  private owed = 0;
  private sinceSave = 0;
  private sinceUi = 1;
  private sinceFollow = 0;
  private picking: Pick | null = null;
  private endShown = false;
  private showTerrain = false;
  private speed = 4;
  /** Bottiottelussa seurattava valtakunta (null = vapaa kamera). */
  private follow: number | null = null;
  private flat: { cells: Uint8Array; relief: Uint8Array; ground: Float32Array | null } | null = null;
  private readonly peak = new Map<number, number>();
  private soloCfg: SoloSetup;
  private botCfg: BotSetup;

  private readonly top = h('div', { class: 'cv-top hidden' });
  private topUpdate: (() => void) | null = null;
  private readonly bar: HTMLElement;
  private readonly actionBtns = new Map<string, HTMLElement>();
  /** 3D-näkymä (ladataan vasta, kun se avataan). */
  private w3d: World3D | null = null;
  private w3dCells: Uint8Array | null = null;
  /** Komentajan näkymä 📷 (AR): päällä, kunnes suljetaan; näkyy vain puhelin pystyssä. */
  private ar: ArView | null = null;
  private arCells: Uint8Array | null = null;
  private arBusy = false;
  /** Puhelimen nosto ilman 📷-nappia: tunnistus, onko tämä nosto jo käsitelty, ja milloin ruutua on viimeksi kosketettu (ms). */
  private readonly raise = new PoseSwitch();
  private raised = false;
  private touchedAt = -Infinity;
  private readonly arAsk = h('div', { class: 'ar-ask hidden' });
  private speedGps: number | null = null;
  private fixTime = 0;
  /** Kompassin korjaus kohdistuksesta (main.ts asettaa). */
  /** Puhelimen suunta, jos se tulee antureista: sama kohdistus kartalla ja komentajan näkymässä. */
  sensors: Orientation | null = null;
  onHeadingOffset: ((deg: number) => void) | null = null;
  /** Asentoanturin lupa saatiin: kartan suuntanuolikin toimii. */
  onSensors: (() => void) | null = null;
  private scene: { key: string; heights: Float32Array | null; detail: Detail } | null = null;
  /** Ilmakuva 3D-maaston pinnaksi (null = pelin oma piirretty pinta). */
  private photo: TileSource | null = null;
  private readonly credit = h('div', { class: 'cv-credit hidden' });
  /** 3D-näkymän napautuksen näytön piste (osumat lasketaan siitä). */
  private clickAt: { x: number; y: number } | null = null;
  private ghostEl: HTMLElement | null = null;
  private readonly btn3d = h('button', { class: 'btn cv-act' }, ...rich('🏔️'));
  private readonly btnAr = h('button', { class: 'btn cv-act' }, '📷');

  constructor(
    private readonly map: L.Map,
    private readonly hudRoot: HTMLElement,
    private readonly saveKey: string,
    private readonly opts: ViewOptions = {},
  ) {
    const root = hudRoot;
    this.mode = opts.mode ?? 'solo';
    this.tips = new Tips(root);
    root.classList.add('cv-root');
    root.append(this.top, this.toasts.el, this.boss.el);
    // Kosketus vapauttaa kameran, joka katsoo pomoa.
    document.addEventListener('pointerdown', () => { this.watch = null; }, true);
    this.panels = new Panels(this, root);
    this.bar = opts.bar ?? root.appendChild(h('div', { class: 'bar cv-own-bar' }));
    this.soloCfg = opts.duel ? loadSolo(DUEL_KEY, 0) : loadSolo();
    this.botCfg = loadBots();
    this.buildBar();
    this.btn3d.dataset.k = 'view3d';
    this.bar.append(this.btn3d);
    root.append(this.credit);
    if (this.mode === 'solo') {
      this.btnAr.dataset.k = 'ar';
      this.bar.append(this.btnAr);
      this.btnAr.addEventListener('click', (e) => { e.stopPropagation(); if (this.tips.swallow(this.btnAr)) return; this.tips.hide(); if (this.ar) { this.stopAr(); setPrefAr('0'); this.toast('📷 Puhelimen nosto ei enää avaa kameraa', 2500); } else void this.startAr(); });
      this.watchRaise(root);
      this.tips.attach(this.btnAr, () => '📷 Komentajan näkymä: nosta puhelin pystyyn, niin näet pelin kameran kuvassa. Vaakatasossa näkyy kartta. Napista nosto pois päältä ja takaisin.');
    }
    this.btn3d.addEventListener('click', (e) => { e.stopPropagation(); if (this.tips.swallow(this.btn3d)) return; this.tips.hide(); void this.toggle3D(); });
    this.tips.attach(this.btn3d, () => (this.w3d ? '🗺️ Kartta' : '🏔️ 3D-näkymä (vasen veto siirtää, oikea kääntää, rulla zoomaa)'));
    this.pieces = new MapPieces(map, (p) => this.ll(p));
    this.fogLayer = new FogLayer(map, (p) => this.ll(p));
    this.squads = this.newSquads();
    this.fx = new FxLayer((p) => this.latLng(p)).addTo(map);
    map.on('click', (e: L.LeafletMouseEvent) => this.onMapClick(e.latlng));
    // Hiirellä rakennettaessa haamu kursorin kohdalla: ✅ tai syy, miksi tähän ei voi rakentaa.
    map.on('mousemove', (e: L.LeafletMouseEvent) => this.ghostAt(e.latlng));
    map.on('mouseout', () => this.ghostAt(null));
    // Koko 1 km alue mahtuu puhelimen ruudulle vain murtolukuzoomilla; kaukaa rakennukset pienempinä.
    map.options.zoomSnap = 0.25;
    const zoomClass = () => map.getContainer().classList.toggle('cv-far', map.getZoom() < 16);
    map.on('zoomend', zoomClass);
    zoomClass();
    // Ääni herätetään ensimmäisellä napautuksella (selainten sääntö).
    const unlock = () => { if (!this.sfx.ready) this.sfx.unlock(); };
    document.addEventListener('pointerdown', unlock, true);
    document.addEventListener('click', unlock, true);
    // Napin painallukseen hiljainen naksahdus (ei karttaa napautettaessa).
    document.addEventListener('click', (e) => {
      if ((e.target as Element | null)?.closest?.('button')) this.sfx.ui('click');
    }, true);
    document.addEventListener('visibilitychange', () => {
      this.duel?.setHidden(document.visibilityState === 'hidden');
      if (document.visibilityState === 'hidden') { this.save(); this.hiddenAt = Date.now(); return; }
      void this.keepAwake();
      this.last = performance.now();
      if (this.hiddenAt && this.mode === 'solo' && this.fid >= 0 && !this.duel) this.game?.catchUp(this.fid, (Date.now() - this.hiddenAt) / 1000);
      this.hiddenAt = 0;
    });
    window.addEventListener('pagehide', () => this.save());
    void this.keepAwake();
    this.loop();
  }

  // ---------- Kaveripeli ----------

  private get duel(): DuelHost | DuelGuest | null { return this.opts.duel?.session ?? null; }
  /** Kaverin laite: peli lasketaan isännän laitteella. */
  private get remote(): DuelGuest | null { const d = this.duel; return d?.guest ? d : null; }
  get friend(): 'host' | 'guest' | null { const d = this.duel; return !d ? null : d.guest ? 'guest' : 'host'; }
  share(): void { this.opts.duel?.share(); }
  playFriend(): void { this.opts.friend?.(); }
  get goDesktop(): (() => void) | null { return this.duel && !this.desktop ? this.opts.goDesktop ?? null : null; }
  /** Isännän tila tuli: peli, sen alku tai hylätty linnan paikka. */
  receiveGame(g: RemoteGame): void {
    // Oletuksena eri rotu kuin isännällä, jotta valtakunnat erottaa kuvakkeesta.
    if (this.game?.s.duel?.run !== g.s.duel?.run && this.soloCfg.race === g.f(HOST_FID).race) this.soloCfg.race = RACE_IDS.find((r) => r !== this.soloCfg.race)!;
    this.begin(g);
    if (g.s.phase !== 'play') return;
    if (this.map.getZoom() < 16) this.map.setZoom(17, { animate: false });
    if (!this.recenter()) this.opts.recenter?.();
  }
  /** Kaveri avasi kutsulinkin: odotetaan isännän kenttää. */
  waitFriend(): void { this.lobby(null); }

  /** Tilariville: miksi peli odottaa kaveria, tai null. */
  duelStatus(): string | null { return this.duel?.status() ?? null; }

  /** Ennen peliä: isännälle kutsu, kaverille asetukset tai odotus. */
  private lobby(g: Game | null): void {
    const d = this.duel!;
    if (!d.guest) {
      if (g?.castleOf(HOST_FID)) this.panels.invite(() => (d.here ? '✅ Kaveri on linjoilla ja valitsee linnansa paikkaa.' : 'Odotetaan kaveria. Pidä tämä sivu auki.'));
      else this.panels.setup(this.soloCfg);
    } else if (!g) this.panels.wait('👥⏳', () => d.hint());
    else if (d.waiting) this.panels.wait('🏰⏳', () => 'Linnaa perustetaan.');
    else this.panels.setup(this.soloCfg);
  }

  /** Kaverin linna: isäntä sijoittaa sen ja aloittaa pelin. */
  private joinGame(g: RemoteGame, cfg: SoloSetup, here: boolean, at?: Vec2): void {
    const me = this.area!.toLocal(this.pos!);
    g.moveCommander(GUEST_FID, me);
    let spot = here ? this.findSpot(g, GUEST_FID, 'castle') : at ?? this.randomSpot(g, GUEST_FID);
    if (!spot) return this.toast('🎲❌');
    if (!here && this.desktop) {
      spot = g.grid.center(g.grid.nearestPassable(g.grid.index(spot)));
      g.moveCommander(GUEST_FID, spot);
    }
    const why = g.whyNotBuild(GUEST_FID, 'castle', spot);
    if (why) return this.toast(why.startsWith('🏰↔️') ? `${why} Liian lähellä kaverin linnaa` : why, 4000);
    this.saveSetup();
    this.myCastleAt = null;
    this.spotMarks.clearLayers();
    g.join(cfg.race, spot);
    this.lobby(g);
  }

  // ---------- Koordinaatit ----------

  private ll(p: Vec2): L.LatLngTuple {
    const c = this.area!.toGeo(p);
    return [c.lat, c.lon];
  }

  private latLng(p: Vec2): L.LatLng {
    const c = this.area ? this.area.toGeo(p) : { lat: 0, lon: 0 };
    return L.latLng(c.lat, c.lon);
  }

  // ---------- Alue ja maasto ----------

  /** Uusi pelialue: jatketaan tallennettua peliä, jos se on samalla alueella. Muuten luetaan maasto ja aloitetaan alusta. */
  async setArea(area: GameArea): Promise<void> {
    this.area = area;
    const ticket = ++this.loading;
    this.clearGame();
    if (this.remote) return this.lobby(null);   // kenttä ja peli tulevat isännältä
    const raw = loadRaw(this.saveKey, area);
    if (raw && this.mode === 'solo' && raw.current) {
      const saved = raw.state as CampaignState;
      if (saved.terrain !== TERRAIN_VERSION) {
        this.panels.loading();
        try {
          const [grid, { relief, ground }] = await Promise.all([fetchTerrain(area.center, area.sizeMeters), fetchElevation(area.center, area.sizeMeters)]);
          saved.cells = applyShape(grid.cells, area).join('');
          saved.relief = relief.join('');
          saved.ground = encodeGround(ground);
          saved.terrain = TERRAIN_VERSION;
        } catch (e) {
          console.warn('Maaston päivitys epäonnistui, jatketaan vanhalla', e);
        }
        if (ticket !== this.loading) return;
      }
      this.begin(new Game(saved));
      if (saved.phase === 'play') this.toast('▶️');
      return;
    }
    if (raw) {
      // Vanha tallennus (toinen moottori) tai bottiottelu: maasto käytetään uudelleen, peli alkaa alusta.
      const n = Math.round(area.sizeMeters / CELL);
      const cells = Uint8Array.from(raw.state.cells as string, Number);
      const relief = typeof raw.state.relief === 'string' && raw.state.relief.length === n * n ? Uint8Array.from(raw.state.relief, Number) : new Uint8Array(n * n);
      this.ready(cells, relief, decodeGround(raw.state.ground as string | undefined, n * n));
      if (!raw.current) this.toast('🆕');
      return;
    }
    this.panels.loading();
    try {
      const [grid, { relief, ground }] = await Promise.all([fetchTerrain(area.center, area.sizeMeters), fetchElevation(area.center, area.sizeMeters)]);
      if (ticket !== this.loading) return;
      this.ready(grid.cells, relief, ground);
      const top = grid.shares().slice(0, 4).map((s) => `${TERRAIN_ICONS[s.name] ?? s.name} ${Math.round(s.share * 100)}%`);
      const hills = relief.filter((r) => r > 0).length / Math.max(1, relief.length);
      if (hills > 0.01) top.push(`⛰️ ${Math.round(hills * 100)}%`);
      this.toast(top.join('  '), 6000);
    } catch (e) {
      if (ticket !== this.loading) return;
      console.warn('Maaston haku epäonnistui', e);
      this.panels.terrainError();
    }
  }

  /** Maasto luettu: yksinpelissä asetukset ja linnan perustus, bottiottelussa ottelun asetukset. */
  private ready(cells: Uint8Array, relief: Uint8Array, ground: Float32Array | null = null): void {
    if (this.area) applyShape(cells, this.area);
    this.flat = { cells, relief, ground };
    if (this.mode === 'bots') {
      this.after3d();
      this.opts.fitArea?.();
      this.panels.botSetup(this.botCfg);
      return;
    }
    const a = this.area!;
    this.begin(new Game(newGame(a.center, a.sizeMeters, cells, relief, this.soloCfg.scenario, this.soloSetups(this.soloCfg), 'solo', ground)));
  }

  retry(): void {
    if (this.area) void this.setArea(this.area);
  }

  playFlat(): void {
    if (!this.area) return;
    const n = new Grid(this.area.sizeMeters);
    this.ready(n.cells, new Uint8Array(n.cells.length));
  }

  /** Milloin peli meni taustalle (ms), tai 0. */
  private hiddenAt = 0;

  /** Tietokonetilassa pelaaja jatkaa siitä, missä komentaja on, eikä vauhti rajoita napsautuskävelyä. */
  syncDesktop(): void {
    const g = this.game;
    if (!g || !this.desktop || this.mode !== 'solo' || this.fid < 0) return;
    g.paceScale = DESKTOP_PACE;
    if (g.s.phase === 'play' && this.area) this.jump(this.area.toGeo(g.f(this.fid).commander));
  }

  /** Tietokonetilan siirto: pelaaja ja komentaja heti samaan paikkaan. */
  jump(c: GeoCoordinate): void {
    this.desktop?.teleport?.(c);
    this.pos = c;
    const g = this.game;
    if (!g || !this.area || this.mode !== 'solo' || this.fid < 0) return;
    const p = this.area.toLocal(c);
    g.moveCommander(this.fid, p);
    g.followPlayer(this.fid, p);
  }

  private begin(game: Game): void {
    this.game = game;
    this.endShown = false;
    this.owed = 0;
    this.picking = null;
    this.peak.clear();
    this.known.clear();
    this.myCastleAt = null;
    this.spotMarks.clearLayers();
    this.fid = this.duel?.fid ?? game.human?.id ?? -1;
    this.phase = game.s.phase;
    if (this.duel && !this.duel.guest) this.duel.attach(game, this.area!);
    else if (!this.duel && this.fid >= 0 && game.s.savedAt) game.catchUp(this.fid, (Date.now() - game.s.savedAt) / 1000);
    this.syncDesktop();
    this.bots = (this.remote ? [] : game.s.factions).filter((f) => f.bot).map((f) => new Bot(game, f.id));
    this.squads.remove();
    this.squads = this.newSquads();
    this.fx.clear();
    if (!this.remote) game.fx.length = 0;
    this.pieces.clear();
    this.pieces.terrain(game, this.area, this.showTerrain);
    this.w3d?.clearPieces();
    this.ar?.world.clearPieces();
    this.after3d();
    this.toasts.clear();
    if (this.mode === 'bots') this.buildTopBots(); else this.buildTopSolo();
    this.panels.close();
    if (game.s.phase === 'setup') { if (this.duel) this.lobby(game); else this.panels.setup(this.soloCfg); }
    this.drawNow();
    this.save();
    if (!this.remote) void this.findPlaces(game);
  }

  /** Pelin vaihe, jolle näkymä on rakennettu: kaveripelissä peli alkaa toisen pelaajan linnasta. */
  private phase: CampaignState['phase'] = 'setup';

  get walkTo(): ((p: Vec2) => void) | null {
    const d = this.desktop, a = this.area;
    return d && a ? (p) => d.walkTo(a.toGeo(p)) : null;
  }

  /** Fantasiarakennukset peliin, kun talot on luettu. Ilman verkkoa peli toimii ilman niitä. */
  private async findPlaces(g: Game): Promise<void> {
    const a = this.area;
    if (!a || g.s.places) return;
    try {
      const list = makePlaces(await fetchHouses(a.center, a.sizeMeters), g.grid);
      g.s.places ??= list;
    } catch (e) { console.warn('Rakennuksia ei saatu peliin', e); }
  }

  private clearGame(): void {
    this.game = null;
    this.bots = [];
    this.pieces.clear();
    this.squads.setSquads([], STEP);
    this.w3d?.clearPieces();
    this.ar?.world.clearPieces();
    this.fx.clear();
    this.top.classList.add('hidden');
    this.topUpdate = null;
    this.panels.close();
  }

  /** ☰ → Uusi peli: yksinpelissä uusi peli samalla alueella, bottiottelussa ottelun asetukset. */
  newGame(): void {
    if (!this.game && !this.flat) return this.toast('⏳');
    this.restart();
  }

  restart(): void {
    if (this.remote) return this.toast('🔁 Kaveri aloittaa uuden pelin omalta laitteeltaan', 4000);
    if (this.mode === 'bots') {
      this.clearGame();
      this.opts.fitArea?.();
      this.panels.botSetup(this.botCfg);
      return;
    }
    const g = this.game;
    const cells = g ? g.grid.cells : this.flat?.cells, relief = g ? g.grid.relief : this.flat?.relief;
    const ground = g ? g.grid.ground : this.flat?.ground ?? null;
    if (!cells || !this.area) return;
    this.begin(new Game(newGame(this.area.center, this.area.sizeMeters, cells, relief, this.soloCfg.scenario, this.soloSetups(this.soloCfg), 'solo', ground)));
  }

  toggleTerrain(): void {
    this.showTerrain = !this.showTerrain;
    this.pieces.terrain(this.game, this.area, this.showTerrain);
  }

  // ---------- Asetukset ----------

  private soloSetups(cfg: SoloSetup): FactionSetup[] {
    // Kaverin rotu vaihtuu hänen valintaansa, kun hän liittyy.
    const friend = this.duel ? [{ race: RACE_IDS.find((r) => r !== cfg.race)!, bot: false }] : [];
    return [{ race: cfg.race, bot: false }, ...friend, ...(cfg.play === 'waves' ? [] : cfg.rivals).map((r) => ({ race: r.race, bot: true, style: pickStyle(r) }))];
  }

  saveSetup(): void {
    saveCfg(this.duel ? DUEL_KEY : 'irl-strategia.asetukset', this.soloCfg);
    saveCfg('irl-strategia.botit.asetukset', this.botCfg);
  }

  /**
   * Linnan perustus: peli luodaan valituilla asetuksilla. Oma linna komentajan kohdalle (here), kartalta valittuun
   * paikkaan (at) tai arvottuun paikkaan. Botit asettuvat valitulla tavalla; 👆 = ensin valitaan jokaisen botin paikka.
   */
  found(cfg: SoloSetup, here: boolean, at?: Vec2, spots?: Vec2[]): void {
    const why = this.gpsProblem();
    if (why) return this.toast(why);
    const old = this.game, a = this.area;
    if (!old || !a || !this.pos) return;
    if (old instanceof RemoteGame) return this.joinGame(old, cfg, here, at);
    const state = newGame(a.center, a.sizeMeters, old.grid.cells, old.grid.relief, cfg.scenario, this.soloSetups(cfg), 'solo', old.grid.ground);
    state.fog = cfg.fog;
    state.horse = cfg.horse;
    state.relay = cfg.relay;
    state.goal = cfg.play === 'waves' ? 'conquest' : cfg.goal;
    state.goalLength = cfg.length;
    if (cfg.play === 'waves') state.waves = newWaves();
    if (this.duel) state.duel = { run: Math.random().toString(36).slice(2, 10), act: 0, bots: cfg.bots };
    const g = new Game(state);
    g.moveCommander(0, a.toLocal(this.pos));
    let spot = here ? this.findSpot(g, 0, 'castle') : at ?? this.randomSpot(g);
    if (!spot) return this.toast('🎲❌');
    // Tietokonetilassa komentaja siirtyy kauas valittuun paikkaan; GPS:llä paikka on käskyn kantamalla.
    if (!here && this.desktop?.teleport) {
      const c = g.grid.center(g.grid.nearestPassable(g.grid.index(spot)));
      spot = c;
      g.moveCommander(0, c);
    }
    const err = g.whyNotBuild(0, 'castle', spot);
    if (err) return this.toast(err);
    if (cfg.play !== 'waves' && cfg.bots === 'manual' && !spots && cfg.rivals.length) {
      this.picking = null;
      return this.pick({ kind: 'botspot', cfg, own: spot, spots: [] });
    }
    g.botStarts = { mode: cfg.bots, spots };
    g.build(0, 'castle', spot);
    if (!here && this.desktop?.teleport) this.desktop.teleport(a.toGeo(spot));
    this.spotMarks.clearLayers();
    this.myCastleAt = null;
    this.w3d?.setGhost(null, null, false);
    this.saveSetup();
    this.begin(g);
    if (this.duel) return;
    if (g.s.waves) return this.toast(`🏰🚧 Ensimmäinen aalto tulee ${clock(RULES.waves.first)} kuluttua`, 5000);
    this.toast(`🏰🚧 ${g.s.factions.filter((f) => f.bot).map((f) => f.icon).join(' ')}`, 4000);
  }

  /** Aloitusasetuksissa: 👆-tilassa napautus valitsee oman linnan paikan, muuten tietokonetilassa komentaja kävelee. */
  private myCastleAt: Vec2 | null = null;
  ownSpot(): Vec2 | null { return this.myCastleAt; }
  private setupTap(g: Game, p: Vec2, latlng: L.LatLng): void {
    if (this.soloCfg.own !== 'map') {
      if (this.desktop) this.desktop.walkTo({ lat: latlng.lat, lon: latlng.lng });
      return;
    }
    if (!g.grid.inside(p) || !g.grid.passable(g.grid.index(p))) return this.toast(g.grid.inside(p) ? `⛔ ${g.grid.info(p).name}` : '🗺️❌');
    if (!this.desktop) {
      const me = g.f(this.fid).commander, away = Math.hypot(p.x - me.x, p.y - me.y), r = g.buildRange(this.fid);
      if (away > r) return this.toast(`📏 ${Math.round(away)}/${r} m`);
    }
    this.myCastleAt = p;
    this.showOwnSpot();
    this.toast('🏰👆✅', 1500);
  }

  /** Valittu oma linnan paikka kartalla (2D merkki, 3D läpikuultava linna). */
  private showOwnSpot(): void {
    this.spotMarks.clearLayers();
    const p = this.myCastleAt;
    this.w3d?.setGhost(p ? 'castle' : null, p, true);
    if (!p) return;
    this.spotMarks.addTo(this.map);
    L.marker(this.ll(p), { interactive: false, icon: L.divIcon({ className: 'cv-flag cv-own-spot', html: `<span>${iconHtml('castle', '🏰')}</span>`, iconSize: [36, 36] }) }).addTo(this.spotMarks);
  }

  /** Bottien itse valitut paikat näkyvät kartalla valinnan ajan. */
  private spotMarks = L.layerGroup();

  /** Botin paikan napautus: kun kaikki on valittu, linnat perustetaan. */
  private botSpot(pk: Extract<Pick, { kind: 'botspot' }>, g: Game, p: Vec2): void {
    const all = [pk.own, ...pk.spots];
    if (!g.grid.passable(g.grid.index(p))) return this.toast(`⛔ ${g.grid.info(p).name}`);
    if (all.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 50)) return this.toast('↔️❌ 50 m');
    pk.spots.push(p);
    const n = pk.spots.length, f = g.s.factions[n];
    this.spotMarks.addTo(this.map);
    if (n === 1) L.marker(this.ll(pk.own), { interactive: false, icon: L.divIcon({ className: 'cv-flag', html: `<span>${iconHtml('castle', '🏰')}</span>`, iconSize: [30, 30] }) }).addTo(this.spotMarks);
    L.marker(this.ll(p), { interactive: false, icon: L.divIcon({ className: 'cv-flag', html: `<span>${iconHtml(null, f?.icon ?? '🤖')}</span>`, iconSize: [30, 30] }) }).addTo(this.spotMarks);
    if (n < pk.cfg.rivals.length) return this.panels.pickBar(pk);
    this.picking = null;
    this.panels.close();
    const at = pk.cfg.own === 'here' ? undefined : pk.own;
    this.found(pk.cfg, pk.cfg.own === 'here', at ?? pk.own, pk.spots);
  }

  /** Arvottu kuljettava paikka alueelta (vähintään 30 m reunasta). */
  private randomSpot(g: Game, fid = 0): Vec2 | null {
    const gr = g.grid;
    for (let k = 0; k < 600; k++) {
      const i = Math.floor(Math.random() * gr.cells.length);
      if (!gr.passable(i)) continue;
      const p = gr.center(i);
      if (Math.abs(p.x) >= gr.size / 2 - 80 || Math.abs(p.y) >= gr.size / 2 - 80) continue;
      if (!g.s.buildings.some((b) => b.type === 'castle' && b.side !== fid && (Math.hypot(b.x - p.x, b.y - p.y) < gr.size * 0.3 || !g.reachable(b, p)))) return p;
    }
    return null;
  }

  startBots(cfg: BotSetup): void {
    const a = this.area, t = this.flat;
    if (!a || !t) return;
    this.saveSetup();
    const setups: FactionSetup[] = cfg.bots.map((b) => ({ race: b.race, bot: true, style: pickStyle(b) }));
    const state = newGame(a.center, a.sizeMeters, t.cells, t.relief, cfg.scenario, setups, 'bots', t.ground);
    state.goal = cfg.goal;
    state.goalLength = cfg.length;
    const g = new Game(state);
    g.autoStart();
    this.begin(g);
    this.follow = null;
    this.opts.fitArea?.();
    this.refreshBar();
  }

  botAgain(): void {
    this.startBots(this.botCfg);
  }

  peakVillages(fid: number): number {
    return this.peak.get(fid) ?? 0;
  }

  // ---------- Pelin kulku ----------

  /** GPS-sijainti pääsilmukasta (10 kertaa sekunnissa). Bottiottelussa sijainti ei vaikuta peliin. */
  update(pos: GeoCoordinate | null, accuracy: number, speed: number | null = null, time = 0): void {
    if (pos) {
      this.speedGps = speed;
      this.fixTime = time;
      this.pos = pos;
      this.hasFix = true;
      this.accuracy = accuracy;
    }
    this.frame();
  }

  private loop(): void {
    if (typeof requestAnimationFrame !== 'function') return;
    const tick = () => {
      requestAnimationFrame(tick);
      this.frame();
      if (!this.ar?.render()) this.w3d?.render();
    };
    requestAnimationFrame(tick);
  }

  /** Yksi kuva: moottorin askeleet, joukot ja efektit kartalle, luvut noin 4 kertaa sekunnissa. */
  private frame(): void {
    const now = performance.now();
    const real = Math.min(1, Math.max(0, (now - this.last) / 1000));   // taustalla ollut aika jätetään väliin
    if (this.last && now - this.last < 8) return;
    this.last = now;
    if (typeof document !== 'undefined' && document.hidden) return;   // peli etenee vain, kun näyttö on auki
    const g = this.game;
    if (!g || !this.area) return;
    const solo = this.mode === 'solo';
    if (solo && this.pos && this.fid >= 0) {
      const p = this.area.toLocal(this.pos);
      if (g.s.phase === 'setup') g.moveCommander(this.fid, p);
      else g.followPlayer(this.fid, p);
    }
    if (this.w3d) this.w3d.setPlayer(solo && this.pos && g.s.phase === 'setup' ? this.area.toLocal(this.pos) : null);
    const duel = this.duel, host = duel && !duel.guest ? duel : null;
    if (duel?.guest) duel.update(this.pos && this.area.toLocal(this.pos), !!this.desktop);
    this.owed += host && !host.running() ? 0 : real * (solo ? 1 : SPEEDS[this.speedIndex()]);
    let steps = 0;
    const t0 = performance.now();
    if (duel?.guest) { this.owed = 0; if (duel.take()) steps = 2; }   // isännän tila kattaa kaksi askelta
    while (this.owed >= STEP && steps < MAX_STEPS && g.s.phase === 'play') {
      this.owed -= STEP;
      for (const b of this.bots) b.tick(STEP);
      g.tick(STEP);
      steps++;
      if (performance.now() - t0 > STEP_BUDGET_MS) break;
    }
    if (this.owed > STEP * MAX_STEPS) this.owed = 0;   // hidas laite: ei kerätä jonoa
    if (g.s.phase !== 'play') this.owed = 0;
    if (host) { host.collect(g.events); host.frame(steps ? g.fx : []); }
    if (host && this.phase === 'setup' && g.s.phase === 'play') { this.begin(g); this.events(g); this.toast('👥⚔️ Kaveri liittyi: peli alkaa!', 5000); return; }
    if (steps) {
      const fog = this.fogOf(g);
      const sprites = this.spritesOf(g, fog);
      let ev = g.fx.splice(0);
      if (fog) ev = ev.filter((e) => e.side === fog.fid || e.kind === 'elim' || e.kind === 'gate' || e.kind === 'roar' || Game.seen(fog.eyes, e) && !this.betrays(g, fog.fid, e));
      this.ar?.world.setSquads(sprites, STEP * steps);
      if (this.ar?.on) {
        this.w3d?.setSquads(sprites, STEP * steps);
        this.ar.world.pushFx(ev);
        this.sfx.play(ev, this.area.toLocal(this.pos!), 300);
      } else if (this.w3d) {
        this.w3d.setSquads(sprites, STEP * steps);
        this.w3d.pushFx(ev);
        const ear = this.w3d.listener();
        this.sfx.play(ev, ear.p, ear.r);
      } else {
        this.squads.setSquads(sprites, STEP * steps);
        this.fx.push(ev);
        const c = this.map.getCenter(), z = this.map.getZoom();
        this.sfx.play(ev, this.area.toLocal({ lat: c.lat, lon: c.lng }), Math.max(120, Math.min(900, 250 * 2 ** (17 - z))));
      }
    }
    this.events(g);
    this.waveAlerts(g);
    if (this.watch) this.watchCam(g, real);
    this.sinceUi += real;
    if (this.sinceUi >= 0.25) {
      this.sinceUi = 0;
      this.drawNow();
    }
    if (!solo && this.follow !== null) {
      this.sinceFollow += real;
      if (this.sinceFollow >= 0.6) { this.sinceFollow = 0; this.followCam(g); }
    }
    this.sinceSave += real;
    if (this.sinceSave >= 5) this.save();
    if (g.over && !this.endShown) {
      this.endShown = true;
      this.picking = null;
      this.save();
      this.drawNow();
      this.panels.end(!solo);
    }
  }

  /** Paljastaisiko efekti metsässä piilossa olevan vihollisen komentajan paikan (käskyn torvi, tason nousu)? */
  private betrays(g: Game, fid: number, e: { kind: string; side: number }): boolean {
    return (e.kind === 'horn' || e.kind === 'level') && e.side >= 0 && !g.notices(fid, g.f(e.side).commander);
  }

  /** Piirrettävät joukot: sumussa vain näkyvät viholliset (kaikki kutsut tätä kautta, ettei mikään paljasta niitä). */
  private spritesOf(g: Game, fog = this.fogOf(g)) {
    return g.sprites(this.selection(g), fog ?? undefined);
  }

  /** 📖 Kirjasto: rakennuspolut, yksiköt ja taiat (oma rotu ja tilanne, jos peli on käynnissä). */
  library(): void {
    const g = this.game, f = g && this.fid >= 0 ? g.f(this.fid) : null;
    openLibrary({ game: this.mode === 'solo' ? g : null, fid: this.mode === 'solo' ? this.fid : -1, race: f?.race ?? this.soloCfg.race });
  }

  /** Näkyvyys 🌫️: oman valtakunnan näköpisteet, jos sumu on päällä (yksinpelissä, kunnes peli loppuu). */
  private fogOf(g: Game): { fid: number; eyes: Eye[] } | null {
    if (!g.s.fog || this.mode !== 'solo' || this.fid < 0 || g.s.phase !== 'play') return null;
    return { fid: this.fid, eyes: g.eyes(this.fid) };
  }

  /** Sumussa: vihollisen rakennukset, jotka on joskus nähty (pysyvät kartalla muistissa). */
  private readonly known = new Set<number>();
  private fogLayer!: FogLayer;

  /** Komentajan kävelykohde paikallisina metreinä: pelaaja, jos komentaja jäi jälkeen, tai tietokonetilan napautus. */
  private commanderGoal(): Vec2 | null {
    const lag = this.mode === 'solo' && this.fid >= 0 ? this.game?.lagging(this.fid) : null;
    if (lag) return lag.to;
    const t = this.mode === 'solo' ? this.desktop?.target?.() : null;
    return t && this.area ? this.area.toLocal(t) : null;
  }

  /** Komentajan näköraja sumussa. Valtakuntapaneelissa näkyy myös, mitä seuraava tähystyksen taso paljastaisi. */
  private sightRings(g: Game): SightRing[] {
    const f = g.f(this.fid), c = f.commander, lvl = f.scoutLevel ?? 0;
    if (!f.alive || c.down) return [];
    const at = (kind: SightRing['kind'], scout = lvl): SightRing => ({ sight: g.sightFrom(this.fid, c, scout), kind });
    const out = [at('now')];
    if (this.panels.id === 'kingdom' && lvl + 1 < RULES.scout.length) out.push(at('next', lvl + 1));
    return out;
  }

  private speedIndex(): number {
    return Math.max(0, SPEEDS.indexOf(this.speed));
  }

  private selection(g: Game): Set<number> | undefined {
    if (this.mode !== 'solo' || this.panels.id !== 'army' || this.selected === 'all') return undefined;
    const sel = this.selected;
    return new Set(g.s.units.filter((u) => u.side === this.fid && UNITS[u.type].group === sel).map((u) => u.id));
  }

  /** Moottorin viestit ilmoituksiksi: yksinpelissä omat ja yhteiset, bottiottelussa yhteiset ja tärkeimmät. */
  private events(g: Game): void {
    if (!g.events.length) return;
    for (const e of g.events.splice(0)) {
      if (this.mode === 'solo') {
        if (e.fid === -1 || e.fid === this.fid) this.toast(e.text, 3200);
      } else if (e.fid === -1) this.toast(e.text, 4000);
      else if (/^(🏰⬆️|⭐|💎|🏘️✅)/u.test(e.text)) this.toast(`${g.f(e.fid).icon} ${e.text}`, 2600);
    }
  }

  private drawNow(): void {
    const g = this.game;
    if (!g) return;
    if (this.mode === 'bots') {
      for (const f of g.s.factions) {
        const n = g.s.buildings.reduce((k, b) => k + (b.side === f.id && b.type === 'village' ? 1 : 0), 0);
        if (n > (this.peak.get(f.id) ?? 0)) this.peak.set(f.id, n);
      }
    } else if (this.fid >= 0) {
      const n = g.s.buildings.reduce((k, b) => k + (b.side === this.fid && b.type === 'village' ? 1 : 0), 0);
      if (n > (this.peak.get(this.fid) ?? 0)) this.peak.set(this.fid, n);
    }
    const p = this.picking;
    const fog = this.fogOf(g);
    if (fog) for (const b of g.s.buildings) if (b.side !== fog.fid && !this.known.has(b.id) && Game.seen(fog.eyes, b)) this.known.add(b.id);
    const goal = this.commanderGoal(), sight = fog ? this.sightRings(g) : [];
    this.fogLayer.set(fog && !this.w3d ? fog.eyes : null, this.area?.outlineLocal() ?? [], sight);
    const opts = {
      shown: fog ? (b: Building) => b.side === fog.fid || this.known.has(b.id) : undefined,
      fid: this.mode === 'solo' ? this.fid : this.follow,
      placing: !!p && p.kind === 'build',
      spellRange: p && p.kind === 'spell' && this.fid >= 0 ? g.spellRange(this.fid, p.id) : 0,
      showRange: this.mode === 'solo' && (g.s.phase !== 'setup' || !!p),
      goal,
      sight,
      voice: this.mode === 'solo' && g.s.relay && g.s.phase === 'play' && (this.panels.id === 'army' || p?.kind === 'move') ? voiceAreas(g, this.fid) : [],
      route: this.mode === 'solo' && this.fid >= 0 ? g.lagging(this.fid)?.route : undefined,
    };
    // Komentajan näkymään ei piirretä kartan apuviivoja (kantama, reitti, kuuluvuus).
    this.ar?.world.sync(g, { shown: opts.shown, fid: opts.fid, placing: false, spellRange: 0, showRange: false });
    this.w3d?.setFog(fog?.eyes ?? null, this.area?.outlineLocal() ?? []);
    if (this.w3d) this.w3d.sync(g, opts);
    else this.pieces.draw(g, opts);
    this.topUpdate?.();
    this.panels.refresh();
    this.refreshBar();
  }

  private followCam(g: Game): void {
    const f = g.s.factions[this.follow!];
    if (!f) return;
    const p = f.alive && !f.commander.down ? f.commander : g.castleOf(f.id);
    if (p && this.w3d) this.w3d.focus(p);
    else if (p) this.map.panTo(this.ll(p), { animate: true, duration: 0.5 });
  }

  // ---------- Loputtomat aallot ----------

  private readonly boss = new BossBanner();
  /** Kamera katsoo kohdetta (pomo tai portaali) hetken ja palaa sitten komentajaan. */
  private watch: { at: () => Vec2 | null; left: number; since: number; cur: Vec2 | null } | null = null;

  /** Aaltojen ilmoitukset: pomo saapuu isona, muut tavallisina ilmoituksina. */
  private waveAlerts(g: Game): void {
    if (!g.alerts.length) return;
    const from = g.f(Math.max(0, this.fid)).commander;
    for (const a of g.alerts.splice(0)) {
      const text = alertText(g, a, from);
      if (text) this.toast(text, 4200);
      else if (a.kind === 'boss') this.boss.show(a, from, this.ar?.on ? null : () => this.lookAt(() => g.s.units.find((u) => u.id === a.id && u.hp > 0) ?? bossesOf(g)[0] ?? null));
    }
  }

  private lookAt(at: () => Vec2 | null): void {
    if (this.ar?.on) return;
    this.watch = { at, left: 9, since: 1, cur: null };
    // Kartta ei saa seurata pelaajaa katselun aikana (sama kuin käsin raahatessa).
    if (!this.w3d) this.map.fire('dragstart');
  }

  private watchCam(g: Game, dt: number): void {
    const w = this.watch!, p = g.over ? null : w.at();
    w.left -= dt;
    if (!p || w.left <= 0) {
      this.watch = null;
      if (!this.recenter()) this.opts.recenter?.();
      return;
    }
    if (this.w3d) {   // liukuu kohteeseen ja seuraa sitä
      const c = (w.cur ??= this.w3d.listener().p), k = Math.min(1, dt * 3.5);
      w.cur = { x: c.x + (p.x - c.x) * k, y: c.y + (p.y - c.y) * k };
      this.w3d.focus(w.cur);
    } else if ((w.since += dt) >= 0.6) {
      w.since = 0;
      this.map.panTo(this.ll(p), { animate: true, duration: 0.6 });
    }
  }

  private save(): void {
    this.sinceSave = 0;
    if (!this.game || this.mode !== 'solo' || this.remote) return;
    this.game.s.savedAt = Date.now();
    try {
      localStorage.setItem(this.saveKey, JSON.stringify(this.game.s));
    } catch {
      /* yksityinen selaustila tms. */
    }
  }

  private async keepAwake(): Promise<void> {
    try {
      await navigator.wakeLock?.request('screen');
    } catch {
      /* virransäästö voi estää */
    }
  }

  // ---------- Host: toiminnot paneeleille ----------

  toast(text: string, ms = 2800): void {
    if (text.includes('❌')) this.sfx.ui('deny');
    this.toasts.push(text, ms);
  }

  /** Tarkkaa sijaintia ei tule (tietokone): tarjoa tietokonetila, jossa liikutaan hiirellä ja näppäimillä. */
  offerDesktop(why: string, go: () => void, pick: () => void): void {
    if (this.game && this.game.s.phase === 'play') return;
    this.panels.desktop(why, go, pick);
  }

  /** Tietokonetila (main.ts asettaa): hiirikävely ja aloituspaikan valinta kartalta. */
  desktop: { walkTo(c: GeoCoordinate): void; chooseStart(): void; target?(): GeoCoordinate | null; teleport?(c: GeoCoordinate): void; ride?(on: boolean): void } | null = null;
  /** Oikea sijainti nyt (main.ts asettaa), myös simulaatiossa. Kutsuu on vasta, kun sijainti löytyy; ongelmat näytetään pelaajalle. */
  locate: ((on: (c: GeoCoordinate) => void) => void) | null = null;
  private startCb: ((c: GeoCoordinate) => void) | null = null;
  /** Seuraava karttanapsautus valitsee aloituspaikan. */
  chooseStartOnMap(cb: (c: GeoCoordinate) => void): void {
    // Paikka valitaan tavalliselta kartalta: 3D pois ja kartta kauemmas, jotta toisen alueen löytää.
    if (this.w3d) void this.toggle3D(false).then(() => { try { localStorage.setItem(PREF_3D, '1'); } catch { /* ei tallennusta */ } });
    if (this.map.getZoom() > 13) this.map.setZoom(13);
    this.startCb = cb;
    const input = h('input', { class: 'cv-search', type: 'search', placeholder: '🔍 Livonsaari, Naantali…', enterKeyHint: 'search' }) as HTMLInputElement;
    const go = () => void this.searchPlace(input.value);
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') go(); });
    const btn = h('button', { class: 'btn cv-search-go' }, '🔍');
    btn.addEventListener('click', (e) => { e.stopPropagation(); go(); });
    this.panels.message('👆🗺️', h('div', { class: 'cv-search-row' }, input, btn));
  }

  /**
   * Uusi alue: napautus kartalle asettaa alueen (koko ja muoto valitaan paneelista), raahaus siirtää sitä.
   * Oma muoto ✏️: napautukset lisäävät kulmia, kulmia ja koko muotoa voi raahata. ▶️ antaa alueen done-kutsulle.
   * initial = alueen keskipiste valmiiksi (esim. GPS-sijainti).
   */
  newAreaFlow(done: (area: GameArea) => void, initial?: GeoCoordinate): void {
    // Alue valitaan tavalliselta kartalta: 3D ensin pois (asetus muistetaan).
    if (this.w3d) {
      void this.toggle3D(false).then(() => {
        try { localStorage.setItem(PREF_3D, '1'); } catch { /* ei tallennusta */ }
        this.newAreaFlow(done, initial);
      });
      return;
    }
    // Kartta ei seuraa pelaajaa valinnan aikana (sama kuin käsin raahatessa); ◎ palauttaa seurannan.
    this.map.fire('dragstart');
    const cfg = loadAreaCfg();
    if (cfg.shape === 'custom') cfg.shape = 'square';
    // Esikatselu näkyy heti (nykyisen alueen tai kartan keskellä); napautus tai haku siirtää sen, raahaus säätää.
    const mc = this.map.getCenter();
    let center: GeoCoordinate | null = initial ?? this.area?.center ?? { lat: mc.lat, lon: mc.lng };
    let query = '';
    let poly: GeoCoordinate[] = [];
    /** Lisättyjen kulmien paikat (↩️ poistaa viimeksi lisätyn). */
    const added: number[] = [];
    const map = this.map, layer = L.layerGroup().addTo(map);
    const area = (): GameArea | null => cfg.shape === 'custom' ? customArea(poly[0], poly) : center ? new GameArea(center, cfg.size, cfg.shape) : null;
    const ll = (c: GeoCoordinate) => [c.lat, c.lon] as L.LatLngTuple;
    const geo = (l: L.LatLng): GeoCoordinate => ({ lat: l.lat, lon: l.lng });
    const shift = (c: GeoCoordinate, d: { lat: number; lon: number }) => ({ lat: c.lat + d.lat, lon: c.lon + d.lon });
    let shape: L.Polygon | null = null;
    const redraw = (fit = false) => {
      layer.clearLayers();
      shape = null;
      const a = area(), ring = cfg.shape === 'custom' ? poly.map(ll) : a ? a.outline().map(ll) : [];
      if (ring.length >= 2) {
        shape = L.polygon(ring, { color: '#ffd91a', weight: 3, dashArray: '8 6', fillColor: '#ffd91a', fillOpacity: 0.16, className: 'cv-area-drag' }).addTo(layer);
        // Koko alueen raahaus hiirellä tai sormella.
        shape.on('mousedown', (e: L.LeafletMouseEvent) => {
          L.DomEvent.stop(e);
          map.dragging.disable();
          let last = e.latlng;
          const move = (m: L.LeafletMouseEvent) => {
            const d = { lat: m.latlng.lat - last.lat, lon: m.latlng.lng - last.lng };
            last = m.latlng;
            if (center) center = shift(center, d);
            poly = poly.map((c) => shift(c, d));
            shape?.setLatLngs((cfg.shape === 'custom' ? poly : area()?.outline() ?? []).map(ll));
          };
          const up = () => { map.off('mousemove', move); map.off('mouseup', up); map.dragging.enable(); redraw(); };
          map.on('mousemove', move);
          map.on('mouseup', up);
        });
      }
      if (cfg.shape === 'custom') {
        poly.forEach((c, k) => {
          const m = L.marker(ll(c), { draggable: true, icon: L.divIcon({ className: 'cv-vertex', html: '<i></i>', iconSize: [22, 22] }) }).addTo(layer);
          m.on('drag', () => { poly[k] = geo(m.getLatLng()); shape?.setLatLngs(poly.map(ll)); });
          m.on('dragend', () => redraw());
        });
      } else if (center) {
        const m = L.marker(ll(center), { draggable: true, icon: L.divIcon({ className: 'cv-flag cv-move', html: '<span>✥</span>', iconSize: [34, 34] }) }).addTo(layer);
        m.on('drag', () => { center = geo(m.getLatLng()); shape?.setLatLngs(area()!.outline().map(ll)); });
        m.on('dragend', () => redraw());
      }
      if (fit && ring.length >= 3) map.fitBounds(L.latLngBounds(ring), { paddingTopLeft: [24, 56], paddingBottomRight: [24, 210] });
      panel();
    };
    /** Haettu tai oma paikka: alue siirtyy sinne ja kartta näyttää sen kokonaan. */
    const moveTo = (c: GeoCoordinate) => {
      if (cfg.shape === 'custom') { poly = []; added.length = 0; cfg.shape = 'square'; }
      center = c;
      redraw(true);
    };
    const locate = this.locate;
    // Sijainti voi tulla vasta, kun valinta on jo suljettu tai avattu uudelleen.
    const here = locate ? () => locate((c) => { if (this.panels.id === 'area' && map.hasLayer(layer)) moveTo(c); }) : undefined;
    const search = () => {
      const input = h('input', { class: 'cv-search', type: 'search', placeholder: '🔍 Livonsaari, Naantali…', enterKeyHint: 'search', value: query }) as HTMLInputElement;
      const go = () => {
        query = input.value;
        void this.searchPlace(query).then((c) => {
          if (!c) return;
          this.panels.searchDone();
          moveTo(c);
        });
      };
      input.addEventListener('input', () => { query = input.value; });
      input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') go(); });
      const btn = h('button', { class: 'btn cv-search-go' }, '🔍');
      btn.addEventListener('click', (e) => { e.stopPropagation(); go(); });
      return h('div', { class: 'cv-search-row' }, input, btn);
    };
    const panel = () => this.panels.area(search(), cfg, cfg.shape === 'custom' ? poly.length : center ? 1 : 0, () => {
      try { localStorage.setItem(AREA_KEY, JSON.stringify({ ...cfg, shape: cfg.shape === 'custom' ? 'square' : cfg.shape })); } catch { /* ei tallennusta */ }
      if (cfg.shape === 'custom' && !poly.length && center) {
        // Oma muoto alkaa nykyisen alueen kulmista, joita voi raahata ja joihin voi lisätä.
        const a = new GameArea(center, cfg.size, 'square');
        poly = a.outline();
      }
      redraw();
    }, () => { const k = added.pop(); poly.splice(k ?? poly.length - 1, 1); redraw(); }, () => {
      const a = area();
      if (!a) return this.toast(cfg.shape === 'custom' ? '✏️ 3+ 📍' : '👆🗺️', 2500);
      layer.remove();
      this.areaTap = null;
      this.panels.close();
      done(a);
    }, here);
    this.areaTap = (c) => {
      if (cfg.shape === 'custom') {
        // Uusi kulma lähimmälle sivulle (pienin lisäys kehään), jotta muoto ei mene ristiin.
        let at = poly.length;
        if (poly.length >= 3) {
          const d = (a: GeoCoordinate, b: GeoCoordinate) => Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180));
          let best = Infinity;
          poly.forEach((p, k) => { const q = poly[(k + 1) % poly.length], add = d(p, c) + d(c, q) - d(p, q); if (add < best) { best = add; at = k + 1; } });
        }
        poly.splice(at, 0, c);
        if (poly.length >= 3 && !customArea(poly[0], poly)) { poly.splice(at, 1); return this.toast('📐 ≤ 2 km', 2500); }
        added.push(at);
      } else center = c;
      redraw();
    };
    redraw(true);
    const stop = () => { if (this.panels.id !== 'area') { layer.remove(); this.areaTap = null; clearInterval(t); } };
    const t = setInterval(stop, 500);
  }

  /** Alueen asetuksen napautukset kartalle. */
  private areaTap: ((c: GeoCoordinate) => void) | null = null;


  /** Paikannimen haku (OpenStreetMap Nominatim): kartta siirtyy paikkaan, josta voi napauttaa tarkan kohdan. */
  private async searchPlace(q: string): Promise<GeoCoordinate | null> {
    q = q.trim();
    if (!q) return null;
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=fi&countrycodes=fi&q=${encodeURIComponent(q)}`;
      let r = (await (await fetch(url)).json()) as { lat: string; lon: string }[];
      if (!r.length) r = (await (await fetch(url.replace('&countrycodes=fi', ''))).json()) as { lat: string; lon: string }[];
      if (!r.length) { this.toast('🔍❓'); return null; }
      this.map.setView([Number(r[0].lat), Number(r[0].lon)], 15);
      this.toast('👆🗺️', 3000);
      return { lat: Number(r[0].lat), lon: Number(r[0].lon) };
    } catch (e) {
      console.warn('Paikkahaku epäonnistui', e);
      this.toast('🔍❌');
      return null;
    }
  }

  gpsProblem(): string | null {
    if (!this.hasFix) return '📡❓';
    return this.accuracy > 50 ? `📡 ±${Math.round(this.accuracy)} m` : null;
  }

  pick(p: Pick): void {
    if (p.kind === 'castle' || p.kind === 'build') {
      const why = this.gpsProblem();
      if (why) return this.toast(why);
    }
    this.picking = p;
    this.panels.pickBar(p);
    this.drawNow();
  }

  /** Joukkokerros: hahmot eivät piirry talojen tai veden päälle. */
  private newSquads(): SquadLayer {
    const layer = new SquadLayer((p) => this.latLng(p)).addTo(this.map);
    layer.blocked = (x, y) => { const g = this.game?.grid; if (!g) return false; const q = { x, y }; return g.inside(q) && !g.passable(g.index(q)); };
    return layer;
  }

  private ghost: L.Marker | null = null;
  private ghostAt(latlng: L.LatLng | null, at?: { x: number; y: number }): void {
    const g = this.game, pk = this.picking;
    if (!latlng || !g || !this.area || !pk || pk.kind !== 'build') {
      this.ghost?.remove(); this.ghost = null;
      this.ghostEl?.remove(); this.ghostEl = null;
      // Aloitusasetuksissa valittu oma linnan paikka pysyy näkyvissä 3D:ssä.
      const own = this.myCastleAt && this.panels.id === 'setup' ? this.myCastleAt : null;
      this.w3d?.setGhost(own ? 'castle' : null, own, true);
      return;
    }
    const p = this.area.toLocal({ lat: latlng.lat, lon: latlng.lng });
    const why = this.gpsProblem() ?? g.whyNotBuild(this.fid, pk.type, p);
    const html = `<div class="cv-ghost ${why ? 'bad' : 'ok'}"><b>${iconHtml(BUILDING_ICON[pk.type], BUILDINGS[pk.type].icon)}</b><i>${why ? escapeHtml(why) : '✅'}</i></div>`;
    if (this.w3d && at) {
      // 3D: läpikuultava rakennus maastossa ja syy kursorin vieressä.
      this.w3d.setGhost(pk.type, p, !why);
      if (!this.ghostEl) this.ghostEl = document.body.appendChild(h('div', { class: 'cv-ghost-wrap cv-ghost-3d' }));
      this.ghostEl.innerHTML = html;
      this.ghostEl.style.left = `${at.x}px`;
      this.ghostEl.style.top = `${at.y - 46}px`;
      return;
    }
    const icon = L.divIcon({ className: 'cv-ghost-wrap', html, iconSize: [0, 0] });
    if (!this.ghost) this.ghost = L.marker(latlng, { icon, interactive: false, keyboard: false }).addTo(this.map);
    else { this.ghost.setLatLng(latlng); this.ghost.setIcon(icon); }
  }

  private endPick(): void {
    const was = this.picking;
    this.picking = null;
    this.ghostAt(null);
    this.spotMarks.clearLayers();
    if (this.duel && this.game?.s.phase === 'setup') this.lobby(this.game);
    else if ((was?.kind === 'castle' || was?.kind === 'botspot') && this.game?.s.phase === 'setup') this.panels.setup(this.soloCfg);
    else this.panels.close();
    this.drawNow();
  }

  /** Rakennus komentajan kohdalle tai lähimpään vapaaseen paikkaan sen vieressä (kylä aina paikan päällä). */
  placeHere(type: BuildingType): void {
    const g = this.game;
    if (!g) return;
    const why = this.gpsProblem();
    if (why) return this.toast(why);
    const err = g.build(this.fid, type, this.findSpot(g, this.fid, type));
    if (err) return this.toast(err, 3000);
    this.picking = null;
    this.panels.close();
    this.toast(`${BUILDINGS[type].icon}🚧`, 2000);
    this.drawNow();
  }

  private findSpot(g: Game, fid: number, type: BuildingType): Vec2 {
    const c = g.f(fid).commander;
    const rings = type === 'village' ? [0, 6, 12, 18] : [0, 12, 25, 38, 50];
    for (const d of rings) {
      for (let k = 0; k < (d ? 12 : 1); k++) {
        const p = { x: c.x + Math.cos((k * Math.PI) / 6) * d, y: c.y + Math.sin((k * Math.PI) / 6) * d };
        if (!g.whyNotBuild(fid, type, p)) return p;
      }
    }
    return { x: c.x, y: c.y };
  }

  cast(id: SpellId, at?: Vec2): void {
    const g = this.game;
    if (!g) return;
    const why = g.cast(this.fid, id, at);
    if (why) return this.toast(why, 2400);
    if (this.picking) this.endPick();
    this.panels.refresh();
  }

  order(order: Order, who: Group | 'all'): void {
    const g = this.game;
    if (!g) return;
    const sent = g.command(this.fid, order, who);
    const icon = who === 'all' ? '👥' : GROUPS[who].icon;
    const what = order.type === 'guard' ? '🚩' : order.type === 'home' ? '🏰' : order.type === 'move' ? '📍' : `⚔️${order.type === 'attack' && order.fid !== undefined ? g.f(order.fid).icon : ''}`;
    this.toast(`${icon} ${what}${sent ? ` · 📯 ${sent.near}✅ ${sent.far}🐎 ~${Math.max(5, Math.round(sent.eta / 5) * 5)} s` : ''}`, sent ? 3200 : 1800);
    if (this.picking) this.endPick();
    else this.panels.refresh();
    this.drawNow();
  }

  panelChanged(): void {
    this.refreshBar();
    const g = this.game;
    if (g) (this.w3d ?? this.squads).setSquads(this.spritesOf(g), STEP);
  }

  // ---------- Kartan napautus ----------

  private onMapClick(latlng: L.LatLng): void {
    if (this.areaTap) {
      if (this.panels.id === 'area') return this.areaTap({ lat: latlng.lat, lon: latlng.lng });
      this.areaTap = null;
    }
    if (this.startCb && this.panels.id !== 'msg') this.startCb = null;   // valinta peruttiin sulkemalla paneeli
    if (this.startCb) {
      const cb = this.startCb;
      this.startCb = null;
      this.panels.close();
      return cb({ lat: latlng.lat, lon: latlng.lng });
    }
    const g = this.game;
    if (!g || !this.area) return;
    this.tips.hide();
    const p = this.area.toLocal({ lat: latlng.lat, lon: latlng.lng });
    const id = this.panels.id;
    if (this.picking) return this.doPick(g, p, latlng);
    if (id === 'setup' && this.mode === 'solo') return this.setupTap(g, p, latlng);
    if (id === 'setup' || id === 'bots' || id === 'end' || id === 'msg') return;
    if (this.mode === 'bots') {
      const sq = this.hitSquad(latlng);
      const side = sq === null ? null : sq >= 1_000_000 ? sq - 1_000_000 : g.s.units.find((u) => u.id === sq)?.side ?? null;
      const b = this.hitBuilding(g, latlng);
      const fid = side ?? b?.side ?? null;
      if (fid !== null && fid >= 0) this.setFollow(fid);
      return;
    }
    if (!g.grid.inside(p)) return this.panels.close();
    const b = this.hitBuilding(g, latlng);
    if (b) return b.side === this.fid ? this.panels.ownBuilding(b) : this.panels.foreign(b, null);
    const site = this.hitSite(g, latlng);
    if (site) return this.panels.foreign(null, site);
    const place = this.hitPlace(g, latlng, p);
    if (place) return this.panels.place(place);
    const sq = this.hitSquad(latlng);
    if (sq !== null) {
      const u = g.s.units.find((x) => x.id === sq);
      if (u && u.side === this.fid) return this.panels.army(UNITS[u.type].group);
    }
    if (id !== 'none') return this.panels.close();
    if (this.desktop && this.mode === 'solo') return this.desktop.walkTo({ lat: latlng.lat, lon: latlng.lng });
    this.terrainTip(g, p);
  }

  private doPick(g: Game, p: Vec2, latlng: L.LatLng): void {
    const pk = this.picking!;
    if (!g.grid.inside(p)) return this.toast('🗺️❌');
    switch (pk.kind) {
      case 'build': {
        const err = this.gpsProblem() ?? g.build(this.fid, pk.type, p);
        if (err) return this.toast(err, 3000);
        this.endPick();
        this.toast(`${BUILDINGS[pk.type].icon}🚧`, 2000);
        return;
      }
      case 'spell': {
        // Napautus rakennuksen tai joukon kohdalle osuu sen keskelle.
        const b = this.hitBuilding(g, latlng);
        return this.cast(pk.id, b ? { x: b.x, y: b.y } : p);
      }
      case 'move':
        return this.order({ type: 'move', x: p.x, y: p.y }, pk.group);
      case 'castle':
        return this.found(pk.cfg, false, p);
      case 'botspot':
        return this.botSpot(pk, g, p);
    }
  }

  /** Pelin piste näytön pisteeksi (kartta tai 3D). */
  private screen(p: Vec2): { x: number; y: number } | null {
    return this.w3d ? this.w3d.project(p) : this.map.latLngToContainerPoint(this.ll(p));
  }

  private clickPoint(latlng: L.LatLng): { x: number; y: number } {
    return this.clickAt ?? this.map.latLngToContainerPoint(latlng);
  }

  private hitSquad(latlng: L.LatLng): number | null {
    return this.w3d ? this.w3d.hitSquad(this.clickPoint(latlng)) : this.squads.hitTest(latlng);
  }

  /** Lähin rakennus napautuksen kohdalla. 3D:ssä osuu myös rakennuksen pohjaan, vaikka se näkyisi isona. */
  private hitBuilding(g: Game, latlng: L.LatLng): Building | null {
    const cp = this.clickPoint(latlng), at = this.w3d && this.area ? this.area.toLocal({ lat: latlng.lat, lon: latlng.lng }) : null;
    let best: Building | null = null, bd = 26;
    const fog = this.fogOf(g);
    for (const b of g.s.buildings) {
      if (fog && b.side !== fog.fid && !this.known.has(b.id)) continue;
      if (at && Math.hypot(b.x - at.x, b.y - at.y) < (b.type === 'castle' ? 15 : 8)) return b;
      const q = this.screen(b);
      if (!q) continue;
      const d = Math.hypot(q.x - cp.x, q.y - cp.y);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  private hitSite(g: Game, latlng: L.LatLng): Site | null {
    const cp = this.clickPoint(latlng), at = this.w3d && this.area ? this.area.toLocal({ lat: latlng.lat, lon: latlng.lng }) : null;
    return g.s.sites.find((s) => {
      if (at && Math.hypot(s.x - at.x, s.y - at.y) < 8) return true;
      const q = this.screen(s);
      return !!q && Math.hypot(q.x - cp.x, q.y - cp.y) < 24;
    }) ?? null;
  }

  /** Fantasiarakennus: merkin tai rakennuksen pohjan kohdalta. */
  private hitPlace(g: Game, latlng: L.LatLng, p: Vec2): Place | null {
    const cp = this.clickPoint(latlng);
    const badge = shownPlaces(g, this.fid).find((x) => { const q = this.screen(x); return !!q && Math.hypot(q.x - cp.x, q.y - cp.y) < 20; });
    return badge ?? placeAt(g, p);
  }

  // ---------- 3D-näkymä ----------

  /** Vaihtaa kartan ja 3D-näkymän välillä. Valinta muistetaan laitteella. */
  async toggle3D(on = !this.w3d): Promise<void> {
    try { localStorage.setItem(PREF_3D, on ? '1' : '0'); } catch { /* ei tallennusta */ }
    if (!on) {
      this.ghostAt(null);
      this.w3d?.dispose();
      this.w3d = null;
      this.w3dCells = null;
      this.credit.classList.add('hidden');
      this.map.getContainer().classList.remove('cv-3d-on');
      setText(this.btn3d, '🏔️');
      const g = this.game;
      if (g) { this.squads.setSquads(this.spritesOf(g), STEP); this.pieces.clear(); this.pieces.terrain(g, this.area, this.showTerrain); }
      this.drawNow();
      return;
    }
    if (this.w3d) return;
    setText(this.btn3d, '⏳');
    let w: World3D;
    try {
      const { World3D } = await import('../view3d/world3d');
      if (this.w3d) return;
      w = new World3D(this.map.getContainer());
    } catch (e) {
      console.warn('3D-näkymä ei käynnistynyt', e);
      setText(this.btn3d, '🏔️');
      this.toast('🏔️❌');
      return;
    }
    this.w3d = w;
    setText(this.btn3d, '🗺️');
    this.map.getContainer().classList.add('cv-3d-on');
    this.pieces.clear();
    this.squads.setSquads([], STEP);
    this.fx.clear();
    w.onClick = (p, at) => {
      this.clickAt = at;
      try { this.onMapClick(this.latLng(p)); } finally { this.clickAt = null; }
    };
    w.onRight = (p) => { if (this.desktop && this.mode === 'solo' && this.area) this.desktop.walkTo(this.area.toGeo(p)); };
    w.onHover = (p, at) => this.ghostAt(p ? this.latLng(p) : null, at);
    await this.terrain3d(true);
  }

  /** Karttapohja vaihtui: ilmakuva näkyy myös 3D-maaston pinnassa. */
  setPhoto(src: TileSource): void {
    const photo = src.photo ? src : null;
    if (photo === this.photo) return;
    this.photo = photo;
    this.w3dCells = null;
    if (this.w3d) void this.terrain3d(false);
  }

  /** Uusi peli tai maasto: 3D-maasto ajan tasalle, ja 3D päälle, jos se oli viimeksi valittuna. */
  private after3d(): void {
    if (this.ar) void this.terrainAr(this.ar).catch((e) => { console.warn('Komentajan näkymän maasto ei latautunut', e); this.stopAr(); this.toast('📷❌ Kameranäkymä suljettiin. Avaa se uudelleen 📷-napista.', 5000); });
    if (this.w3d) void this.terrain3d(false);
    else if (localStorage.getItem(PREF_3D) === '1' && typeof WebGLRenderingContext !== 'undefined') void this.toggle3D(true);
  }

  private async terrain3d(focus: boolean): Promise<void> {
    const w = this.w3d, a = this.area;
    if (!w || !a) return;
    const grid = this.game?.grid ?? (this.flat ? new Grid(a.sizeMeters, this.flat.cells, this.flat.relief, this.flat.ground) : null);
    if (!grid) return;
    const scene = await this.loadScene(a);
    if (this.w3d !== w || this.area !== a || this.w3dCells === grid.cells) return;
    this.w3dCells = grid.cells;
    const photo = this.photo;
    w.setTerrain(grid, scene.heights, scene.detail, photo && aerialCanvas(photo, a.center, a.sizeMeters, w.photoPixels));
    const { dem, trees, houses } = scene.detail;
    this.credit.textContent = [photo?.attribution.replace('&copy;', '©'), dem && 'Mapterhorn, Maanmittauslaitos', trees && 'Metsäkeskus', houses && '© OpenStreetMap'].filter(Boolean).join(' · ');
    this.credit.classList.toggle('hidden', !this.credit.textContent);
    w.clearPieces();
    const g = this.game;
    if (g) w.setSquads(this.spritesOf(g), STEP);
    if (focus || !g) this.recenter();
    this.drawNow();
  }

  /** Alueen oikea maanpinta, puut ja talot 3D- ja AR-näkymälle. Viimeisin alue jää muistiin. */
  private async loadScene(a: GameArea): Promise<{ key: string; heights: Float32Array | null; detail: Detail }> {
    const key = `${a.center.lat},${a.center.lon},${a.sizeMeters}`;
    if (this.scene?.key === key) return this.scene;
    const miss = (what: string) => (e: unknown) => { console.warn(`${what} ei saatu 3D:hen`, e); return null; };
    const [heights, dem, canopy, houses] = await Promise.all([
      fetchHeights(a.center, a.sizeMeters).catch(miss('Korkeusmallia')), loadDem(a.center, a.sizeMeters).catch(() => null),
      loadCanopy(a.center, a.sizeMeters), fetchHouses(a.center, a.sizeMeters).catch(miss('Rakennuksia')),
    ]);
    return (this.scene = { key, heights, detail: { dem, houses, trees: canopy && findTrees(canopy) } });
  }

  // ---------- Komentajan näkymä (AR) ----------

  /** 📷: kamera ja asentoanturi päälle. Näkymä avautuu, kun puhelin nostetaan pystyyn, ja kartta palaa vaakatasossa. */
  private async startAr(byRaise = false): Promise<void> {
    const a = this.area;
    if (this.arBusy) return;
    if (!this.game || !a || !this.pos) return this.toast('⏳ Odota sijaintia ja karttaa');
    // Nostosta avattaessa asentoanturi toimii jo, eikä lupaa saisi kysyä ilman napautusta.
    const allowed = byRaise ? true : askOrientation();
    this.arAsk.classList.add('hidden');
    this.arBusy = true;
    this.btnAr.textContent = '⏳';
    let ar: ArView | null = null;
    try {
      if (!await allowed) return this.toast('Asentoanturin lupa puuttuu. Salli liiketunnistimet osoiterivin lukkokuvakkeesta.', 7000);
      this.onSensors?.();
      const { ArView } = await import('../ar/arView');
      const { World3D } = await import('../view3d/world3d');
      ar = new ArView({
        sensors: this.sensors,
        position: () => this.pos && this.area ? { p: this.area.toLocal(this.pos), geo: this.pos, accuracy: this.accuracy, speed: this.speedGps, time: this.fixTime } : null,
        marks: () => this.arMarks(),
        tap: (at) => this.arTap(at),
        toast: (t, ms) => this.toast(t, ms),
        offset: (d) => this.onHeadingOffset?.(d),
        shown: (on) => { if (on) { this.picking = null; this.panels.close(); this.drawNow(); } },
        allow: () => this.canRaise(),
        why: () => this.whyNoRaise(),
        exit: () => { this.stopAr(); this.raised = true; },
      }, (after) => new World3D(after, true), this.map.getContainer(), this.hudRoot);
      const err = await ar.openCamera();
      if (err) { ar.dispose(); return this.toast(err, 7000); }
      this.ar = ar;
      await this.terrainAr(ar);
      if (this.ar !== ar) return;
      setPrefAr('1');
      if (!this.raise.upright) this.toast('📷 Nosta puhelin pystyyn. ⚠️ Katso ympärillesi ja pysähdy ennen kuin katsot ruutua.', 7000);
    } catch (e) {
      console.warn('Komentajan näkymä ei käynnistynyt', e);
      ar?.dispose();
      this.ar = null;
      this.toast('📷❌ Komentajan näkymä ei käynnistynyt', 5000);
    } finally {
      this.arBusy = false;
      this.btnAr.textContent = '📷';
      this.btnAr.classList.toggle('on', !!this.ar);
    }
  }

  /** Nosto avaa näkymän, kun peli on käynnissä eikä pelaaja tee juuri muuta. */
  private canRaise(): boolean {
    const g = this.game;
    return !!g && g.s.phase === 'play' && !g.over && !this.picking && this.panels.id === 'none' && performance.now() - this.touchedAt > 1200;
  }

  /** Miksi nosto ei avaa näkymää, tai null, jos este on vain hetkellinen (juuri tehty napautus). */
  private whyNoRaise(): string | null {
    const g = this.game;
    if (!g || g.s.phase === 'setup') return '📷 Kameranäkymä avautuu, kun peli on alkanut';
    if (g.over) return null;
    return this.picking ? '📷 Tee ensin valinta kartalla tai peru se' : this.panels.id !== 'none' ? '📷 Sulje ensin avoin valikko' : null;
  }

  /** Seuraa asentoa ilman kameraa. Tapahtumat tulevat vain, jos selain sallii anturin; muuten näkymän saa 📷-napista. */
  private watchRaise(root: HTMLElement): void {
    const yes = h('button', { class: 'btn' }, '📷 Avaa kamera'), no = h('button', { class: 'btn' }, 'Ei nyt');
    yes.addEventListener('click', (e) => { e.stopPropagation(); void this.startAr(); });
    no.addEventListener('click', (e) => { e.stopPropagation(); this.arAsk.classList.add('hidden'); this.arMuted = true; });
    this.arAsk.append(h('p', {}, 'Näytetäänkö peli kameran kuvassa, kun puhelin on pystyssä?'), h('div', {}, no, yes));
    root.append(this.arAsk);
    document.addEventListener('pointerdown', () => { this.touchedAt = performance.now(); }, true);
    window.addEventListener('deviceorientation', (e) => {
      if (e.alpha === null || e.beta === null || e.gamma === null) return;
      const a = attitude(e.alpha, e.beta, e.gamma, screen.orientation?.angle ?? 0);
      this.raise.update(a.pitch, e.timeStamp / 1000, a.up);
      if (!this.raise.upright) { this.raised = false; this.arAsk.classList.add('hidden'); return; }
      if (this.raised || this.ar || this.arBusy || this.arMuted || prefAr() === '0' || !this.pos || !this.canRaise()) return;
      this.raised = true;
      void this.onRaise();
    });
  }
  /** Kehotteeseen vastattiin "Ei nyt": ei kysytä uudelleen tällä kerralla. */
  private arMuted = false;

  /** Nosto: kamera auki suoraan, jos näkymää on käytetty ja lupa on voimassa, muuten kehote (lupaa voi kysyä vain napautuksesta). */
  private async onRaise(): Promise<void> {
    let granted = false;
    try { granted = (await navigator.permissions.query({ name: 'camera' as PermissionName })).state === 'granted'; } catch { /* selain ei kerro: kysytään */ }
    if (!this.raise.upright || this.ar || this.arBusy) return;
    if (granted && prefAr() === '1') void this.startAr(true);
    else this.arAsk.classList.remove('hidden');
  }

  private stopAr(): void {
    this.ar?.dispose();
    this.ar = null;
    this.arCells = null;
    this.btnAr.classList.remove('on');
  }

  private async terrainAr(ar: ArView): Promise<void> {
    const a = this.area, grid = this.game?.grid;
    if (!a || !grid || this.arCells === grid.cells) return;
    ar.ready = false;
    const scene = await this.loadScene(a);
    if (this.ar !== ar || this.area !== a) return;
    this.arCells = grid.cells;
    ar.world.setTerrain(grid, scene.heights, scene.detail);
    ar.world.clearPieces();
    if (this.game) ar.world.setSquads(this.spritesOf(this.game), STEP);
    ar.ready = true;
    this.drawNow();
  }

  /** Suuntanauhalle: oma linna ja herännyt obeliski, eli paikat, jotka pelaaja tietää muutenkin. */
  private arMarks(): Mark[] {
    const g = this.game, out: Mark[] = [], castle = g && this.fid >= 0 ? g.castleOf(this.fid) : null;
    if (castle) out.push({ id: 'castle', icon: '🏰', p: castle });
    for (const s of g?.s.sites ?? []) if (s.kind === 'obelisk' && s.awake) out.push({ id: `s${s.id}`, icon: '🗼', p: s });
    if (g?.s.waves && !g.over) {
      for (const q of g.s.waves.gates) out.push({ id: `g${q.id}`, icon: '🌪️', p: q });
      for (const u of bossesOf(g)) out.push({ id: `b${u.id}`, icon: UNITS[u.type].icon, p: u });
    }
    return out;
  }

  /** Napautus komentajan näkymässä: mikä joukko se on ja kuinka kaukana. */
  private arTap(at: { x: number; y: number }): void {
    const g = this.game, id = this.ar?.world.hitSquad(at, 40) ?? null;
    if (!g || id === null || !this.pos || !this.area) return;
    const s = this.spritesOf(g).find((q) => q.id === id), me = this.area.toLocal(this.pos);
    if (s) this.toast(`${s.icon} ${s.n} · ${Math.round(Math.hypot(s.x - me.x, s.y - me.y))} m`, 2200);
  }

  /** ◎: 3D-kamera komentajaan (tai linnaan). Palauttaa false, jos 3D ei ole päällä. */
  recenter(): boolean {
    const w = this.w3d;
    if (!w) return false;
    const g = this.game, f = g && this.fid >= 0 ? g.f(this.fid) : null;
    const p = this.mode === 'bots' || !g ? { x: 0, y: 0 } : f && !f.commander.down && g.s.phase !== 'setup' ? f.commander : this.pos && this.area ? this.area.toLocal(this.pos) : { x: 0, y: 0 };
    w.focus(p, this.mode === 'bots' ? 900 : 320);
    return true;
  }

  /** Napautus tyhjään kohtaan: maasto symboleina (kulku, puolustus, tuotto). */
  private terrainTip(g: Game, p: Vec2): void {
    const t = g.grid.info(p), lvl = g.grid.level(p), speed = g.grid.speedAt(g.grid.index(p)), y = g.cellYield(p);
    const parts = [`${TERRAIN_ICONS[t.name] ?? ''}${lvl ? ['', '⛰️', '🏔️'][lvl] : ''}`, speed === 0 ? '⛔' : `${speed < 0.8 ? '🐢' : speed > 1.1 ? '🐇' : '🚶'}×${speed.toFixed(1).replace('.', ',')}`];
    const def = t.def + lvl;
    if (def) parts.push(`🛡️${def > 0 ? '+' : ''}${def}`);
    if (g.grid.dense[g.grid.index(p)]) parts.push('👑🫥');
    if (lvl) parts.push('👑🔭');
    if (y.hammers) parts.push(`🔨${y.hammers.toFixed(1)}`);
    if (y.food) parts.push(`🌾${y.food.toFixed(1)}`);
    if (g.s.phase !== 'setup' && this.fid >= 0) parts.push(`📏${Math.round(Math.hypot(p.x - g.f(this.fid).commander.x, p.y - g.f(this.fid).commander.y))} m`);
    this.toast(parts.join(' '), 2200);
  }

  // ---------- Alarivi ----------

  private buildBar(): void {
    const btn = (key: string, icon: string, tip: string, on: () => void, cls = '') => {
      const b = h('button', { class: `btn cv-act ${cls}` }, ...rich(icon));
      b.dataset.k = key;
      b.addEventListener('click', (e) => { e.stopPropagation(); if (this.tips.swallow(b)) return; this.tips.hide(); on(); });
      this.tips.attach(b, () => tip);
      this.actionBtns.set(key, b);
      return b;
    };
    this.bar.classList.add('cv-bar-slot');
    if (this.mode === 'solo') {
      const toggle = (id: 'build' | 'army' | 'spells' | 'kingdom') => () => {
        const g = this.game;
        if (!g) return this.toast('⏳');
        if (g.s.phase === 'setup') return this.toast('🏰❓');
        if (g.over) return this.panels.end(false);
        if (this.panels.id === id && !this.picking) return this.panels.close();
        this.picking = null;
        if (id === 'build') this.panels.build();
        else if (id === 'army') this.panels.army();
        else if (id === 'spells') this.panels.spells();
        else this.panels.kingdom();
        this.drawNow();
      };
      this.bar.append(
        btn('a:build', '🏗️', 'Rakenna', toggle('build')),
        btn('a:army', '⚔️', 'Joukot: käskyt ja muodostelmat', toggle('army')),
        btn('a:spells', '✨', 'Taiat', toggle('spells')),
        btn('a:kingdom', '🏰', 'Valtakunta: linna, kantama, päivitykset', toggle('kingdom')),
      );
    } else {
      const speeds = h('div', { class: 'cv-speeds' });
      SPEEDS.forEach((s) => speeds.append(btn(`sp:${s}`, s === 0 ? '⏸️' : `${s}×`, s === 0 ? 'Tauko' : `Nopeus ${s}×`, () => { this.speed = s; this.refreshBar(); }, 'small')));
      this.bar.append(speeds, btn('follow', '👁', 'Seuraa valtakuntaa (vaihda napauttamalla)', () => this.cycleFollow()));
    }
  }

  private refreshBar(): void {
    if (this.mode === 'solo') {
      const id = this.panels.id;
      for (const k of ['build', 'army', 'spells', 'kingdom']) this.actionBtns.get(`a:${k}`)?.classList.toggle('on', id === k);
      const g = this.game, spells = this.actionBtns.get('a:spells');
      const ready = !!g && g.s.phase === 'play' && this.fid >= 0 && (Object.keys(SPELLS) as SpellId[]).some((s) => !g.whyNotCast(this.fid, s));
      spells?.classList.toggle('dot', ready);
      const army = this.actionBtns.get('a:army');
      if (army && g && this.fid >= 0) army.dataset.n = String(g.army(this.fid).length);
    } else {
      for (const s of SPEEDS) this.actionBtns.get(`sp:${s}`)?.classList.toggle('on', this.speed === s);
      const f = this.follow !== null ? this.game?.s.factions[this.follow] : null;
      const b = this.actionBtns.get('follow');
      if (b) {
        const icon = f ? `👁${f.icon}` : '👁';
        setText(b, icon);
        b.style.setProperty('--rc', f?.color ?? 'transparent');
        b.classList.toggle('on', !!f);
      }
    }
  }

  private cycleFollow(): void {
    const g = this.game;
    if (!g) return;
    const n = g.s.factions.length;
    let next = this.follow === null ? 0 : this.follow + 1;
    while (next < n && !g.s.factions[next].alive) next++;
    this.setFollow(next >= n ? null : next);
  }

  private setFollow(fid: number | null): void {
    this.follow = fid;
    this.sinceFollow = 1;
    if (fid === null) this.opts.fitArea?.();
    else if (this.map.getZoom() < 16) this.map.setZoom(17);
    this.refreshBar();
    this.drawNow();
  }

  // ---------- Ylärivi ----------

  private buildTopSolo(): void {
    const g = this.game!, fid = this.fid;
    const chip = (icon: string, tip: () => string, cls = '') => {
      const v = h('b'), r = h('small');
      const el = h('span', { class: `cv-chip ${cls}` }, h('span', { class: 'i' }, ...rich(icon)), v, r);
      this.tips.attach(el, tip);
      return { el, v, r };
    };
    const f = () => g.f(fid);
    const more = this.moreButton();
    const perMin = (x: number) => `+${Math.round(x * 60)}`;
    const gold = chip('💰', () => `Kulta ${Math.floor(f().gold)}\n${perMin(g.income(fid) * g.intoMult(fid))} / min`);
    const ham = chip('🔨', () => `Hakut ${Math.floor(f().hammers)}\n${perMin(g.gathering(fid).hammers * g.intoMult(fid))} / min`);
    const food = chip('🌾', () => `Ruoka ${Math.floor(f().food)}\n${perMin(g.gathering(fid).food * g.intoMult(fid))} / min`);
    const mana = chip('🔮', () => `Mana ${Math.floor(f().mana)}\n${perMin(g.gathering(fid).mana)} / min, kävely +1 / ${RULES.manaPerMeters} m`);
    const sound = this.soundButton();
    const xp = meter('xp'), into = meter('into');
    const lvl = chip('⭐', () => { const next = g.nextLevelXp(fid); return `Komentajan taso ${g.level(fid)}\nKokemus ${Math.floor(f().xp)}${next ? ` / ${next}` : ''}: kävely, kylät, valtaukset, voitot`; }, 'lvl');
    lvl.el.append(xp.el);
    const fire = chip('🔥', () => `Into ${Math.round(f().into * 100)} %\nKävely nostaa, paikallaan olo laskee.\nTulot ×${g.intoMult(fid).toFixed(2)}${f().into >= RULES.into.high ? ', joukoille +1 ⚔️' : f().into < RULES.into.bad ? ', joukoille −1 🛡️' : ''}`, 'into');
    fire.el.append(into.el);
    const hp = chip('❤️', () => `Komentajan kunto: kaatuminen = häviö\nEnimmäisvauhti ${kmh()} km/h: nopeammin liikkuessasi komentaja jää jälkeen`);
    const kmh = () => Math.round(g.commanderPace(fid) * 3.6);
    const lag = chip('👑🐢', () => `Komentaja jäi jälkeen\nEnimmäisvauhti ${kmh()} km/h. Komentaja kulkee lyhintä reittiä luoksesi: hidasta tai odota.\nRakennat ja taiot komentajan luota.`, 'low');
    const horse = chip('🐎', () => `Komentajan hevonen: enimmäisvauhti ${kmh()} km/h\nMatkasta saa intoa, manaa ja kokemusta enintään kävelyvauhtia.`);
    const army = chip('⚔️', () => 'Joukkoja');
    const castle = chip('🏰', () => 'Linnan kunto: menetys = häviö');
    const post = chip('👑', () => this.stationTip(g, fid), 'keep');
    const rivals = h('span', { class: 'cv-rivals' });
    const rivalEls = g.s.factions.filter((x) => x.id !== fid).map((x) => {
      const el = h('span', { class: 'cv-rival' }, ...rich(x.icon));
      el.style.setProperty('--c', x.color);
      this.tips.attach(el, () => `${x.name} (${RACES[x.race].name})\n⚔️ ${g.army(x.id).length} · 🏰${x.castleLevel} · ⭐${g.level(x.id)}`);
      rivals.append(el);
      return { el, x };
    });
    this.top.replaceChildren(
      h('div', { class: 'cv-top-row' }, gold.el, ham.el, food.el, mana.el, hp.el, more),
      h('div', { class: 'cv-top-row cv-more-row' }, lag.el, post.el, lvl.el, fire.el, horse.el, army.el, castle.el, rivals, sound),
    );
    const goal = g.s.phase === 'setup' ? null : this.goalRow(g, fid);
    this.top.className = `cv-top solo${goal ? ' goal' : ''}`;
    this.setMore();
    const set = (c: { v: HTMLElement; r: HTMLElement }, v: string, r = '') => {
      setText(c.v, v);
      setText(c.r, r);
    };
    this.topUpdate = () => {
      const x = f(), play = g.s.phase === 'play', k = g.intoMult(fid), y = g.gathering(fid);
      set(gold, `${Math.floor(x.gold)}`, play ? perMin(g.income(fid) * k) : '');
      set(ham, `${Math.floor(x.hammers)}`, play ? perMin(y.hammers * k) : '');
      set(food, `${Math.floor(x.food)}`, play ? perMin(y.food * k) : '');
      set(mana, `${Math.floor(x.mana)}`, play && y.mana ? perMin(y.mana) : '');
      const l = g.level(fid), prev = XP_LEVELS[l - 1] ?? 0, next = g.nextLevelXp(fid);
      set(lvl, String(l));
      xp.set(next ? (x.xp - prev) / (next - prev) : 1);
      const iv = x.into ?? RULES.into.start;
      into.set(iv, iv >= RULES.into.high ? '#43d15c' : iv < RULES.into.bad ? '#ff4b3e' : '#ffb020');
      fire.el.classList.toggle('low', iv < RULES.into.bad);
      set(hp, x.commander.down ? '☠️' : `${Math.ceil(x.commander.hp)}`);
      hp.el.classList.toggle('low', !x.commander.down && x.commander.hp < g.commanderMaxHp(fid) * 0.4);
      horse.el.style.display = x.horse ? '' : 'none';
      this.desktop?.ride?.(!!x.horse);
      const behind = play ? g.lagging(fid) : null;
      lag.el.style.display = behind ? '' : 'none';
      if (behind) set(lag, `${Math.round(behind.left)} m`);
      set(army, String(g.army(fid).length));
      const c = g.castleOf(fid);
      castle.el.style.display = c ? '' : 'none';
      if (c) {
        set(castle, `${Math.ceil(c.hp)}`);
        castle.el.classList.toggle('low', c.hp < g.maxHpOf(c) * 0.4);
      }
      const at = x.commander, wood = g.grid.dense[g.grid.index(at)] > 0, high = g.grid.level(at);
      post.el.style.display = play && !at.down && (wood || high) ? '' : 'none';
      const seen = wood && this.spotted(g, fid);
      post.el.classList.toggle('low', seen);
      set(post, `${wood ? (seen ? '🌲👀' : '🌲🫥') : ''}${high ? `${high > 1 ? '🏔️' : '⛰️'}🔭` : ''}`);
      rivals.style.display = play || g.over ? '' : 'none';
      for (const r of rivalEls) r.el.classList.toggle('out', !r.x.alive);
      goal?.update();
    };
    this.topUpdate();
  }

  /** Näkeekö joku vastustaja oman komentajan (piilosta huolimatta)? */
  private spotted(g: Game, fid: number): boolean {
    const c = g.f(fid).commander;
    return !g.hideRange(c) || g.notices(-1, c) || g.alive().some((o) => o.id !== fid && g.notices(o.id, c));
  }

  /** Komentajan asemapaikan edut sanoina. */
  private stationTip(g: Game, fid: number): string {
    const c = g.f(fid).commander, lvl = g.grid.level(c), dense = g.grid.dense[g.grid.index(c)], lines = ['Komentajan paikka'];
    if (dense) lines.push(this.spotted(g, fid) ? '🌲👀 metsässä, mutta sinut on huomattu' : `🌲🫥 piilossa: vihollinen huomaa vasta ${g.hideRange(c)} m päästä. Taika tai isku paljastaa ${RULES.hide.reveal} s`);
    if (lvl) lines.push(`${lvl > 1 ? '🏔️ vuori' : '⛰️ kukkula'}: näet ${Math.round(g.commanderVision(fid))} m, taiat kantavat ×${String(RULES.vantage.spell[lvl]).replace('.', ',')}`);
    return lines.join('\n');
  }

  /** Voittotavan rivi yläpalkin alle (ei valloituksessa). */
  private goalRow(g: Game, fid: number | null) {
    const goal = g.s.waves && fid !== null ? waveStrip(g, fid, { tips: this.tips, toast: (t, ms) => this.toast(t, ms), look: (at) => this.lookAt(at) }) : goalStrip(g, fid, this.tips);
    if (goal) this.top.firstElementChild!.after(goal.el);
    return goal;
  }

  /** Yläpalkin loput tiedot näkyviin tai piiloon. Oletuksena kartta edellä: puhelimella vain ohut rivi ja varoitukset. */
  private moreButton(): HTMLElement {
    const b = h('button', { class: 'cv-more' });
    b.dataset.k = 'more';
    b.addEventListener('click', (e) => { e.stopPropagation(); if (this.tips.swallow(b)) return; this.setMore(!this.top.classList.contains('open')); });
    this.tips.attach(b, () => 'Lisää tietoja: tulot, taso, into, joukot, linna, vastustajat ja äänet');
    return b;
  }

  private setMore(on?: boolean): void {
    if (on === undefined) on = (localStorage.getItem(PREF_MORE) ?? (window.innerWidth >= 760 ? '1' : '0')) === '1';
    else try { localStorage.setItem(PREF_MORE, on ? '1' : '0'); } catch { /* ei tallennusta */ }
    this.top.classList.toggle('open', on);
    const b = this.top.querySelector('.cv-more');
    if (b) b.textContent = on ? '▴' : '▾';
  }

  /** 🔊/🔇: äänet päälle tai pois (muistetaan laitteella). */
  private soundButton(): HTMLElement {
    const sound = h('button', { class: 'cv-sound' });
    sound.dataset.k = 'sound';
    const set = () => { sound.textContent = this.sfx.muted ? '🔇' : '🔊'; };
    sound.addEventListener('click', (e) => { e.stopPropagation(); this.sfx.unlock(); this.sfx.muted = !this.sfx.muted; set(); });
    this.tips.attach(sound, () => (this.sfx.muted ? 'Äänet pois' : `Äänet päällä · äänitteitä ladattu ${this.sfx.samplesLoaded}/${this.sfx.samplesTotal}`));
    set();
    return sound;
  }

  private buildTopBots(): void {
    const g = this.game!;
    const clk = h('span', { class: 'cv-clock' });
    const cards = g.s.factions.map((f) => {
      const vals = { army: h('b'), castle: h('b'), lvl: h('b'), vil: h('b') };
      const el = h('button', { class: 'cv-king' },
        h('span', { class: 'who' }, ...rich(f.icon)),
        h('span', {}, ...rich('⚔️'), vals.army), h('span', { class: 'x' }, ...rich('🏰'), vals.castle), h('span', { class: 'x' }, ...rich('⭐'), vals.lvl), h('span', { class: 'x' }, ...rich('🏘️'), vals.vil));
      el.style.setProperty('--c', f.color);
      el.dataset.k = `king:${f.id}`;
      el.addEventListener('click', (e) => { e.stopPropagation(); if (this.tips.swallow(el)) return; this.setFollow(this.follow === f.id ? null : f.id); });
      this.tips.attach(el, () => `${f.name} (${RACES[f.race].name}, ${f.style ?? ''})\n💰${Math.floor(f.gold)} 🔨${Math.floor(f.hammers)} 🌾${Math.floor(f.food)} 🔮${Math.floor(f.mana)}\n⚔️ ${f.kills} 💀 ${f.lost} 🚶 ${Math.round(f.walked)} m 🔥 ${Math.round(f.into * 100)} %`);
      return { el, f, vals };
    });
    this.top.replaceChildren(h('div', { class: 'cv-kings' }, ...cards.map((c) => c.el), clk, this.soundButton(), this.moreButton()));
    const goal = this.goalRow(g, null);
    this.top.className = `cv-top bots${goal ? ' goal' : ''}`;
    this.setMore();
    this.topUpdate = () => {
      goal?.update();
      clk.textContent = `⏱ ${clock(g.s.time)}`;
      for (const c of cards) {
        const f = c.f;
        c.el.classList.toggle('out', !f.alive);
        c.el.classList.toggle('on', this.follow === f.id);
        setText(c.vals.army, f.alive ? String(g.army(f.id).length) : '💀');
        c.vals.castle.textContent = String(f.castleLevel);
        c.vals.lvl.textContent = String(g.level(f.id));
        c.vals.vil.textContent = String(g.s.buildings.reduce((k, b) => k + (b.side === f.id && b.type === 'village' ? 1 : 0), 0));
      }
    };
    this.topUpdate();
  }
}

// ---------- Tallennus ----------

/** Tallennus samalta alueelta: current = nykyinen moottori (v 3), muuten vain maasto kelpaa. */
const AREA_KEY = 'irl-strategia.alue';
/** Kaveripelin asetukset laitteella. */
const DUEL_KEY = 'irl-strategia.kaveri.asetukset';

function loadAreaCfg(): AreaCfg {
  try {
    const c = JSON.parse(localStorage.getItem(AREA_KEY) ?? 'null') as AreaCfg | null;
    if (c && AREA_SIZES.includes(c.size) && ['square', 'wide', 'tall', 'round', 'custom'].includes(c.shape) ) return c;
  } catch { /* oletukset */ }
  return { size: 1000, shape: 'square' };
}

/** Piirretystä monikulmiosta alue: keskipiste rajojen keskeltä, ruudukon sivu pisimmän mitan mukaan (enintään 2 km). */
export function customArea(start: GeoCoordinate, poly: GeoCoordinate[]): GameArea | null {
  if (poly.length < 3) return null;
  const pts = poly.map((c) => toLocalMeters(start, c));
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const size = Math.max(300, Math.ceil((Math.max(x1 - x0, y1 - y0) + 40) / 100) * 100);
  if (size > Math.max(...AREA_SIZES)) return null;
  const mid = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, center = fromLocalMeters(start, mid);
  return new GameArea(center, size, 'custom', poly.map((c) => toLocalMeters(center, c)));
}

function loadRaw(key: string, area: GameArea): { state: Partial<CampaignState> & { cells: string }; current: boolean } | null {
  try {
    const s = JSON.parse(localStorage.getItem(key) ?? 'null') as (Partial<CampaignState> & { v?: number }) | null;
    if (!s || !s.center || s.center.lat !== area.center.lat || s.center.lon !== area.center.lon || s.size !== area.sizeMeters) return null;
    const n = Math.round(area.sizeMeters / CELL);
    if (typeof s.cells !== 'string' || s.cells.length !== n * n) return null;
    if (s.cells.includes('9') !== (area.shape !== 'square')) return null;   // eri muotoinen alue samassa paikassa
    const current = s.v === 3 && Array.isArray(s.factions) && s.factions.length > 0;
    return { state: s as Partial<CampaignState> & { cells: string }, current };
  } catch {
    return null;
  }
}

function readJson(key: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null') as unknown;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Tallennetut vastustajat tarkistettuina (vanhat tai rikkinäiset arvot korvataan oletuksilla). */
function rivals(v: unknown, min: number, max: number, fallback: Rival[]): Rival[] {
  if (!Array.isArray(v)) return fallback;
  const styles: string[] = [...BOT_STYLE_IDS, 'random'];
  const out = v.filter((r): r is Rival => !!r && RACE_IDS.includes((r as Rival).race) && styles.includes((r as Rival).style)).slice(0, max);
  return out.length >= min ? out : fallback;
}

function loadGoal(v: Record<string, unknown>): GoalSetup {
  return {
    goal: (v.goal as string) in GOALS ? (v.goal as GoalSetup['goal']) : 'conquest',
    length: (v.length as string) in LENGTHS ? (v.length as GoalSetup['length']) : 'normal',
  };
}

/** min = pienin sallittu bottien määrä (kaveripelissä 0: vain kaksi ihmistä). */
function loadSolo(key = 'irl-strategia.asetukset', min = 1): SoloSetup {
  const v = readJson(key) ?? {};
  return {
    play: v.play === 'waves' && min > 0 ? 'waves' : 'war',
    scenario: (v.scenario as string) in SCENARIOS ? (v.scenario as SoloSetup['scenario']) : 'mixed',
    ...loadGoal(v),
    race: RACE_IDS.includes(v.race as SoloSetup['race']) ? (v.race as SoloSetup['race']) : 'human',
    rivals: rivals(v.rivals, min, min ? 3 : 2, min ? [{ race: 'orc', style: 'random' }, { race: 'elf', style: 'random' }] : []),
    fog: v.fog !== false,
    horse: HORSE_MODES.includes(v.horse as SoloSetup['horse']) ? (v.horse as SoloSetup['horse']) : 'stable',
    relay: v.relay !== false,
    own: v.own === 'map' || v.own === 'random' ? v.own : 'here',
    bots: ['random', 'together', 'manual'].includes(v.bots as string) ? (v.bots as SoloSetup['bots']) : 'far',
  };
}

function loadBots(): BotSetup {
  const v = readJson('irl-strategia.botit.asetukset') ?? {};
  return {
    scenario: (v.scenario as string) in SCENARIOS ? (v.scenario as BotSetup['scenario']) : 'mixed',
    ...loadGoal(v),
    bots: rivals(v.bots, 2, 4, RACE_IDS.map((race) => ({ race, style: 'random' as const }))),
  };
}

function saveCfg(key: string, v: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* ei tallennusta */ }
}

function pickStyle(r: Rival): BotStyle {
  return r.style === 'random' ? BOT_STYLE_IDS[Math.floor(Math.random() * BOT_STYLE_IDS.length)] : r.style;
}

function escapeHtml(t: string): string {
  return t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
