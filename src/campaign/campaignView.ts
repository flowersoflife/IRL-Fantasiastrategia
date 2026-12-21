import L from 'leaflet';
import { GameArea, shapeHalf } from '../core/gameArea';
import { fromLocalMeters, toLocalMeters } from '../core/geo';
import type { GeoCoordinate, Vec2 } from '../core/geo';
import { h } from '../ui/dom';
import { Bot, BOT_STYLE_IDS, type BotStyle } from './ai';
import { FxLayer } from './fxLayer';
import { fetchHeights, fetchRelief } from './relief';
import {
  BUILDINGS, Game, GROUPS, newGame, RACE_IDS, RACES, RULES, SPELLS, TERRAIN_VERSION, UNITS, XP_LEVELS,
  type Building, type BuildingType, type CampaignState, type FactionSetup, type Group, type Order, type SpellId,
} from './rules';
import { SCENARIOS, type Site } from './scenario';
import { Sfx } from './sfx';
import { SquadLayer } from './squadLayer';
import { applyShape, CELL, Grid } from './terrain';
import { fetchTerrain } from './vectorTiles';
import { clock, meter, Tips, Toasts } from './viewKit';
import { MapPieces } from './viewMap';
import { AREA_SIZES, Panels, type AreaCfg, type BotSetup, type Host, type Pick, type Rival, type SoloSetup } from './viewPanels';
import type { World3D } from '../view3d/world3d';

/** Moottorin askel (s peliaikaa). */
const STEP = 0.25;
/** Enintään näin monta askelta yhdellä kuvalla (16× nopeus hitaalla laitteella), ja aikaraja millisekunteina. */
const MAX_STEPS = 8, STEP_BUDGET_MS = 14;
/** Bottiottelun nopeudet. */
const SPEEDS = [0, 1, 4, 16];
/** 3D-näkymän valinta laitteella. */
const PREF_3D = 'tornipeli.3d';
const TERRAIN_ICONS: Record<string, string> = { avomaa: '🟩', tie: '🛣️', polku: '🥾', pelto: '🌾', metsä: '🌲', suo: '🟫', oja: '〰️', vesi: '💧', rakennus: '🏠', reuna: '🚫' };

export interface ViewOptions {
  /** solo = oma peli GPS:llä, bots = bottiottelu katsottavana. */
  mode?: 'solo' | 'bots';
  /** Alarivin paikka toimintonapeille (Hud). Puuttuessa näkymä tekee oman rivin. */
  bar?: HTMLElement;
  /** Koko pelialue näkyviin. */
  fitArea?: () => void;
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
  private flat: { cells: Uint8Array; relief: Uint8Array } | null = null;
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
  private heights: { key: string; h: Float32Array | null } | null = null;
  /** 3D-näkymän napautuksen näytön piste (osumat lasketaan siitä). */
  private clickAt: { x: number; y: number } | null = null;
  private ghostEl: HTMLElement | null = null;
  private readonly btn3d = h('button', { class: 'btn cv-3d-btn' }, '🏔️');

  constructor(
    private readonly map: L.Map,
    root: HTMLElement,
    private readonly saveKey: string,
    private readonly opts: ViewOptions = {},
  ) {
    this.mode = opts.mode ?? 'solo';
    this.tips = new Tips(root);
    root.classList.add('cv-root');
    root.append(this.top, this.toasts.el);
    this.panels = new Panels(this, root);
    this.bar = opts.bar ?? root.appendChild(h('div', { class: 'bar cv-own-bar' }));
    this.soloCfg = loadSolo();
    this.botCfg = loadBots();
    this.buildBar();
    root.append(this.btn3d);
    this.btn3d.addEventListener('click', (e) => { e.stopPropagation(); if (this.tips.swallow(this.btn3d)) return; this.tips.hide(); void this.toggle3D(); });
    this.tips.attach(this.btn3d, () => (this.w3d ? '🗺️ Kartta' : '🏔️ 3D-näkymä (vasen veto siirtää, oikea kääntää, rulla zoomaa)'));
    this.pieces = new MapPieces(map, (p) => this.ll(p));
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
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.save();
      else { void this.keepAwake(); this.last = performance.now(); }
    });
    window.addEventListener('pagehide', () => this.save());
    void this.keepAwake();
    this.loop();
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
    const raw = loadRaw(this.saveKey, area);
    if (raw && this.mode === 'solo' && raw.current) {
      const saved = raw.state as CampaignState;
      if (saved.terrain !== TERRAIN_VERSION) {
        this.panels.loading();
        try {
          const [grid, relief] = await Promise.all([fetchTerrain(area.center, area.sizeMeters), fetchRelief(area.center, area.sizeMeters)]);
          saved.cells = applyShape(grid.cells, area).join('');
          saved.relief = relief.join('');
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
      this.ready(cells, relief);
      if (!raw.current) this.toast('🆕');
      return;
    }
    this.panels.loading();
    try {
      const [grid, relief] = await Promise.all([fetchTerrain(area.center, area.sizeMeters), fetchRelief(area.center, area.sizeMeters)]);
      if (ticket !== this.loading) return;
      this.ready(grid.cells, relief);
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
  private ready(cells: Uint8Array, relief: Uint8Array): void {
    if (this.area) applyShape(cells, this.area);
    this.flat = { cells, relief };
    if (this.mode === 'bots') {
      this.after3d();
      this.opts.fitArea?.();
      this.panels.botSetup(this.botCfg);
      return;
    }
    const a = this.area!;
    this.begin(new Game(newGame(a.center, a.sizeMeters, cells, relief, this.soloCfg.scenario, this.soloSetups(this.soloCfg), 'solo')));
  }

  retry(): void {
    if (this.area) void this.setArea(this.area);
  }

  playFlat(): void {
    if (!this.area) return;
    const n = new Grid(this.area.sizeMeters);
    this.ready(n.cells, new Uint8Array(n.cells.length));
  }

  private begin(game: Game): void {
    this.game = game;
    this.endShown = false;
    this.owed = 0;
    this.picking = null;
    this.peak.clear();
    this.fid = game.human?.id ?? -1;
    this.bots = game.s.factions.filter((f) => f.bot).map((f) => new Bot(game, f.id));
    this.squads.remove();
    this.squads = this.newSquads();
    this.fx.clear();
    game.fx.length = 0;
    this.pieces.clear();
    this.pieces.terrain(game, this.area, this.showTerrain);
    this.w3d?.clearPieces();
    this.after3d();
    this.toasts.clear();
    if (this.mode === 'bots') this.buildTopBots(); else this.buildTopSolo();
    this.panels.close();
    if (game.s.phase === 'setup') this.panels.setup(this.soloCfg);
    this.drawNow();
    this.save();
  }

  private clearGame(): void {
    this.game = null;
    this.bots = [];
    this.pieces.clear();
    this.squads.setSquads([], STEP);
    this.w3d?.clearPieces();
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
    if (this.mode === 'bots') {
      this.clearGame();
      this.opts.fitArea?.();
      this.panels.botSetup(this.botCfg);
      return;
    }
    const g = this.game;
    const cells = g ? g.grid.cells : this.flat?.cells, relief = g ? g.grid.relief : this.flat?.relief;
    if (!cells || !this.area) return;
    this.begin(new Game(newGame(this.area.center, this.area.sizeMeters, cells, relief, this.soloCfg.scenario, this.soloSetups(this.soloCfg), 'solo')));
  }

  toggleTerrain(): void {
    this.showTerrain = !this.showTerrain;
    this.pieces.terrain(this.game, this.area, this.showTerrain);
  }

  // ---------- Asetukset ----------

  private soloSetups(cfg: SoloSetup): FactionSetup[] {
    return [{ race: cfg.race, bot: false }, ...cfg.rivals.map((r) => ({ race: r.race, bot: true, style: pickStyle(r) }))];
  }

  saveSetup(): void {
    saveCfg('irl-strategia.asetukset', this.soloCfg);
    saveCfg('irl-strategia.botit.asetukset', this.botCfg);
  }

  /** Linnan perustus: peli luodaan valituilla asetuksilla ja linna rakennetaan komentajan kohdalle tai valittuun paikkaan. */
  found(cfg: SoloSetup, here: boolean, at?: Vec2): void {
    const why = this.gpsProblem();
    if (why) return this.toast(why);
    const old = this.game, a = this.area;
    if (!old || !a || !this.pos) return;
    const state = newGame(a.center, a.sizeMeters, old.grid.cells, old.grid.relief, cfg.scenario, this.soloSetups(cfg), 'solo');
    const g = new Game(state);
    g.moveCommander(0, a.toLocal(this.pos));
    const spot = here ? this.findSpot(g, 0, 'castle') : at!;
    const err = g.build(0, 'castle', spot);
    if (err) return this.toast(err);
    this.saveSetup();
    this.begin(g);
    this.toast(`🏰🚧 ${g.s.factions.filter((f) => f.bot).map((f) => f.icon).join(' ')}`, 4000);
  }

  startBots(cfg: BotSetup): void {
    const a = this.area, t = this.flat;
    if (!a || !t) return;
    this.saveSetup();
    const setups: FactionSetup[] = cfg.bots.map((b) => ({ race: b.race, bot: true, style: pickStyle(b) }));
    const g = new Game(newGame(a.center, a.sizeMeters, t.cells, t.relief, cfg.scenario, setups, 'bots'));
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
  update(pos: GeoCoordinate | null, accuracy: number): void {
    if (pos) {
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
      this.w3d?.render();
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
    if (solo && this.pos && this.fid >= 0) g.moveCommander(this.fid, this.area.toLocal(this.pos));
    if (this.w3d) this.w3d.setPlayer(solo && this.pos && g.s.phase === 'setup' ? this.area.toLocal(this.pos) : null);
    this.owed += real * (solo ? 1 : SPEEDS[this.speedIndex()]);
    let steps = 0;
    const t0 = performance.now();
    while (this.owed >= STEP && steps < MAX_STEPS && g.s.phase === 'play') {
      this.owed -= STEP;
      for (const b of this.bots) b.tick(STEP);
      g.tick(STEP);
      steps++;
      if (performance.now() - t0 > STEP_BUDGET_MS) break;
    }
    if (this.owed > STEP * MAX_STEPS) this.owed = 0;   // hidas laite: ei kerätä jonoa
    if (g.s.phase !== 'play') this.owed = 0;
    if (steps) {
      const sprites = g.sprites(this.selection(g));
      const ev = g.fx.splice(0);
      if (this.w3d) {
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

  /** Komentajan kävelykohde (tietokonetilan napautus), paikallisina metreinä. */
  private commanderGoal(): Vec2 | null {
    const t = this.mode === 'solo' ? this.desktop?.target?.() : null;
    return t && this.area ? this.area.toLocal(t) : null;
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
    const opts = {
      fid: this.mode === 'solo' ? this.fid : this.follow,
      placing: !!p && p.kind === 'build',
      spellRange: p && p.kind === 'spell' ? SPELLS[p.id].range : 0,
      showRange: this.mode === 'solo' && (g.s.phase !== 'setup' || !!p),
      goal: this.commanderGoal(),
    };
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

  private save(): void {
    this.sinceSave = 0;
    if (!this.game || this.mode !== 'solo') return;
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
    this.toasts.push(text, ms);
  }

  /** Tarkkaa sijaintia ei tule (tietokone): tarjoa tietokonetila, jossa liikutaan hiirellä ja näppäimillä. */
  offerDesktop(why: string, go: () => void, pick: () => void): void {
    if (this.game && this.game.s.phase === 'play') return;
    this.panels.desktop(why, go, pick);
  }

  /** Tietokonetila (main.ts asettaa): hiirikävely ja aloituspaikan valinta kartalta. */
  desktop: { walkTo(c: GeoCoordinate): void; chooseStart(): void; target?(): GeoCoordinate | null } | null = null;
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
   * Uusi alue: ensin aloituspaikka kartalta, sitten koko, muoto ja oma paikka alueella (esikatselu kartalla).
   * done saa aloituspaikan ja alueen.
   */
  chooseAreaOnMap(done: (start: GeoCoordinate, area: GameArea) => void): void {
    this.chooseStartOnMap((c) => this.areaSetup(c, done));
  }

  /** Alueen asetukset annetusta aloituspaikasta (myös GPS:llä "Aseta pelialue tähän"). */
  areaSetup(start: GeoCoordinate, done: (start: GeoCoordinate, area: GameArea) => void): void {
    if (this.w3d) void this.toggle3D(false).then(() => { try { localStorage.setItem(PREF_3D, '1'); } catch { /* ei tallennusta */ } });
    const cfg = loadAreaCfg();
    let poly: GeoCoordinate[] = [];
    if (cfg.shape === 'custom') cfg.shape = 'square';   // oma muoto piirretään joka kerta uudelleen
    const preview = L.layerGroup().addTo(this.map);
    const area = () => cfg.shape === 'custom' ? customArea(start, poly) ?? areaFor(start, { ...cfg, shape: 'square' }) : areaFor(start, cfg);
    const draw = (fit: boolean) => {
      preview.clearLayers();
      const ring = (this.panels.id === 'draw' ? poly : area().outline()).map((p) => [p.lat, p.lon] as L.LatLngTuple);
      if (ring.length >= 2) L.polygon(ring, { color: '#ffd91a', weight: 3, dashArray: '8 6', fillColor: '#ffd91a', fillOpacity: 0.12, interactive: false }).addTo(preview);
      if (this.panels.id === 'draw') for (const p of ring) L.circleMarker(p, { radius: 6, color: '#2a1c0e', weight: 2, fillColor: '#ffd91a', fillOpacity: 1, interactive: false }).addTo(preview);
      L.marker([start.lat, start.lon], { icon: L.divIcon({ className: 'cv-flag', html: '<span>🧍</span>', iconSize: [28, 28] }), interactive: false }).addTo(preview);
      if (fit && ring.length >= 3) this.map.fitBounds(L.latLngBounds(ring), { paddingTopLeft: [30, 110], paddingBottomRight: [30, 380] });
    };
    let lastSize = cfg.size;
    const options = () => this.panels.area(cfg, () => {
      try { localStorage.setItem(AREA_KEY, JSON.stringify({ ...cfg, shape: cfg.shape === 'custom' ? 'square' : cfg.shape })); } catch { /* ei tallennusta */ }
      draw(cfg.size !== lastSize);
      lastSize = cfg.size;
    }, () => {
      preview.remove();
      this.panels.close();
      done(start, area());
    }, () => drawMode());
    // ✏️ Oma muoto: napautukset lisäävät kulmapisteitä, ↩️ poistaa viimeisen, ✅ valmis.
    const drawMode = () => {
      poly = [];
      const refresh = () => {
        this.panels.drawArea(poly.length, () => { poly.pop(); refresh(); }, () => {
          if (poly.length < 3) return this.toast('✏️ 3+ 📍', 2500);
          const a = customArea(start, poly);
          if (!a) return this.toast('📐 ≤ 2 km', 3000);
          if (!a.contains(start)) return this.toast('🧍❌ ✏️', 3000);
          cfg.shape = 'custom';
          this.drawCb = null;
          options();
          draw(true);
        }, () => { this.drawCb = null; cfg.shape = cfg.shape === 'custom' ? 'square' : cfg.shape; options(); draw(false); });
        draw(false);
      };
      this.drawCb = (c) => { poly.push(c); refresh(); };
      refresh();
    };
    options();
    draw(true);
    const stop = () => { if (this.panels.id !== 'area' && this.panels.id !== 'draw') { preview.remove(); this.drawCb = null; clearInterval(t); } };
    const t = setInterval(stop, 500);
  }

  /** Oman muodon piirron napautukset. */
  private drawCb: ((c: GeoCoordinate) => void) | null = null;

  /** Paikannimen haku (OpenStreetMap Nominatim): kartta siirtyy paikkaan, josta voi napauttaa tarkan kohdan. */
  private async searchPlace(q: string): Promise<void> {
    q = q.trim();
    if (!q) return;
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=fi&countrycodes=fi&q=${encodeURIComponent(q)}`;
      let r = (await (await fetch(url)).json()) as { lat: string; lon: string }[];
      if (!r.length) r = (await (await fetch(url.replace('&countrycodes=fi', ''))).json()) as { lat: string; lon: string }[];
      if (!r.length) return this.toast('🔍❓');
      this.map.setView([Number(r[0].lat), Number(r[0].lon)], 15);
      this.toast('👆🗺️', 3000);
    } catch (e) {
      console.warn('Paikkahaku epäonnistui', e);
      this.toast('🔍❌');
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
      this.w3d?.setGhost(null, null, false);
      return;
    }
    const p = this.area.toLocal({ lat: latlng.lat, lon: latlng.lng });
    const why = this.gpsProblem() ?? g.whyNotBuild(this.fid, pk.type, p);
    const html = `<div class="cv-ghost ${why ? 'bad' : 'ok'}"><b>${BUILDINGS[pk.type].icon}</b><i>${why ? escapeHtml(why) : '✅'}</i></div>`;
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
    if (was?.kind === 'castle' && this.game?.s.phase === 'setup') this.panels.setup(this.soloCfg);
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
    g.command(this.fid, order, who);
    const icon = who === 'all' ? '👥' : GROUPS[who].icon;
    const what = order.type === 'guard' ? '🚩' : order.type === 'home' ? '🏰' : order.type === 'move' ? '📍' : `⚔️${order.type === 'attack' && order.fid !== undefined ? g.f(order.fid).icon : ''}`;
    this.toast(`${icon} ${what}`, 1800);
    if (this.picking) this.endPick();
    else this.panels.refresh();
    this.drawNow();
  }

  panelChanged(): void {
    this.refreshBar();
    const g = this.game;
    if (g) (this.w3d ?? this.squads).setSquads(g.sprites(this.selection(g)), STEP);
  }

  // ---------- Kartan napautus ----------

  private onMapClick(latlng: L.LatLng): void {
    if (this.drawCb) {
      if (this.panels.id === 'draw') return this.drawCb({ lat: latlng.lat, lon: latlng.lng });
      this.drawCb = null;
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
    for (const b of g.s.buildings) {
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

  // ---------- 3D-näkymä ----------

  /** Vaihtaa kartan ja 3D-näkymän välillä. Valinta muistetaan laitteella. */
  async toggle3D(on = !this.w3d): Promise<void> {
    try { localStorage.setItem(PREF_3D, on ? '1' : '0'); } catch { /* ei tallennusta */ }
    if (!on) {
      this.ghostAt(null);
      this.w3d?.dispose();
      this.w3d = null;
      this.w3dCells = null;
      this.map.getContainer().classList.remove('cv-3d-on');
      this.btn3d.textContent = '🏔️';
      const g = this.game;
      if (g) { this.squads.setSquads(g.sprites(this.selection(g)), STEP); this.pieces.clear(); this.pieces.terrain(g, this.area, this.showTerrain); }
      this.drawNow();
      return;
    }
    if (this.w3d) return;
    this.btn3d.textContent = '⏳';
    let w: World3D;
    try {
      const { World3D } = await import('../view3d/world3d');
      if (this.w3d) return;
      w = new World3D(this.map.getContainer());
    } catch (e) {
      console.warn('3D-näkymä ei käynnistynyt', e);
      this.btn3d.textContent = '🏔️';
      this.toast('🏔️❌');
      return;
    }
    this.w3d = w;
    this.btn3d.textContent = '🗺️';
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

  /** Uusi peli tai maasto: 3D-maasto ajan tasalle, ja 3D päälle, jos se oli viimeksi valittuna. */
  private after3d(): void {
    if (this.w3d) void this.terrain3d(false);
    else if (localStorage.getItem(PREF_3D) === '1' && typeof WebGLRenderingContext !== 'undefined') void this.toggle3D(true);
  }

  private async terrain3d(focus: boolean): Promise<void> {
    const w = this.w3d, a = this.area;
    if (!w || !a) return;
    const grid = this.game?.grid ?? (this.flat ? new Grid(a.sizeMeters, this.flat.cells, this.flat.relief) : null);
    if (!grid) return;
    const key = `${a.center.lat},${a.center.lon},${a.sizeMeters}`;
    if (this.heights?.key !== key) {
      const h = await fetchHeights(a.center, a.sizeMeters).catch((e) => { console.warn('Korkeusmallia ei saatu 3D:hen', e); return null; });
      this.heights = { key, h };
    }
    if (this.w3d !== w || this.w3dCells === grid.cells) return;
    this.w3dCells = grid.cells;
    w.setTerrain(grid, this.heights.h);
    w.clearPieces();
    const g = this.game;
    if (g) w.setSquads(g.sprites(this.selection(g)), STEP);
    if (focus || !g) this.recenter();
    this.drawNow();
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
    const parts = [`${TERRAIN_ICONS[t.name] ?? ''}${lvl ? ['', '⛰️', '🏔️'][lvl] : ''}`, speed === 0 ? '⛔' : speed < 0.8 ? '🐢' : speed > 1.1 ? '🐇' : '🚶'];
    const def = t.def + lvl;
    if (def) parts.push(`🛡️${def > 0 ? '+' : ''}${def}`);
    if (y.hammers) parts.push(`🔨${y.hammers.toFixed(1)}`);
    if (y.food) parts.push(`🌾${y.food.toFixed(1)}`);
    if (g.s.phase !== 'setup' && this.fid >= 0) parts.push(`📏${Math.round(Math.hypot(p.x - g.f(this.fid).commander.x, p.y - g.f(this.fid).commander.y))} m`);
    this.toast(parts.join(' '), 2200);
  }

  // ---------- Alarivi ----------

  private buildBar(): void {
    const btn = (key: string, icon: string, tip: string, on: () => void, cls = '') => {
      const b = h('button', { class: `btn cv-act ${cls}` }, icon);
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
        if (b.textContent !== icon) b.textContent = icon;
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
      const el = h('span', { class: `cv-chip ${cls}` }, h('span', { class: 'i' }, icon), v, r);
      this.tips.attach(el, tip);
      return { el, v, r };
    };
    const f = () => g.f(fid);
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
    const hp = chip('❤️', () => 'Komentajan kunto: kaatuminen = häviö');
    const army = chip('⚔️', () => 'Joukkoja');
    const castle = chip('🏰', () => 'Linnan kunto: menetys = häviö');
    const rivals = h('span', { class: 'cv-rivals' });
    const rivalEls = g.s.factions.filter((x) => x.id !== fid).map((x) => {
      const el = h('span', { class: 'cv-rival' }, x.icon);
      el.style.setProperty('--c', x.color);
      this.tips.attach(el, () => `${x.name} (${RACES[x.race].name})\n⚔️ ${g.army(x.id).length} · 🏰${x.castleLevel} · ⭐${g.level(x.id)}`);
      rivals.append(el);
      return { el, x };
    });
    this.top.replaceChildren(
      h('div', { class: 'cv-top-row' }, gold.el, ham.el, food.el, mana.el, sound),
      h('div', { class: 'cv-top-row' }, lvl.el, fire.el, hp.el, army.el, castle.el, rivals),
    );
    this.top.className = 'cv-top solo';
    const set = (c: { v: HTMLElement; r: HTMLElement }, v: string, r = '') => {
      if (c.v.textContent !== v) c.v.textContent = v;
      if (c.r.textContent !== r) c.r.textContent = r;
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
      set(army, String(g.army(fid).length));
      const c = g.castleOf(fid);
      castle.el.style.display = c ? '' : 'none';
      if (c) {
        set(castle, `${Math.ceil(c.hp)}`);
        castle.el.classList.toggle('low', c.hp < g.maxHpOf(c) * 0.4);
      }
      rivals.style.display = play || g.over ? '' : 'none';
      for (const r of rivalEls) r.el.classList.toggle('out', !r.x.alive);
    };
    this.topUpdate();
  }

  /** 🔊/🔇: äänet päälle tai pois (muistetaan laitteella). */
  private soundButton(): HTMLElement {
    const sound = h('button', { class: 'cv-sound' });
    sound.dataset.k = 'sound';
    const set = () => { sound.textContent = this.sfx.muted ? '🔇' : '🔊'; };
    sound.addEventListener('click', (e) => { e.stopPropagation(); this.sfx.unlock(); this.sfx.muted = !this.sfx.muted; set(); });
    this.tips.attach(sound, () => (this.sfx.muted ? 'Äänet pois' : 'Äänet päällä'));
    set();
    return sound;
  }

  private buildTopBots(): void {
    const g = this.game!;
    const clk = h('span', { class: 'cv-clock' });
    const cards = g.s.factions.map((f) => {
      const vals = { army: h('b'), castle: h('b'), lvl: h('b'), vil: h('b') };
      const el = h('button', { class: 'cv-king' },
        h('span', { class: 'who' }, f.icon),
        h('span', {}, '⚔️', vals.army), h('span', {}, '🏰', vals.castle), h('span', {}, '⭐', vals.lvl), h('span', {}, '🏘️', vals.vil));
      el.style.setProperty('--c', f.color);
      el.dataset.k = `king:${f.id}`;
      el.addEventListener('click', (e) => { e.stopPropagation(); if (this.tips.swallow(el)) return; this.setFollow(this.follow === f.id ? null : f.id); });
      this.tips.attach(el, () => `${f.name} (${RACES[f.race].name}, ${f.style ?? ''})\n💰${Math.floor(f.gold)} 🔨${Math.floor(f.hammers)} 🌾${Math.floor(f.food)} 🔮${Math.floor(f.mana)}\n⚔️ ${f.kills} 💀 ${f.lost} 🚶 ${Math.round(f.walked)} m 🔥 ${Math.round(f.into * 100)} %`);
      return { el, f, vals };
    });
    this.top.replaceChildren(h('div', { class: 'cv-kings' }, ...cards.map((c) => c.el), clk, this.soundButton()));
    this.top.className = 'cv-top bots';
    this.topUpdate = () => {
      clk.textContent = `⏱ ${clock(g.s.time)}`;
      for (const c of cards) {
        const f = c.f;
        c.el.classList.toggle('out', !f.alive);
        c.el.classList.toggle('on', this.follow === f.id);
        c.vals.army.textContent = f.alive ? String(g.army(f.id).length) : '💀';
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

function loadAreaCfg(): AreaCfg {
  try {
    const c = JSON.parse(localStorage.getItem(AREA_KEY) ?? 'null') as AreaCfg | null;
    if (c && AREA_SIZES.includes(c.size) && ['square', 'wide', 'tall', 'round', 'custom'].includes(c.shape) && c.pos >= 0 && c.pos <= 8) return c;
  } catch { /* oletukset */ }
  return { size: 1000, shape: 'square', pos: 4 };
}

/** Alue, jossa aloituspaikka on valitussa kohdassa (kulma, reuna tai keskellä), noin 150 m reunasta. */
export function areaFor(start: GeoCoordinate, cfg: AreaCfg): GameArea {
  const { hx, hy } = shapeHalf(cfg.shape, cfg.size), m = Math.min(150, 0.3 * Math.min(hx, hy));
  const px = (cfg.pos % 3) - 1, py = 1 - Math.floor(cfg.pos / 3);
  let ox = px * (hx - m), oy = py * (hy - m);
  if (cfg.shape === 'round' && px && py) { ox *= Math.SQRT1_2; oy *= Math.SQRT1_2; }
  return new GameArea(fromLocalMeters(start, { x: -ox, y: -oy }), cfg.size, cfg.shape);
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

function loadSolo(): SoloSetup {
  const v = readJson('irl-strategia.asetukset') ?? {};
  return {
    scenario: (v.scenario as string) in SCENARIOS ? (v.scenario as SoloSetup['scenario']) : 'mixed',
    race: RACE_IDS.includes(v.race as SoloSetup['race']) ? (v.race as SoloSetup['race']) : 'human',
    rivals: rivals(v.rivals, 1, 3, [{ race: 'orc', style: 'random' }, { race: 'elf', style: 'random' }]),
  };
}

function loadBots(): BotSetup {
  const v = readJson('irl-strategia.botit.asetukset') ?? {};
  return {
    scenario: (v.scenario as string) in SCENARIOS ? (v.scenario as BotSetup['scenario']) : 'mixed',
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
