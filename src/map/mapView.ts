import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { GameArea } from '../core/gameArea';
import type { GeoCoordinate } from '../core/geo';
import { TEAM_COLORS, type Tower } from '../game/tower';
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
    this.tileLayer = src.id === 'fantasia' ? fantasyLayer(src.attribution).addTo(this.map) : L.tileLayer(src.url, {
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
    const [sw, ne] = area.bounds();
    const world: L.LatLngTuple[] = [[-85, -180], [-85, 180], [85, 180], [85, -180]];
    const hole: L.LatLngTuple[] = [ll(sw), [sw.lat, ne.lon], ll(ne), [ne.lat, sw.lon]];
    L.polygon([world, hole], { stroke: false, fillColor: '#000', fillOpacity: 0.4, interactive: false }).addTo(this.areaLayer);
    L.rectangle([ll(sw), ll(ne)], { color: '#19f2ff', weight: 3, fill: false, interactive: false }).addTo(this.areaLayer);
  }

  fitArea(area: GameArea): void {
    const [sw, ne] = area.bounds();
    this.map.fitBounds([ll(sw), ll(ne)], { padding: [20, 20] });
  }

  setPlayer(pos: GeoCoordinate, heading: number | null, accuracy: number): void {
    if (!this.playerMarker) {
      const icon = L.divIcon({
        className: 'player-icon',
        html: '<div class="player-arrow"><svg viewBox="-12 -12 24 24" width="36" height="36"><path d="M0,-10 L7,8 L0,4 L-7,8 Z" fill="#ffd91a" stroke="#000" stroke-width="1.5" stroke-linejoin="round"/></svg></div>',
        iconSize: [36, 36],
        iconAnchor: [18, 18],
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
