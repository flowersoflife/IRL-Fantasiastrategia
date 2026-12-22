// Näkyvyys 🌫️: tumma sumu kartan päällä, omien näköpisteiden kohdalla kirkkaat reiät pehmeillä reunoilla.
// Sumu on pehmeää, joten kangas piirretään puolikkaalla tarkkuudella: raahaus pysyy kevyenä puhelimellakin.
// Kangas on kartan päällä (karttapaneelin yllä, napien alla) eikä ota napautuksia.
import L from 'leaflet';
import type { Vec2 } from '../core/geo';
import type { Eye, SightRing } from './rules';
import { sightEdge, sightWedges, type Sight } from './sight';

/** Kankaan tarkkuus CSS-pikseliä kohden. */
const SCALE = 0.5;
const PUFF = 256;
/** Näköalan maskin tarkkuus (m pikseliä kohden): karkea, jotta reuna pehmenee venytettäessä. */
const MASK = 5;

/** Saumattomasti toistuva pilvikuvio. */
function clouds(): HTMLCanvasElement {
  const t = document.createElement('canvas');
  t.width = t.height = PUFF;
  const c = t.getContext('2d')!;
  c.fillStyle = 'rgb(58, 52, 62)';
  c.fillRect(0, 0, PUFF, PUFF);
  for (let i = 0; i < 90; i++) {
    const a = Math.sin(i * 127.1) * 43758.5, b = Math.sin(i * 311.7) * 24634.6, x = (a - Math.floor(a)) * PUFF, y = (b - Math.floor(b)) * PUFF, r = 18 + (i % 7) * 7;
    for (const dx of [-PUFF, 0, PUFF]) for (const dy of [-PUFF, 0, PUFF]) {
      const g = c.createRadialGradient(x + dx, y + dy - r * 0.2, 0, x + dx, y + dy, r);
      g.addColorStop(0, i % 3 ? 'rgba(150, 142, 152, .26)' : 'rgba(26, 20, 30, .3)');
      g.addColorStop(1, 'rgba(90, 80, 92, 0)');
      c.fillStyle = g;
      c.fillRect(x + dx - r, y + dy - r, 2 * r, 2 * r);
    }
  }
  return t;
}

export class FogLayer {
  private pattern: CanvasPattern | null = null;
  private readonly canvas: HTMLCanvasElement;
  private eyes: Eye[] | null = null;
  private outline: Vec2[] = [];
  private rings: { kind: SightRing['kind']; edge: Vec2[] }[] = [];
  private mask: { of: Sight; canvas: HTMLCanvasElement } | null = null;
  private readonly redraw = () => this.draw();

  constructor(private readonly map: L.Map, private readonly ll: (p: Vec2) => L.LatLngTuple) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'cv-fog';
    map.getContainer().appendChild(this.canvas);
    map.on('move zoom resize viewreset', this.redraw);
  }

  /** eyes = null piilottaa sumun. outline = alueen reuna (sumu vain alueen sisällä). rings = komentajan näkörajat. */
  set(eyes: Eye[] | null, outline: Vec2[], rings: SightRing[] = []): void {
    this.rings = eyes ? rings.map((r) => ({ kind: r.kind, edge: sightEdge(r.sight) })) : [];
    this.eyes = eyes;
    this.outline = outline;
    this.draw();
  }

  private draw(): void {
    const c = this.canvas, size = this.map.getSize(), dpr = SCALE;
    if (!this.eyes) { c.style.display = 'none'; return; }
    c.style.display = '';
    if (c.width !== Math.round(size.x * dpr) || c.height !== Math.round(size.y * dpr)) {
      c.width = Math.round(size.x * dpr); c.height = Math.round(size.y * dpr);
      c.style.width = `${size.x}px`; c.style.height = `${size.y}px`;
    }
    const x = c.getContext('2d');
    if (!x) return;
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.clearRect(0, 0, size.x, size.y);
    const pt = (p: Vec2) => this.map.latLngToContainerPoint(this.ll(p));
    x.globalCompositeOperation = 'source-over';
    // Pilvet kulkevat kartan mukana.
    this.pattern ??= x.createPattern(clouds(), 'repeat');
    const at = this.map.latLngToContainerPoint(this.ll({ x: 0, y: 0 }));
    this.pattern?.setTransform(new DOMMatrix([1.4, 0, 0, 1.4, at.x, at.y]));
    x.globalAlpha = 0.74;
    x.fillStyle = this.pattern ?? 'rgb(58, 52, 62)';
    if (this.outline.length >= 3) {
      x.beginPath();
      this.outline.forEach((p, i) => { const q = pt(p); if (i) x.lineTo(q.x, q.y); else x.moveTo(q.x, q.y); });
      x.closePath();
      x.fill();
    } else x.fillRect(0, 0, size.x, size.y);
    x.globalAlpha = 1;
    // Metriä pikseleinä nykyisellä zoomilla.
    const o = pt({ x: 0, y: 0 }), m = Math.max(0.01, Math.hypot(pt({ x: 100, y: 0 }).x - o.x, pt({ x: 100, y: 0 }).y - o.y) / 100);
    x.globalCompositeOperation = 'destination-out';
    for (const e of this.eyes) {
      const q = pt(e), r = e.r * m;
      if (q.x < -r || q.y < -r || q.x > size.x + r || q.y > size.y + r) continue;
      if (e.sight) { x.drawImage(this.maskOf(e.sight), q.x - r, q.y - r, 2 * r, 2 * r); continue; }
      const grad = x.createRadialGradient(q.x, q.y, r * 0.68, q.x, q.y, r);
      grad.addColorStop(0, 'rgba(0,0,0,1)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = grad;
      x.beginPath();
      x.arc(q.x, q.y, r, 0, Math.PI * 2);
      x.fill();
    }
    x.globalCompositeOperation = 'source-over';
    // 👁️ Näköraja sumun päälle: yhtenäinen = nyt, katkoviiva = toisesta paikasta tai seuraavalla tasolla.
    x.lineJoin = 'round';
    for (const { kind, edge } of this.rings) {
      x.beginPath();
      edge.forEach((p, i) => { const q = pt(p); if (i) x.lineTo(q.x, q.y); else x.moveTo(q.x, q.y); });
      x.closePath();
      if (kind === 'there') { x.fillStyle = 'rgba(255, 255, 255, .16)'; x.fill(); }
      x.setLineDash(kind === 'now' ? [] : kind === 'next' ? [3, 7] : [10, 7]);
      x.lineWidth = kind === 'now' ? 3 : 2.5;
      x.strokeStyle = kind === 'now' ? '#fff' : 'rgba(255, 255, 255, .9)';
      x.stroke();
    }
    x.setLineDash([]);
  }

  /** Näköala pienenä kuvana (piirretään kerran, sitten venytetään kartan mukana). */
  private maskOf(v: Sight): HTMLCanvasElement {
    if (this.mask?.of === v) return this.mask.canvas;
    const canvas = document.createElement('canvas'), n = (canvas.width = canvas.height = Math.ceil((2 * v.r) / MASK)), c = canvas.getContext('2d')!;
    c.beginPath();
    sightWedges(v, (w) => { w.forEach((p, i) => { const px = n / 2 + (p.x - v.x) / MASK, py = n / 2 - (p.y - v.y) / MASK; if (i) c.lineTo(px, py); else c.moveTo(px, py); }); c.closePath(); });
    c.fill();
    this.mask = { of: v, canvas };
    return canvas;
  }

  remove(): void {
    this.map.off('move zoom resize viewreset', this.redraw);
    this.canvas.remove();
  }
}
