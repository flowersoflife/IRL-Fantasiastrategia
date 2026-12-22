import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { GameArea } from '../core/gameArea';
import type { GeoCoordinate } from '../core/geo';
import { TEAM_COLORS, type Tower } from '../game/tower';
import { aerialLayer } from './aerial';
import { fantasyLayer } from './fantasyLayer';
import { TILE_SOURCES, type TileSource } from './tileSources';

const ll = (c: GeoCoordinate): L.LatLngTuple => [c.lat, c.lon];

/**
 * Karttanäkymä Leafletillä: karttatiilet, pelialueen raja (ulkopuoli himmennetty),
 * oma sijainti nuolena + tarkkuusympyrä ja tornit vaikutusalueineen.
 */
export class MapView {
  readonly map: L.Map;
  follow = true;

  private tileLayer: L.GridLayer | null = null;
  private areaLayer = L.layerGroup();
  private towerLayer = L.layerGroup();
  private playerMarker: L.Marker | null = null;
  private accuracyCircle: L.Circle | null = null;
  private arrowEl: HTMLElement | null = null;
  private towerLayers = new Map<string, L.Layer[]>();
  private otherLayer = L.layerGroup();
  private otherMarkers = new Map<string, L.CircleMarker>();
  private longPressCb: ((c: GeoCoordinate, shift: boolean) => void) | null = null;

  constructor(el: HTMLElement) {
    this.map = L.map(el, { zoomControl: false, attributionControl: true }).setView([61.5, 24.5], 6);
    this.map.attributionControl.setPrefix(false);
    this.setTileSource(TILE_SOURCES[0]);
    this.areaLayer.addTo(this.map);
    this.towerLayer.addTo(this.map);
    this.otherLayer.addTo(this.map);
    this.map.on('dragstart', () => (this.follow = false));
    this.map.on('contextmenu', (e: L.LeafletMouseEvent) => this.longPressCb?.({ lat: e.latlng.lat, lon: e.latlng.lng }, !!(e.originalEvent as MouseEvent | undefined)?.shiftKey));
  }

  setTileSource(src: TileSource): void {
    this.tileLayer?.remove();
    const el = this.map.getContainer();
    el.classList.remove('style-parchment', 'style-oldmap', 'style-relief', 'style-drawn');
    if (src.style) el.classList.add(`style-${src.style}`);
    this.tileLayer = src.id === 'fantasia' ? fantasyLayer(src.attribution).addTo(this.map) : src.photo ? aerialLayer(src).addTo(this.map) : L.tileLayer(src.url, {
      subdomains: src.subdomains ?? 'abc',
      attribution: src.attribution,
      maxNativeZoom: src.maxNativeZoom,
      maxZoom: 20,
      crossOrigin: true,
    }).addTo(this.map);
  }

  /** Pitkä painallus / hiiren oikea nappi kartalla. */
  onLongPress(cb: (c: GeoCoordinate, shift: boolean) => void): void {
    this.longPressCb = cb;
  }

  setArea(area: GameArea): void {
    this.areaLayer.clearLayers();
    const world: L.LatLngTuple[] = [[-85, -180], [-85, 180], [85, 180], [85, -180]];
    const hole = area.outline().map(ll);
    // Tuntemattomat maat himmeinä ja alueen reunalla kultainen kehys kuin vanhassa kartassa.
    L.polygon([world, hole], { stroke: false, fillColor: '#2a1809', fillOpacity: 0.58, interactive: false }).addTo(this.areaLayer);
    for (const [color, weight, dashArray] of [['#2e1c12', 11], ['#d9a94e', 7], ['#7a4a1c', 5, '2 14'], ['#fff0bd', 1.5]] as [string, number, string?][]) {
      L.polygon(hole, { color, weight, dashArray, lineCap: 'butt', lineJoin: 'miter', fill: false, interactive: false }).addTo(this.areaLayer);
    }
  }

  fitArea(area: GameArea): void {
    const [sw, ne] = area.bounds();
    this.map.fitBounds([ll(sw), ll(ne)], { padding: [20, 20] });
  }

  setPlayer(pos: GeoCoordinate, heading: number | null, accuracy: number): void {
    if (!this.playerMarker) {
      const icon = L.divIcon({
        className: 'player-icon',
        html: `<div class="player-arrow"><svg viewBox="-30 -30 60 60" width="60" height="60" fill="none" stroke-linejoin="round">
          <circle r="17.5" stroke="#2e1c12" stroke-width="5.5"/><circle r="17.5" stroke="#f0bf4c" stroke-width="3"/><circle r="17.5" stroke="#fff3c4" stroke-width="1" stroke-dasharray="3 6.2"/>
          <path class="tip" d="M0,-29 L8,-15.5 L0,-19 L-8,-15.5 Z" fill="#ffd34d" stroke="#2e1c12" stroke-width="2"/></svg></div>`,
        iconSize: [60, 60],
        iconAnchor: [30, 30],
      });
      this.accuracyCircle = L.circle(ll(pos), { radius: accuracy, color: '#4d99ff', weight: 1, fillOpacity: 0.15, interactive: false }).addTo(this.map);
      this.playerMarker = L.marker(ll(pos), { icon, interactive: false, zIndexOffset: 1000 }).addTo(this.map);
      this.arrowEl = this.playerMarker.getElement()?.querySelector('.player-arrow') ?? null;
      this.map.setView(ll(pos), 17);
    }
    this.playerMarker.setLatLng(ll(pos));
    this.accuracyCircle!.setLatLng(ll(pos)).setRadius(Math.min(accuracy, 200));
    if (this.arrowEl) {
      this.arrowEl.style.transform = `rotate(${heading ?? 0}deg)`;
      this.arrowEl.classList.toggle('no-heading', heading === null);
    }
    if (this.follow) this.map.panTo(ll(pos), { animate: true, duration: 0.5 });
  }

  recenter(): void {
    this.follow = true;
    if (this.playerMarker) this.map.panTo(this.playerMarker.getLatLng());
  }

  setTowers(towers: readonly Tower[], myId: string): void {
    const seen = new Set<string>();
    for (const t of towers) {
      seen.add(t.id);
      if (this.towerLayers.has(t.id)) continue;
      const color = TEAM_COLORS[t.team];
      const area = L.circle(ll(t.pos), { radius: t.radius, color, weight: 2, fillColor: color, fillOpacity: 0.2, interactive: false });
      const icon = L.circleMarker(ll(t.pos), {
        radius: 9,
        color: t.ownerId === myId ? '#fff' : '#222',
        weight: 3,
        fillColor: color,
        fillOpacity: 1,
      }).bindTooltip(`Torni (${t.team === 'red' ? 'punainen' : 'sininen'})`);
      area.addTo(this.towerLayer);
      icon.addTo(this.towerLayer);
      this.towerLayers.set(t.id, [area, icon]);
    }
    for (const [id, layers] of this.towerLayers) {
      if (seen.has(id)) continue;
      layers.forEach((l) => this.towerLayer.removeLayer(l));
      this.towerLayers.delete(id);
    }
  }

  /** Muut pelaajat pieninä joukkueen värisinä pisteinä. */
  setOtherPlayers(players: readonly { id: string; team: Tower['team']; pos: GeoCoordinate }[]): void {
    const seen = new Set<string>();
    for (const p of players) {
      seen.add(p.id);
      let m = this.otherMarkers.get(p.id);
      if (!m) {
        m = L.circleMarker(ll(p.pos), { radius: 7, color: '#fff', weight: 2, fillOpacity: 1 }).bindTooltip('Pelaaja');
        m.addTo(this.otherLayer);
        this.otherMarkers.set(p.id, m);
      }
      m.setLatLng(ll(p.pos)).setStyle({ fillColor: TEAM_COLORS[p.team] });
    }
    for (const [id, m] of this.otherMarkers) {
      if (seen.has(id)) continue;
      this.otherLayer.removeLayer(m);
      this.otherMarkers.delete(id);
    }
  }
}
