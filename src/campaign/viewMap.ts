// Kartan kiinteät osat: rakennukset (valtakunnan värinen pohja, kunto- tai rakennuspalkki), kohteet,
// alueet (territorio), käskyn kantama ja taian kantama. Joukot piirtää SquadLayer, efektit FxLayer.
import { iconHtml, setText } from '../ui/icons';
import { BUILDING_ICON } from './art';
import L from 'leaflet';
import type { Vec2 } from '../core/geo';
import { buildingArt, siteArt } from './buildingArt';
import { BUILDINGS, MONSTER_COLOR, RULES, type Building, type Eye, type Game, type Order } from './rules';
import { PLACES, placeState, shownPlaces, type Place } from './places';
import { SITES } from './scenario';
import { goalShare } from './victory';
import { CELL, TERRAIN } from './terrain';
import type { GameArea } from '../core/gameArea';

/** Rakennuskuvan leveys pikseleinä zoomilla 17 (kuvat skaalautuvat zoomin mukana, ks. --bz tyyleissä). */
const ART_SIZE: Partial<Record<Building['type'], number>> = { castle: 92, capitol: 72, village: 64, hall: 60, mages: 60, tower: 58 };
/** Rakennuksen jalkapiste kuvan korkeudesta. */
const FOOT = 0.74;
const PANE = 'buildingPane';

interface Piece { m: L.Marker; key: string }

export interface DrawOpts {
  /** Kenen alue ja kantama näytetään (null = kaikkien alueet, ei kantamaa). */
  fid: number | null;
  /** Rakennuksen paikan valinta käynnissä: alue korostetaan. */
  placing: boolean;
  /** Taian kantama (m) komentajan ympärillä, tai 0. */
  spellRange: number;
  /** Näytetäänkö käskyn kantama. */
  showRange: boolean;
  /** Komentajan oma kävelykohde (eri merkki kuin joukkojen 📍), tai null. */
  goal?: Vec2 | null;
  /** Alueet, joilla käsky kuuluu heti (📯, joukkopaneelin ollessa auki). */
  voice?: Eye[];
  /** Reitti kohteeseen kulmapisteinä (puuttuu = suoraan). */
  route?: Vec2[];
  /** Sumu: näytetäänkö rakennus (puuttuu = kaikki). */
  shown?: (b: Building) => boolean;
}

export class MapPieces {
  private readonly layer = L.layerGroup();
  private readonly areas = L.layerGroup();
  private readonly buildings = new Map<number, Piece>();
  private readonly sites = new Map<number, Piece>();
  private readonly places = new Map<number, Piece>();
  private readonly gates = new Map<number, L.Marker>();
  private readonly flags = new Map<string, L.Marker>();
  private areaKey = '';
  private goal: L.Marker | null = null;
  private readonly goalLine = L.polyline([], { color: '#ffd91a', weight: 3, dashArray: '2 8', lineCap: 'round', opacity: 0.95, interactive: false });
  private overlay: L.ImageOverlay | null = null;
  private readonly range = L.circle([0, 0], { radius: 60, color: '#ffd91a', weight: 2, dashArray: '6 6', fill: false, interactive: false });
  private readonly voices = L.layerGroup();
  private voiceKey = '';
  private readonly routes = L.layerGroup();
  private readonly spell = L.circle([0, 0], { radius: 60, color: '#c77dff', weight: 2, dashArray: '2 6', fillColor: '#c77dff', fillOpacity: 0.08, interactive: false });

  constructor(private readonly map: L.Map, private readonly ll: (p: Vec2) => L.LatLngTuple) {
    this.areas.addTo(map);
    // Rakennukset omaan tasoonsa joukkojen (450) alle, jotta isot kuvat eivät peitä taistelua.
    if (!map.getPane(PANE)) {
      const pane = map.createPane(PANE);
      pane.style.zIndex = '445';
      pane.style.pointerEvents = 'none';
    }
    const zoom = () => map.getContainer().style.setProperty('--bz', Math.min(2, Math.max(0.55, 2 ** ((map.getZoom() - 17) * 0.75))).toFixed(3));
    map.on('zoomend', zoom);
    zoom();
    this.voices.addTo(map);
    this.routes.addTo(map);
    this.layer.addTo(map);
  }

  clear(): void {
    this.layer.clearLayers();
    this.areas.clearLayers();
    this.voices.clearLayers();
    this.routes.clearLayers();
    this.voiceKey = '';
    this.buildings.clear();
    this.sites.clear();
    this.places.clear();
    this.gates.clear();
    this.flags.clear();
    this.goal = null;
    this.areaKey = '';
    this.overlay?.remove();
    this.overlay = null;
  }

  draw(g: Game, o: DrawOpts): void {
    const s = g.s, seen = new Set<number>();
    for (const b of s.buildings) {
      if (o.shown && !o.shown(b)) continue;
      seen.add(b.id);
      this.building(g, b);
    }
    for (const [id, p] of this.buildings) if (!seen.has(id)) { p.m.remove(); this.buildings.delete(id); }
    for (const site of s.sites) this.site(g, site);
    this.drawGates(s.waves?.gates ?? []);
    const near = shownPlaces(g, o.fid), ids = new Set(near.map((p) => p.id));
    for (const [id, p] of this.places) if (!ids.has(id)) { p.m.remove(); this.places.delete(id); }
    for (const p of near) this.place(g, p, o.fid);
    this.drawAreas(g, o);
    const f = o.fid !== null ? g.f(o.fid) : null;
    if (f && o.showRange && !f.commander.down && s.phase !== 'over') {
      this.range.setLatLng(this.ll(f.commander)).setRadius(g.buildRange(f.id));
      if (!this.layer.hasLayer(this.range)) this.range.addTo(this.layer);
    } else this.range.remove();
    if (f && o.spellRange > 0) {
      this.spell.setLatLng(this.ll(f.commander)).setRadius(o.spellRange);
      if (!this.layer.hasLayer(this.spell)) this.spell.addTo(this.layer);
    } else this.spell.remove();
    this.drawVoice(g, o);
    this.drawFlags(g, f ? f.orders : null, f ? f.id : null);
    this.drawGoal(f && !f.commander.down ? o.goal ?? null : null, f, o.route);
  }

  /** Aaltojen portaalit: pyörivä violetti pyörre, kunnes aalto on tullut ulos. */
  private drawGates(list: { id: number; x: number; y: number }[]): void {
    for (const q of list) {
      if (this.gates.has(q.id)) continue;
      this.gates.set(q.id, L.marker(this.ll(q), { icon: L.divIcon({ className: 'cv-gate', html: '<i></i><b></b>', iconSize: [64, 64] }), pane: PANE, interactive: false, keyboard: false }).addTo(this.layer));
    }
    for (const [id, m] of this.gates) if (!list.some((q) => q.id === id)) { m.remove(); this.gates.delete(id); }
  }

  /** 📯 Kuuluvuusalueet ja omien viestinviejien reitit joukkojen luo. */
  private drawVoice(g: Game, o: DrawOpts): void {
    const list = o.voice ?? [], key = list.map((v) => `${Math.round(v.x)},${Math.round(v.y)},${v.r}`).join('|');
    if (key !== this.voiceKey) {
      this.voiceKey = key;
      this.voices.clearLayers();
      for (const v of list) L.circle(this.ll(v), { radius: v.r, color: '#4fd1ff', weight: 2, dashArray: '8 6', fillColor: '#4fd1ff', fillOpacity: 0.08, interactive: false }).addTo(this.voices);
    }
    this.routes.clearLayers();
    for (const c of g.s.couriers ?? []) {
      const to = c.side === o.fid ? g.s.units.find((u) => u.id === c.units[0]) : undefined;
      if (to) L.polyline([this.ll(c), this.ll(to)], { color: '#4fd1ff', weight: 2, dashArray: '2 7', opacity: 0.9, interactive: false }).addTo(this.routes);
    }
  }

  /** Komentajan kävelykohde: kruunumerkki ja katkoviiva komentajasta kohteeseen. */
  private drawGoal(p: Vec2 | null, f: Game['s']['factions'][number] | null, route?: Vec2[]): void {
    if (!p || !f) { this.goal?.remove(); this.goal = null; this.goalLine.remove(); return; }
    if (!this.goal) {
      this.goal = L.marker(this.ll(p), {
        icon: L.divIcon({ className: 'cv-goal', html: `<i style="--c:${f.color}"></i><span>${iconHtml('crown', '👑')}</span>`, iconSize: [34, 34] }),
        interactive: false, keyboard: false,
      }).addTo(this.layer);
    } else this.goal.setLatLng(this.ll(p));
    this.goalLine.setLatLngs([f.commander, ...(route ?? [p])].map((q) => this.ll(q)));
    if (!this.layer.hasLayer(this.goalLine)) this.goalLine.addTo(this.layer);
  }

  private building(g: Game, b: Building): void {
    const d = BUILDINGS[b.type], color = b.side >= 0 ? g.f(b.side).color : MONSTER_COLOR;
    const max = g.maxHpOf(b), hp = Math.max(0, b.hp / max), wip = b.left > 0;
    const lvl = b.type === 'castle' ? g.f(b.side).castleLevel : b.lvl;
    const prog = wip ? 1 - b.left / d.time : hp;
    const key = `${Math.round(prog * 40)}|${wip ? 1 : 0}|${lvl}|${hp < 0.995 ? 1 : 0}`;
    let p = this.buildings.get(b.id);
    if (!p) {
      const size = ART_SIZE[b.type] ?? 56;
      const m = L.marker(this.ll(b), {
        icon: L.divIcon({
          className: `cvb cvb-${b.type}`,
          html: `<div class="cvb-in" style="--c:${color}"><div class="cvb-art"></div><span>${iconHtml(BUILDING_ICON[b.type], d.icon)}</span><i><b></b></i><sup></sup></div>`,
          iconSize: [size, size], iconAnchor: [size / 2, size * FOOT],
        }),
        pane: PANE,
        interactive: false,
        keyboard: false,
      }).addTo(this.layer);
      p = { m, key: '' };
      this.buildings.set(b.id, p);
    }
    if (p.key === key) return;
    p.key = key;
    const el = p.m.getElement()?.firstElementChild as HTMLElement | null;
    if (!el) return;
    el.classList.toggle('wip', wip);
    el.style.setProperty('--built', `${Math.round((wip ? 1 - Math.max(0, Math.min(1, prog)) : 0) * 100)}%`);
    const art = buildingArt(b.type, color, lvl);
    if (art && el.dataset.art !== `${lvl}`) {
      el.dataset.art = `${lvl}`;
      el.classList.add('has-art');
      el.style.setProperty('--art', `url(${art})`);
    }
    const bar = el.querySelector('i')!, fill = bar.firstElementChild as HTMLElement;
    bar.style.visibility = wip || hp < 0.995 ? 'visible' : 'hidden';
    fill.style.width = `${Math.round(Math.max(0, Math.min(1, prog)) * 100)}%`;
    fill.style.background = wip ? '#ffd166' : hp > 0.5 ? '#43d15c' : hp > 0.25 ? '#ffb020' : '#ff4b3e';
    el.querySelector('sup')!.textContent = lvl > 1 ? String(lvl) : '';
  }

  private site(g: Game, site: Game['s']['sites'][number]): void {
    const owner = site.owner >= 0 ? g.f(site.owner).color : '';
    const guards = g.s.units.reduce((n, u) => n + (u.guard === site.id ? 1 : 0), 0);
    const tall = site.kind === 'obelisk', share = tall && site.owner >= 0 ? goalShare(g, site.owner) : 0;
    const cap = tall ? owner : site.cap !== undefined && site.hold > 0 && site.cap !== site.owner ? g.f(site.cap).color : '';
    const hold = tall ? Math.round(share * 360) : cap ? Math.round((site.hold / RULES.captureTime) * 360) : 0;
    const key = `${owner}|${guards}|${site.taken ? 1 : 0}|${cap}|${Math.round(hold / (tall ? 6 : 30))}|${site.contested ? 1 : 0}${site.awake ? 1 : 0}`;
    let p = this.sites.get(site.id);
    if (!p) {
      const art = siteArt(site.kind);
      const m = L.marker(this.ll(site), {
        icon: L.divIcon({ className: 'cvs', html: `<div class="cvs-in${tall ? ' obelisk' : ''}${art ? ' has-art' : ''}"${art ? ` style="--art:url(${art})"` : ''}><div class="cvs-art"></div><span>${iconHtml(null, SITES[site.kind].icon)}</span><em></em></div>`, iconSize: tall ? [76, 76] : [48, 48] }),
        pane: PANE,
        interactive: false,
        keyboard: false,
      }).addTo(this.layer);
      p = { m, key: '' };
      this.sites.set(site.id, p);
      if (tall) L.circle(this.ll(site), { radius: RULES.goal.reach, color: '#ffe39a', weight: 2, dashArray: '3 7', fillColor: '#ffe39a', fillOpacity: 0.1, interactive: false }).addTo(this.layer);
    }
    if (p.key === key) return;
    p.key = key;
    const el = p.m.getElement()?.firstElementChild as HTMLElement | null;
    if (!el) return;
    el.style.setProperty('--c', owner || '#d8c59a');
    el.classList.toggle('owned', !!owner);
    el.classList.toggle('taken', !!site.taken);
    el.style.setProperty('--cap', cap || 'transparent');
    el.style.setProperty('--hold', `${hold}deg`);
    el.classList.toggle('asleep', tall && !site.awake);
    setText(el.querySelector('em')!, site.contested ? '⚔️' : tall && !site.awake ? '💤' : guards && !site.taken ? `⚔️${guards}` : '');
  }

  /** Fantasiarakennuksen merkki: omistajan väri, käynnin eteneminen ja himmeä tauon ajan. */
  private place(g: Game, place: Place, fid: number | null): void {
    const { color, share, wait } = placeState(g, fid, place), key = `${color}|${Math.round(share * 12)}|${wait > 0 ? 1 : 0}`;
    let p = this.places.get(place.id);
    if (!p) {
      const m = L.marker(this.ll(place), { icon: L.divIcon({ className: 'cvs', html: `<div class="cvp-in"><span>${iconHtml(place.kind === 'tower' ? 'witch' : null, PLACES[place.kind].icon)}</span></div>`, iconSize: [30, 30] }), pane: PANE, interactive: false, keyboard: false }).addTo(this.layer);
      p = { m, key: '' };
      this.places.set(place.id, p);
    }
    const el = p.m.getElement()?.firstElementChild as HTMLElement | null;
    if (p.key === key || !el) return;
    p.key = key;
    el.style.setProperty('--c', color || '#d8c59a');
    el.style.setProperty('--hold', `${Math.round(share * 360)}deg`);
    el.classList.toggle('taken', wait > 0);
  }

  /** Alue: linnan ja kylien ympärillä, joiden lähelle saa rakentaa. Piirretään uudelleen vain, kun kylät muuttuvat. */
  private drawAreas(g: Game, o: DrawOpts): void {
    const list = g.s.buildings.filter((b) => (b.type === 'castle' || b.type === 'village') && (o.fid === null || b.side === o.fid));
    // Omien kylien rakennusalue (voi rakentaa ilman komentajaa).
    const zones = o.fid === null ? [] : list.map((b) => [b, g.zoneOf(b)] as const).filter(([, r]) => r > 0);
    const key = `${o.placing ? 1 : 0}|` + list.map((b) => b.id).join(',') + '|' + zones.map(([b, r]) => `${b.id}:${r}`).join(',');
    if (key === this.areaKey) return;
    this.areaKey = key;
    this.areas.clearLayers();
    for (const b of list) {
      const color = g.f(b.side).color;
      L.circle(this.ll(b), {
        radius: RULES.territory, color, weight: o.placing ? 2 : 1, opacity: o.placing ? 0.9 : 0.35,
        fillColor: color, fillOpacity: o.placing ? 0.14 : 0.06, interactive: false, dashArray: o.placing ? undefined : '4 6',
      }).addTo(this.areas);
    }
    for (const [b, r] of zones) {
      L.circle(this.ll(b), { radius: r, color: '#fff3c4', weight: o.placing ? 3 : 2, opacity: o.placing ? 0.95 : 0.6, fill: false, interactive: false, dashArray: '2 5' }).addTo(this.areas);
    }
  }

  /** 📍-käskyjen paikat. */
  private drawFlags(g: Game, orders: Record<string, Order> | null, fid: number | null): void {
    const want = new Map<string, Vec2>();
    if (orders) for (const o of Object.values(orders)) if (o.type === 'move') want.set(`${Math.round(o.x)},${Math.round(o.y)}`, o);
    const orbs = new Map<string, Vec2>();
    if (fid !== null) for (const z of g.s.zones) if (z.side === fid && z.kind === 'orb') orbs.set(`${z.kind}:${Math.round(z.x)},${Math.round(z.y)}`, z);
    for (const [k, p] of orbs) want.set(k, p);
    for (const [k, m] of this.flags) if (!want.has(k)) { m.remove(); this.flags.delete(k); }
    for (const [k, p] of want) {
      if (this.flags.has(k)) continue;
      const icon = k.startsWith('orb:') ? '🧿' : '📍', pin = icon === '📍';
      this.flags.set(k, L.marker(this.ll(p), { icon: L.divIcon({ className: pin ? 'cv-flag' : 'cv-flag cv-orb', html: `<span>${iconHtml(null, icon)}</span>`, iconSize: [28, 28], iconAnchor: pin ? [14, 26] : [14, 14] }), interactive: false }).addTo(this.layer));
    }
  }

  /** Maaston väritys (☰ → maasto). */
  terrain(g: Game | null, area: GameArea | null, show: boolean): void {
    this.overlay?.remove();
    this.overlay = null;
    const grid = g?.grid;
    if (!show || !grid || !area) return;
    const c = document.createElement('canvas');
    c.width = c.height = grid.n;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(grid.n, grid.n);
    grid.cells.forEach((type, i) => {
      const o = ((grid.n - 1 - Math.floor(i / grid.n)) * grid.n + (i % grid.n)) * 4;   // kuvassa pohjoinen on ylhäällä
      const shade = [1, 0.78, 0.55][grid.relief[i]];   // kukkulat ja vuoret tummempina
      img.data.set([...TERRAIN[type].color.map((v) => v * shade), 255], o);
    });
    ctx.putImageData(img, 0, 0);
    const half = (grid.n * CELL) / 2;
    const sw = area.toGeo({ x: -half, y: -half }), ne = area.toGeo({ x: half, y: half });
    this.overlay = L.imageOverlay(c.toDataURL(), [[sw.lat, sw.lon], [ne.lat, ne.lon]], { opacity: 0.55, className: 'terrain' }).addTo(this.map);
  }
}
