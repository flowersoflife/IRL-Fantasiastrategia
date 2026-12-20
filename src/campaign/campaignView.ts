import L from 'leaflet';
import { GameArea } from '../core/gameArea';
import type { GeoCoordinate, Vec2 } from '../core/geo';
import { h } from '../ui/dom';
import { BUILDINGS, Game, newGame, RULES, TERRAIN_VERSION, UNITS, type BuildingType, type CampaignState, type UnitType } from './rules';
import { CELL, Grid, TERRAIN } from './terrain';
import { fetchTerrain } from './vectorTiles';

const STEP = 0.25;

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
  private panel: 'none' | 'spot' | 'army' | 'end' | 'error' = 'none';
  private endShown = false;
  private showTerrain = false;

  private readonly layer = L.layerGroup();
  private readonly shotLayer = L.layerGroup();
  private readonly canvas = L.canvas();
  private readonly markers = new Map<number, L.Marker>();
  private readonly range = L.circle([0, 0], { radius: 60, color: '#ffd91a', weight: 2, dashArray: '6 6', fill: false, interactive: false });
  private readonly spot = L.circleMarker([0, 0], { radius: 11, color: '#fff', weight: 3, fillColor: '#ffd91a', fillOpacity: 0.6, interactive: false });
  private readonly rally = L.marker([0, 0], { icon: L.divIcon({ className: 'piece', html: '<span>🚩</span>', iconSize: [30, 30] }), interactive: false });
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
          saved.cells = (await fetchTerrain(area.center, area.sizeMeters)).cells.join('');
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
      const grid = await fetchTerrain(area.center, area.sizeMeters);
      if (ticket !== this.loading) return;
      this.begin(new Game(newGame(area.center, area.sizeMeters, grid.cells)));
      const top = grid.shares().slice(0, 4).map((s) => `${s.name} ${Math.round(s.share * 100)} %`).join(', ');
      this.toast(`Maasto: ${top}. Napauta karttaa läheltäsi ja perusta linna.`, 8000);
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
  }

  private clearGame(): void {
    this.game = null;
    for (const m of this.markers.values()) m.remove();
    this.markers.clear();
    this.shotLayer.clearLayers();
    this.rally.remove();
    this.overlay?.remove();
    this.overlay = null;
    this.stats.classList.add('hidden');
    this.close();
  }

  private restart(): void {
    const g = this.game;
    if (!g) return;
    const { center, size } = g.s, cells = g.grid.cells;
    this.clearGame();
    this.begin(new Game(newGame(center, size, cells)));
    this.toast('Uusi taistelu! Napauta karttaa läheltäsi ja perusta linna.', 5000);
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
      img.data.set([...TERRAIN[type].color, 255], o);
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
      this.piece(b.id, b, b.left > 0 ? '🏗️' : d.icon, b.hp / d.hp, `building side${b.side}`, 44);
      seen.add(b.id);
    }
    for (const u of s.units) {
      this.piece(u.id, u, UNITS[u.type].icon, u.hp / UNITS[u.type].hp, `unit side${u.side}`, 26);
      seen.add(u.id);
    }
    for (const [id, m] of this.markers) {
      if (seen.has(id)) continue;
      m.remove();
      this.markers.delete(id);
    }
    this.range.setLatLng(this.ll(s.commander)).setRadius(g.buildRange);
    this.range.setStyle({ opacity: this.hasFix && !s.commander.down && !g.over ? 0.9 : 0 });
    if (s.order.type === 'move') this.rally.setLatLng(this.ll(s.order)).addTo(this.layer);
    else this.rally.remove();

    const wave = s.phase === 'play' ? ` · 👹 ${s.wave + 1}. aalto ${clock(s.nextWave - s.time)}` : '';
    const castle = g.castle ? `🏰 ${Math.ceil(g.castle.hp)} · ` : '';
    this.stats.textContent = `💰 ${Math.floor(s.gold)} · ${castle}${s.commander.down ? '☠️ linnaan!' : `❤️ ${Math.ceil(s.commander.hp)}`} · ⚔️ ${g.army().length}${wave}`;
    this.stats.classList.remove('hidden');
    for (const r of this.refreshers) r();
  }

  private piece(id: number, p: Vec2, icon: string, hp: number, cls: string, size: number): void {
    let m = this.markers.get(id);
    if (!m) {
      m = L.marker(this.ll(p), {
        icon: L.divIcon({ className: `piece ${cls}`, html: '<span></span><i><b></b></i>', iconSize: [size, size] }),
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
      L.polyline([this.ll(s.a), this.ll(s.b)], { renderer: this.canvas, color: s.side === 0 ? '#ffe14d' : '#ff4b3e', weight: 2, opacity: 0.8, interactive: false }).addTo(this.shotLayer);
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
    this.close();
    if (!g.grid.inside(p)) return;
    this.panel = 'spot';
    this.spot.setLatLng([c.lat, c.lon]).addTo(this.layer);

    const info = g.grid.info(p);
    const pace = info.speed === 0 ? 'ei pääse läpi' : info.speed > 1 ? 'joukot kulkevat nopeasti' : info.speed < 1 ? 'joukot kulkevat hitaasti' : 'joukot kulkevat normaalisti';
    const title = h('b', {}, '');
    this.refreshers.push(() => {
      title.textContent = `${info.name[0].toUpperCase()}${info.name.slice(1)} · ${Math.round(Math.hypot(p.x - g.s.commander.x, p.y - g.s.commander.y))} m sinusta`;
    });
    const build = (type: BuildingType, text: string) => {
      const d = BUILDINGS[type];
      return this.button(`${d.icon} ${d.name}${d.cost ? ` · ${d.cost} 💰` : ''} – ${text}`, () => this.gpsProblem() ?? g.whyNotBuild(type, p), () => {
        const error = g.build(type, p);
        if (!error) this.close();
        this.report(error, `${d.name}: rakentaminen aloitettu`);
      }, true);
    };
    const items = g.castle
      ? [
          build('tower', 'ampuu lähestyviä'),
          build('barracks', 'kouluttaa joukkoja'),
          this.button('🚩 Joukot tänne', () => (g.army().length ? null : 'Sinulla ei ole vielä joukkoja'), () => {
            g.command({ type: 'move', ...p });
            this.close();
            this.toast('Joukot lähtevät matkaan', 2000);
          }),
        ]
      : [build('castle', 'tuottaa kultaa, ja taistelu alkaa')];
    this.fill(this.closeButton(), title, h('p', {}, pace), ...items);
    for (const r of this.refreshers) r();
  }

  private gpsProblem(): string | null {
    if (!this.hasFix) return 'Sijaintia ei ole vielä';
    return this.accuracy > 50 ? `Sijainti liian epätarkka (±${Math.round(this.accuracy)} m)` : null;
  }

  openArmy(): void {
    const g = this.game;
    if (!g) return this.toast('Peli ei ole vielä alkanut');
    if (this.panel === 'army') return this.close();
    if (this.panel === 'end') return;
    this.close();
    this.panel = 'army';
    const title = h('b', {}, '');
    this.refreshers.push(() => {
      const queue = g.s.buildings.reduce((n, b) => n + b.queue.length, 0);
      title.textContent = `Joukot ${g.army().length}/${RULES.maxUnits}${queue ? ` · koulutuksessa ${queue}` : ''}`;
    });
    const train = (type: UnitType, text: string) => this.button(`${UNITS[type].icon} ${UNITS[type].name} · ${UNITS[type].cost} 💰 – ${text}`, () => g.whyNotTrain(type), () => {
      const error = g.train(type);
      if (error) this.toast(error);
    }, true);
    const upgrade = this.button('', () => g.whyNotUpgrade(), () => this.report(g.upgradeRange(), `Käskysi kantaa nyt ${g.buildRange} m`));
    const label = upgrade.firstChild!;
    this.refreshers.push(() => {
      const cost = RULES.rangeCost[g.s.rangeLevel];
      label.textContent = cost === undefined ? `📯 Käskyn kantama ${g.buildRange} m` : `📯 Käskyn kantama ${g.buildRange} → ${RULES.buildRange[g.s.rangeLevel + 1]} m · ${cost} 💰`;
    });
    this.fill(
      this.closeButton(), title,
      train('sword', 'kestävä, lähitaistelu'), train('archer', 'ampuu kaukaa'),
      this.button('🛡️ Suojatkaa minua', () => (g.army().length ? null : 'Sinulla ei ole vielä joukkoja'), () => {
        g.command({ type: 'guard' });
        this.close();
        this.toast('Joukot seuraavat sinua', 2000);
      }),
      upgrade,
      h('p', {}, 'Lähetä joukot muualle napauttamalla karttaa.')
    );
    for (const r of this.refreshers) r();
  }

  private showEnd(g: Game): void {
    this.close();
    this.panel = 'end';
    const won = g.s.phase === 'won';
    this.fill(
      h('b', {}, won ? '🏆 Voitto! Örkkilinnake on tuhottu.' : '💀 Linnasi tuhoutui.'),
      h('p', {}, `Aika ${clock(g.s.time)}, hyökkäysaaltoja ${g.s.wave}, kaadettuja vihollisia ${g.s.kills}.`),
      this.button('Uusi taistelu samalla alueella', null, () => this.restart(), true)
    );
  }
}

function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function load(key: string): CampaignState | null {
  try {
    const s = JSON.parse(localStorage.getItem(key) ?? 'null') as CampaignState | null;
    const n = s ? Math.round(s.size / CELL) : 0;
    return s && s.v === 1 && typeof s.cells === 'string' && s.cells.length === n * n ? s : null;
  } catch {
    return null;
  }
}
