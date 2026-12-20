import L from 'leaflet';
import { GameArea } from '../core/gameArea';
import type { GeoCoordinate, Vec2 } from '../core/geo';
import { h } from '../ui/dom';
import { BUILDINGS, costText, FIREBALL, Game, maxHp, newGame, PLAYER_BUILDINGS, PLAYER_UNITS, RULES, TERRAIN_VERSION, UNITS, WARLORD, type Building, type BuildingType, type CampaignState, type Order, type PlayerUnit } from './rules';
import { fetchRelief, RELIEF_INFO } from './relief';
import { SCENARIOS, SITES, type ScenarioId, type Site } from './scenario';
import { CELL, Grid, TERRAIN } from './terrain';
import { fetchTerrain } from './vectorTiles';

const STEP = 0.25;
const ORDER_TEXT: Record<Order['type'], string> = { guard: 'suojaavat sinua', home: 'puolustavat linnaa', attack: 'hyökkäävät örkkien kimppuun', move: 'pitävät valittua paikkaa' };

/**
 * Yksinpeli: yhdistää säännöt (rules.ts) karttaan ja nappeihin.
 * Peli etenee vain, kun sivu on näkyvissä, ja tallentuu laitteelle, joten sitä voi jatkaa.
 */
export class CampaignView {
  private game: Game | null = null;
  private area: GameArea | null = null;
  private accuracy = Infinity;
  private hasFix = false;
  private loading = 0;
  private last = 0;
  private owed = 0;
  private sinceSave = 0;
  private sinceDraw = 1;
  private panel: 'none' | 'spot' | 'army' | 'build' | 'pick' | 'end' | 'error' = 'none';
  /** Odottaa napautusta kartalle: rakennuksen tai joukkojen paikka. */
  private pick: ((p: Vec2) => void) | null = null;
  private who: PlayerUnit | 'all' = 'all';
  private endShown = false;
  private showTerrain = false;
  private scenario: ScenarioId = 'mixed';

  private readonly layer = L.layerGroup();
  private readonly shotLayer = L.layerGroup();
  private readonly canvas = L.canvas();
  private readonly markers = new Map<number, L.Marker>();
  private readonly range = L.circle([0, 0], { radius: 60, color: '#ffd91a', weight: 2, dashArray: '6 6', fill: false, interactive: false });
  private readonly spot = L.circleMarker([0, 0], { radius: 11, color: '#fff', weight: 3, fillColor: '#ffd91a', fillOpacity: 0.6, interactive: false });
  private readonly flags = new Map<string, L.Marker>();
  private readonly siteMarkers = new Map<number, L.Marker>();
  private overlay: L.ImageOverlay | null = null;

  private readonly stats = h('div', { class: 'stats hidden' });
  private readonly sheet = h('div', { class: 'sheet hidden' });

  constructor(
    private readonly map: L.Map,
    root: HTMLElement,
    private readonly toast: (text: string, ms?: number) => void,
    private readonly saveKey: string
  ) {
    root.append(this.stats, this.sheet);
    this.layer.addTo(map);
    this.shotLayer.addTo(map);
    this.range.addTo(this.layer);
    map.on('click', (e: L.LeafletMouseEvent) => this.select({ lat: e.latlng.lat, lon: e.latlng.lng }));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.save();
      else void this.keepAwake();
    });
    window.addEventListener('pagehide', () => this.save());
    void this.keepAwake();
  }

  // ---------- Alue ja maasto ----------

  /** Jatkaa tallennettua peliä, jos se on samalla alueella. Muuten luetaan maasto ja aloitetaan alusta. */
  async setArea(area: GameArea): Promise<void> {
    this.area = area;
    const ticket = ++this.loading;
    this.clearGame();
    const saved = load(this.saveKey);
    if (saved && saved.center.lat === area.center.lat && saved.center.lon === area.center.lon && saved.size === area.sizeMeters) {
      if (saved.terrain !== TERRAIN_VERSION) {
        this.showText('Päivitetään maastoa…');
        try {
          const [grid, relief] = await Promise.all([fetchTerrain(area.center, area.sizeMeters), fetchRelief(area.center, area.sizeMeters)]);
          saved.cells = grid.cells.join('');
          saved.relief = relief.join('');
          saved.terrain = TERRAIN_VERSION;
        } catch (e) {
          console.warn('Maaston päivitys epäonnistui, jatketaan vanhalla', e);
        }
        if (ticket !== this.loading) return;
      }
      this.begin(new Game(saved));
      if (saved.phase === 'play') this.toast('Peli jatkuu siitä, mihin jäit');
      return;
    }
    this.showText('Luetaan maastoa kartasta…');
    try {
      const [grid, relief] = await Promise.all([fetchTerrain(area.center, area.sizeMeters), fetchRelief(area.center, area.sizeMeters)]);
      if (ticket !== this.loading) return;
      this.begin(new Game(newGame(area.center, area.sizeMeters, grid.cells, relief, this.scenario)));
      const top = grid.shares().slice(0, 4).map((s) => `${s.name} ${Math.round(s.share * 100)} %`);
      const hills = relief.filter((r) => r > 0).length / Math.max(1, relief.length);
      if (hills > 0.01) top.push(`kukkuloita ${Math.round(hills * 100)} %`);
      this.toast(`Maasto: ${top.join(', ')}. Aloita perustamalla linna.`, 7000);
    } catch (e) {
      if (ticket !== this.loading) return;
      console.warn('Maaston haku epäonnistui', e);
      this.panel = 'error';
      this.fill(
        h('b', {}, 'Maastotietoja ei saatu'),
        h('p', {}, 'Karttapalvelin ei vastannut. Yritä uudelleen hetken päästä, tai pelaa alueella, jossa kaikki on avomaata.'),
        this.button('Yritä uudelleen', null, () => void this.setArea(area), true),
        this.button('Pelaa ilman maastoa', null, () => {
          this.close();
          this.begin(new Game(newGame(area.center, area.sizeMeters, new Grid(area.sizeMeters).cells)));
        })
      );
    }
  }

  private begin(game: Game): void {
    this.game = game;
    this.endShown = false;
    this.owed = 0;
    this.close();
    this.drawTerrain();
    this.save();
    if (game.s.phase === 'setup') this.openBuild();
  }

  private clearGame(): void {
    this.game = null;
    for (const m of this.markers.values()) m.remove();
    this.markers.clear();
    this.shotLayer.clearLayers();
    for (const m of this.flags.values()) m.remove();
    this.flags.clear();
    for (const m of this.siteMarkers.values()) m.remove();
    this.siteMarkers.clear();
    this.overlay?.remove();
    this.overlay = null;
    this.stats.classList.add('hidden');
    this.close();
  }

  /** Uusi peli samalla alueella: maasto säilyy, skenaario valitaan uudelleen ennen linnan perustamista. */
  newGame(): void {
    if (!this.game) return this.toast('Peli ei ole vielä alkanut');
    this.restart();
  }

  private restart(): void {
    const g = this.game;
    if (!g) return;
    const { center, size } = g.s, cells = g.grid.cells;
    this.clearGame();
    this.begin(new Game(newGame(center, size, cells, g.grid.relief, this.scenario)));
    this.toast('Uusi peli: valitse skenaario ja perusta linna', 4000);
  }

  toggleTerrain(): void {
    this.showTerrain = !this.showTerrain;
    this.drawTerrain();
  }

  private drawTerrain(): void {
    this.overlay?.remove();
    this.overlay = null;
    const grid = this.game?.grid;
    if (!this.showTerrain || !grid || !this.area) return;
    const c = document.createElement('canvas');
    c.width = c.height = grid.n;
    const ctx = c.getContext('2d')!, img = ctx.createImageData(grid.n, grid.n);
    grid.cells.forEach((type, i) => {
      const o = ((grid.n - 1 - Math.floor(i / grid.n)) * grid.n + (i % grid.n)) * 4;   // kuvassa pohjoinen on ylhäällä
      const shade = [1, 0.78, 0.55][grid.relief[i]];   // kukkulat ja vuoret tummempina
      img.data.set([...TERRAIN[type].color.map((v) => v * shade), 255], o);
    });
    ctx.putImageData(img, 0, 0);
    const half = (grid.n * CELL) / 2;
    const sw = this.area.toGeo({ x: -half, y: -half }), ne = this.area.toGeo({ x: half, y: half });
    this.overlay = L.imageOverlay(c.toDataURL(), [[sw.lat, sw.lon], [ne.lat, ne.lon]], { opacity: 0.55, className: 'terrain' }).addTo(this.map);
  }

  // ---------- Pelin kulku ----------

  update(pos: GeoCoordinate | null, accuracy: number): void {
    const now = performance.now(), dt = Math.min(1, (now - this.last) / 1000);   // taustalla ollut aika jätetään väliin
    this.last = now;
    const g = this.game;
    if (!g || !this.area) return;
    if (pos) {
      this.hasFix = true;
      this.accuracy = accuracy;
      g.moveCommander(this.area.toLocal(pos));
    }
    this.owed += dt;
    while (this.owed >= STEP) {
      this.owed -= STEP;
      g.tick(STEP);
      this.drawShots(g);
    }
    for (const text of g.events.splice(0)) this.toast(text, 4000);
    this.sinceDraw += dt;
    if (this.sinceDraw >= 0.2) {
      this.sinceDraw = 0;
      this.draw(g);
    }
    this.sinceSave += dt;
    if (this.sinceSave >= 5) this.save();
    if (g.over && !this.endShown) {
      this.endShown = true;
      this.save();
      this.showEnd(g);
    }
  }

  private save(): void {
    this.sinceSave = 0;
    if (!this.game) return;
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

  // ---------- Piirto ----------

  private ll(p: Vec2): L.LatLngTuple {
    const c = this.area!.toGeo(p);
    return [c.lat, c.lon];
  }

  private draw(g: Game): void {
    const s = g.s, seen = new Set<number>();
    for (const b of s.buildings) {
      const d = BUILDINGS[b.type];
      this.piece(b.id, b, b.left > 0 ? '🏗️' : d.icon, b.hp / g.maxHpOf(b), `building side${b.side}`, 46, d.name);
      seen.add(b.id);
    }
    for (const u of s.units) {
      this.piece(u.id, u, UNITS[u.type].icon, u.hp / maxHp(u.type), `unit side${u.side}${u.guard !== undefined ? ' lair' : ''}`, 26);
      seen.add(u.id);
    }
    if (!s.warlord.down) {
      this.piece(-1, s.warlord, WARLORD.icon, s.warlord.hp / WARLORD.hp, 'warlord side1', 42, WARLORD.name);
      seen.add(-1);
    }
    for (const [id, m] of this.markers) {
      if (seen.has(id)) continue;
      m.remove();
      this.markers.delete(id);
    }
    this.range.setLatLng(this.ll(s.commander)).setRadius(g.buildRange);
    this.range.setStyle({ opacity: this.hasFix && !s.commander.down && !g.over ? 0.9 : 0 });
    const spots = new Map<string, { p: Vec2; icons: string }>();
    for (const type of PLAYER_UNITS) {
      const o = s.orders[type];
      if (o.type !== 'move' || !g.army(type).length) continue;
      const key = `${Math.round(o.x)},${Math.round(o.y)}`, flag = spots.get(key) ?? { p: o, icons: '' };
      flag.icons += UNITS[type].icon;
      spots.set(key, flag);
    }
    for (const [key, m] of this.flags) if (!spots.has(key)) { m.remove(); this.flags.delete(key); }
    for (const [key, { p }] of spots) {
      if (this.flags.has(key)) continue;
      this.flags.set(key, L.marker(this.ll(p), { icon: L.divIcon({ className: 'piece flag', html: '<span>🚩</span>', iconSize: [30, 30] }), interactive: false }).addTo(this.layer));
    }

    this.drawSites(g);
    const w = s.warlord, alarm = s.phase !== 'play' ? '' : w.down ? ` · ${WARLORD.icon} poissa ${clock(w.back - s.time)}` : w.force > 0 ? ` · ${WARLORD.icon} hyökkää!` : '';
    const castle = g.castle ? `🏰 ${Math.ceil(g.castle.hp)} · ` : '';
    const y = g.gathering, rate = (v: number) => (s.phase === 'play' ? ` (+${Math.round(v * 60)}/min)` : '');
    this.stats.textContent = `💰 ${Math.floor(s.gold)}${rate(g.income)} · 🔨 ${Math.floor(s.hammers)}${rate(y.hammers)} · 🌾 ${Math.floor(s.food)}${rate(y.food)} · 🔮 ${Math.floor(s.mana)} · ${castle}${s.commander.down ? '☠️' : `❤️ ${Math.ceil(s.commander.hp)}`} · ⚔️ ${g.army().length}${alarm}`;
    this.stats.classList.toggle('alarm', s.phase === 'play' && w.force > 0);
    this.stats.classList.remove('hidden');
    for (const r of this.refreshers) r();
  }

  private drawSites(g: Game): void {
    for (const site of g.s.sites) {
      let m = this.siteMarkers.get(site.id);
      if (!m) {
        m = L.marker(this.ll(site), { icon: L.divIcon({ className: 'piece site', html: `<span>${SITES[site.kind].icon}</span><em>${SITES[site.kind].name}</em>`, iconSize: [34, 34] }), interactive: false }).addTo(this.layer);
        this.siteMarkers.set(site.id, m);
      }
      const el = m.getElement();
      if (!el) continue;
      el.classList.toggle('mine', site.owner === 0);
      el.classList.toggle('theirs', site.owner === 1);
      el.classList.toggle('taken', !!site.taken);
    }
  }

  private piece(id: number, p: Vec2, icon: string, hp: number, cls: string, size: number, name = ''): void {
    let m = this.markers.get(id);
    if (!m) {
      m = L.marker(this.ll(p), {
        icon: L.divIcon({ className: `piece ${cls}`, html: `<span></span><i><b></b></i>${name ? `<em>${name}</em>` : ''}`, iconSize: [size, size] }),
        interactive: false,
      }).addTo(this.layer);
      this.markers.set(id, m);
    }
    m.setLatLng(this.ll(p));
    const el = m.getElement();
    if (!el) return;
    const span = el.querySelector('span')!, bar = el.querySelector('i')!;
    if (span.textContent !== icon) span.textContent = icon;
    bar.style.visibility = hp < 0.99 ? 'visible' : 'hidden';
    bar.querySelector('b')!.style.width = `${Math.max(0, hp * 100)}%`;
  }

  private drawShots(g: Game): void {
    this.shotLayer.clearLayers();
    for (const s of g.shots.slice(0, 60)) {
      L.polyline([this.ll(s.a), this.ll(s.b)], { renderer: this.canvas, color: s.magic ? '#c77dff' : s.side === 0 ? '#ffe14d' : '#ff4b3e', weight: s.magic ? 4 : 2, opacity: 0.8, interactive: false }).addTo(this.shotLayer);
    }
  }

  // ---------- Paneelit ----------

  private refreshers: (() => void)[] = [];

  private fill(...children: (Node | string)[]): void {
    this.sheet.replaceChildren(...children);
    this.sheet.classList.remove('hidden');
  }

  private showText(text: string): void {
    this.fill(h('b', {}, text));
  }

  private close(): void {
    this.panel = 'none';
    this.pick = null;
    this.refreshers = [];
    this.spot.remove();
    this.sheet.classList.add('hidden');
  }

  /** why palauttaa syyn, miksi nappi ei ole käytettävissä. Syy näkyy napissa ja päivittyy pelin edetessä. */
  private button(text: string, why: (() => string | null) | null, action: () => void, primary = false): HTMLElement {
    const note = h('small', {});
    const b = h('button', { class: `menu-item${primary ? ' go' : ''}`, onclick: action }, text, note);
    if (why) {
      const refresh = () => {
        const reason = why();
        b.disabled = !!reason;
        note.textContent = reason ?? '';
      };
      refresh();
      this.refreshers.push(refresh);
    }
    return b;
  }

  private closeButton(): HTMLElement {
    return h('button', { class: 'close', title: 'Sulje', onclick: () => this.close() }, '✕');
  }

  private report(error: string | null, ok: string): void {
    this.toast(error ?? ok, 2500);
  }

  private select(c: GeoCoordinate): void {
    const g = this.game;
    if (!g || !this.area || this.panel === 'end' || this.panel === 'error') return;
    const p = this.area.toLocal(c);
    if (!g.grid.inside(p)) return this.pick ? this.toast('Paikka on pelialueen ulkopuolella', 2500) : this.close();
    if (this.pick) return this.pick(p);
    this.close();
    const hit = g.s.buildings.filter((b) => Math.hypot(b.x - p.x, b.y - p.y) < 18).sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0];
    const site = hit ? undefined : g.s.sites.find((x) => Math.hypot(x.x - p.x, x.y - p.y) < 20);
    this.panel = 'spot';
    this.mark(hit ?? site ?? p);
    const title = h('b', {}, ''), text = h('p', {}, '');
    this.refreshers.push(() => {
      if (hit) [title.textContent, text.textContent] = this.describe(g, hit);
      else if (site) [title.textContent, text.textContent] = describeSite(g, site);
      else {
        const info = g.grid.info(p), level = RELIEF_INFO[g.grid.level(p)], speed = g.grid.speedAt(g.grid.index(p));
        const name = [info.name, level.name].filter(Boolean).join(', ');
        title.textContent = `${name[0].toUpperCase()}${name.slice(1)} · ${Math.round(Math.hypot(p.x - g.s.commander.x, p.y - g.s.commander.y))} m sinusta`;
        const y = g.cellYield(p), gives = [y.hammers ? `🔨 ${y.hammers.toFixed(1)}` : '', y.food ? `🌾 ${y.food.toFixed(1)}` : ''].filter(Boolean).join(' ');
        const def = info.def + level.def;
        text.textContent = (speed === 0 ? 'Joukot eivät pääse tästä.' : `Joukot kulkevat tässä ${speed > 1 ? 'nopeasti' : speed < 1 ? 'hitaasti' : 'normaalisti'}.`)
          + (def ? ` Puolustus ${def > 0 ? '+' : ''}${def}.` : '') + (gives ? ` Keruualueella ${gives} / min.` : '');
      }
    });
    const here = { x: (hit ?? p).x, y: (hit ?? p).y };
    const items: HTMLElement[] = [];
    if (g.castle) {
      items.push(this.button(hit?.side === 1 ? '⚔️ Hyökätkää tähän' : '🚩 Joukot tänne', () => this.noArmy(g), () => this.order(g, { type: 'move', ...here }, 'all'), true));
    }
    if (!hit) items.push(this.button(g.castle ? '🔨 Rakenna tähän…' : '🏰 Perusta linna tähän', null, () => (g.castle ? this.openBuild(p) : this.place(g, 'castle', p)), !g.castle));
    this.fill(this.closeButton(), title, text, ...items);
    for (const r of this.refreshers) r();
  }

  private describe(g: Game, b: Building): [string, string] {
    const d = BUILDINGS[b.type], title = `${d.icon} ${d.name} · kunto ${Math.max(0, Math.ceil(b.hp))}/${this.game!.maxHpOf(b)}`;
    if (!g.s.buildings.includes(b)) return [`${d.icon} ${d.name}`, 'Tuhoutunut'];
    if (b.left > 0) return [title, `Valmistuu ${clock(b.left)} päästä`];
    if (!d.unit) return [title, d.info[0].toUpperCase() + d.info.slice(1)];
    const n = g.producedBy(b);
    const u = UNITS[d.unit], next = b.train >= d.every! && !g.canAfford(u.cost) ? `, odottaa: ${costText(u.cost)}` : `, seuraava ${clock(d.every! - b.train)} päästä`;
    return [title, `${u.plural} ${n}/${d.cap}${n < d.cap! ? next : ', täynnä: uusi syntyy, kun joku kaatuu'} · hinta ${costText(u.cost)}`];
  }

  private mark(p: Vec2): void {
    this.spot.setLatLng(this.ll(p)).addTo(this.layer);
  }

  private noArmy(g: Game): string | null {
    return g.army().length ? null : 'Sinulla ei ole vielä joukkoja. Rakenna ensin esimerkiksi kasarmi.';
  }

  // ---------- Rakentaminen ----------

  /** Rakennusvalikko. Jos paikka on jo valittu, valinta rakentaa heti, muuten paikka kysytään kartalta. */
  openBuild(at?: Vec2): void {
    const g = this.game;
    if (!g) return this.toast('Peli ei ole vielä alkanut');
    if (this.panel === 'end') return;
    if (this.panel === 'build' && !at && g.castle) return this.close();
    this.close();
    this.panel = 'build';
    if (at) this.mark(at);
    const choose = (type: BuildingType) => (at ? this.place(g, type, at) : this.askPlace(g, type));
    if (!g.castle) {
      const chips = h('div', { class: 'chips' }), about = h('p', {}, '');
      for (const id of Object.keys(SCENARIOS) as ScenarioId[]) {
        const chip = h('button', { class: 'chip', onclick: () => { this.scenario = g.s.scenario = id; for (const r of this.refreshers) r(); } }, SCENARIOS[id].name);
        this.refreshers.push(() => chip.classList.toggle('on', g.s.scenario === id));
        chips.append(chip);
      }
      this.refreshers.push(() => { about.textContent = `Skenaario: ${SCENARIOS[g.s.scenario].info}. Kohteet ilmestyvät sinun ja örkkien väliin.`; });
      this.fill(
        h('b', {}, '🏰 Perusta linnasi'),
        h('p', {}, 'Linna kerää ruokaa pelloilta ja vedestä sekä hakkuja metsistä, kukkuloilta ja vuorilta. Niillä rakennat kasarmeja, jotka tuottavat joukkoja. Voitat, kun örkkilinnake tai Gorak kaatuu.'),
        chips, about,
        this.button('Perusta linna tähän, missä seison', () => this.gpsProblem(), () => this.placeHere(g, 'castle'), true),
        this.button('Valitse paikka kartalta', () => this.gpsProblem(), () => this.askPlace(g, 'castle'))
      );
      for (const r of this.refreshers) r();
      return;
    }
    const items = PLAYER_BUILDINGS.map((type) => {
      const d = BUILDINGS[type];
      const note = d.unit ? ` (${d.every} s välein, enintään ${d.cap})` : '';
      return this.button(`${d.icon} ${d.name} · ${costText(d.cost)} – ${d.info}${note}`, () => {
        if (at) return this.gpsProblem() ?? g.whyNotBuild(type, at);
        return g.s.commander.down ? 'Komentaja on kaatunut.' : g.missing(d.cost);
      }, () => choose(type), true);
    });
    const upgrade = this.button('', () => g.whyNotUpgrade(), () => this.report(g.upgradeRange(), `Käskysi kantaa nyt ${g.buildRange} m`));
    const label = upgrade.firstChild!;
    this.refreshers.push(() => {
      const cost = RULES.rangeCost[g.s.rangeLevel];
      label.textContent = cost === undefined ? `📯 Käskyn kantama ${g.buildRange} m` : `📯 Rakenna kauempaa: ${g.buildRange} → ${RULES.buildRange[g.s.rangeLevel + 1]} m · ${costText(cost)}`;
    });
    this.fill(this.closeButton(), h('b', {}, '🔨 Mitä rakennetaan?'), ...items, upgrade);
    for (const r of this.refreshers) r();
  }

  private askPlace(g: Game, type: BuildingType): void {
    const d = BUILDINGS[type];
    this.close();
    this.panel = 'pick';
    this.pick = (p) => this.place(g, type, p);
    this.fill(
      this.closeButton(),
      h('b', {}, `${d.icon} ${d.name}`),
      h('p', {}, 'Napauta karttaa keltaisen ympyrän sisältä.'),
      this.button('Rakenna tähän, missä seison', () => this.gpsProblem(), () => this.placeHere(g, type), true)
    );
  }

  private place(g: Game, type: BuildingType, p: Vec2): void {
    const error = this.gpsProblem() ?? g.build(type, p);
    if (error) return this.toast(error, 3000);
    this.close();
    this.toast(`${BUILDINGS[type].name}: rakentaminen aloitettu`, 2500);
  }

  /** Komentajan kohdalle tai lähimpään vapaaseen kohtaan sen vieressä. */
  private placeHere(g: Game, type: BuildingType): void {
    const c = g.s.commander;
    for (const d of [0, 12, 25, 38, 50]) {
      for (let k = 0; k < (d ? 12 : 1); k++) {
        const p = { x: c.x + Math.cos((k * Math.PI) / 6) * d, y: c.y + Math.sin((k * Math.PI) / 6) * d };
        if (!g.whyNotBuild(type, p)) return this.place(g, type, p);
      }
    }
    this.place(g, type, { x: c.x, y: c.y });
  }

  private gpsProblem(): string | null {
    if (!this.hasFix) return 'Sijaintia ei ole vielä';
    return this.accuracy > 50 ? `Sijainti liian epätarkka (±${Math.round(this.accuracy)} m)` : null;
  }

  // ---------- Joukkojen käskyt ----------

  private order(g: Game, order: Order, who: PlayerUnit | 'all'): void {
    g.command(order, who);
    this.close();
    const name = who === 'all' ? 'Joukot' : UNITS[who].plural;
    this.toast(`${name}: ${order.type === 'move' ? 'matkalla valittuun paikkaan' : ORDER_TEXT[order.type]}`, 2500);
  }

  openArmy(): void {
    const g = this.game;
    if (!g) return this.toast('Peli ei ole vielä alkanut');
    if (this.panel === 'army') return this.close();
    if (this.panel === 'end') return;
    this.close();
    this.panel = 'army';
    const chips = h('div', { class: 'chips' });
    for (const who of ['all', ...PLAYER_UNITS] as const) {
      const chip = h('button', { class: 'chip', onclick: () => { this.who = who; for (const r of this.refreshers) r(); } });
      this.refreshers.push(() => {
        const n = who === 'all' ? g.army().length : g.army(who).length;
        chip.textContent = who === 'all' ? `Kaikki ${n}` : `${UNITS[who].icon} ${n}`;
        chip.classList.toggle('on', this.who === who);
      });
      chips.append(chip);
    }
    const title = h('b', {}, ''), now = h('p', {}, '');
    this.refreshers.push(() => {
      title.textContent = this.who === 'all' ? '⚔️ Käske kaikkia joukkoja' : `${UNITS[this.who].icon} Käske: ${UNITS[this.who].plural.toLowerCase()}`;
      const kinds = this.who === 'all' ? PLAYER_UNITS.filter((t) => g.army(t).length) : [this.who];
      now.textContent = kinds.map((t) => `${UNITS[t].plural} ${ORDER_TEXT[g.s.orders[t].type]}`).join(', ');
    });
    const none = () => (this.who === 'all' || g.army(this.who).length ? this.noArmy(g) : `${UNITS[this.who].plural} puuttuvat vielä`);
    const give = (text: string, order: Order, primary = false) => this.button(text, none, () => this.order(g, order, this.who), primary);
    this.fill(
      this.closeButton(), title, chips, now,
      give('⚔️ Hyökätkää örkkien rakennuksiin', { type: 'attack' }, true),
      this.button('🚩 Menkää paikkaan… (napauta karttaa)', none, () => this.askTarget(g), true),
      give('🛡️ Seuratkaa ja suojatkaa minua', { type: 'guard' }),
      give('🏰 Puolustakaa linnaa', { type: 'home' }),
      this.button(`${FIREBALL.icon} ${FIREBALL.name} · ${FIREBALL.mana} 🔮 (napauta karttaa, ${FIREBALL.range} m)`, () => g.whyNotCast(), () => this.askSpell(g))
    );
    for (const r of this.refreshers) r();
  }

  private askSpell(g: Game): void {
    this.close();
    this.panel = 'pick';
    this.pick = (p) => { const why = g.castFireball(p); if (why) return this.toast(why, 2500); this.close(); };
    this.fill(this.closeButton(), h('b', {}, `${FIREBALL.icon} ${FIREBALL.name}`), h('p', {}, `Napauta vihollisia enintään ${FIREBALL.range} m päästä. Jokainen alueen vihollinen saa yhden taikaiskun.`));
  }

  private askTarget(g: Game): void {
    const who = this.who;
    this.close();
    this.panel = 'pick';
    this.pick = (p) => this.order(g, { type: 'move', ...p }, who);
    this.fill(this.closeButton(), h('b', {}, `🚩 ${who === 'all' ? 'Kaikki joukot' : UNITS[who].plural}`), h('p', {}, 'Napauta karttaa siitä, minne haluat ne.'));
  }

  private showEnd(g: Game): void {
    this.close();
    this.panel = 'end';
    const won = g.s.phase === 'won';
    this.fill(
      h('b', {}, `${won ? '🏆 Voitto!' : '💀 Häviö.'} ${g.s.reason ?? (won ? 'Örkkilinnake on tuhottu.' : 'Linnasi tuhoutui.')}`),
      h('p', {}, `Aika ${clock(g.s.time)}, Gorakin hyökkäyksiä ${g.s.warlord.attacks}, kaadettuja vihollisia ${g.s.kills}.`),
      this.button('Uusi taistelu samalla alueella', null, () => this.restart(), true)
    );
  }
}

function describeSite(g: Game, site: Site): [string, string] {
  const d = SITES[site.kind], owner = site.owner === 0 ? 'sinun' : site.owner === 1 ? 'örkkien' : 'vapaa';
  const guards = g.s.units.filter((u) => u.guard === site.id).length;
  if (site.kind === 'treasure') return [`${d.icon} ${d.name}`, site.taken ? 'Noudettu' : guards ? `Hirviöleiri vartioi (${guards}). Lyö vartijat, sitten komentaja noutaa aarteen.` : d.info];
  return [`${d.icon} ${d.name} · ${owner}`, `${d.info}. ${guards ? `Vartijoita ${guards}. ` : ''}Valtaa rakentamalla viereen tai pitämällä joukkoja paikalla ${RULES.captureTime} s.`];
}

function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function load(key: string): CampaignState | null {
  try {
    const s = JSON.parse(localStorage.getItem(key) ?? 'null') as CampaignState | null;
    const n = s ? Math.round(s.size / CELL) : 0;
    return s && s.v === 2 && typeof s.cells === 'string' && s.cells.length === n * n ? s : null;
  } catch {
    return null;
  }
}
