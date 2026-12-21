// Näkyvyys 🌫️: tumma sumu kartan päällä, omien näköpisteiden kohdalla kirkkaat reiät pehmeillä reunoilla.
// Kangas on kartan päällä (karttapaneelin yllä, napien alla) eikä ota napautuksia.
import L from 'leaflet';
import type { Vec2 } from '../core/geo';
import type { Eye } from './rules';

export class FogLayer {
  private readonly canvas: HTMLCanvasElement;
  private eyes: Eye[] | null = null;
  private outline: Vec2[] = [];
  private readonly redraw = () => this.draw();

  constructor(private readonly map: L.Map, private readonly ll: (p: Vec2) => L.LatLngTuple) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'cv-fog';
    map.getContainer().appendChild(this.canvas);
    map.on('move zoom resize viewreset', this.redraw);
  }

  /** eyes = null piilottaa sumun. outline = alueen reuna (sumu vain alueen sisällä). */
  set(eyes: Eye[] | null, outline: Vec2[]): void {
    this.eyes = eyes;
    this.outline = outline;
    this.draw();
  }

  private draw(): void {
    const c = this.canvas, size = this.map.getSize(), dpr = Math.min(2, window.devicePixelRatio || 1);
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
    x.fillStyle = 'rgba(28, 22, 16, 0.55)';
    if (this.outline.length >= 3) {
      x.beginPath();
      this.outline.forEach((p, i) => { const q = pt(p); if (i) x.lineTo(q.x, q.y); else x.moveTo(q.x, q.y); });
      x.closePath();
      x.fill();
    } else x.fillRect(0, 0, size.x, size.y);
    // Metriä pikseleinä nykyisellä zoomilla.
    const o = pt({ x: 0, y: 0 }), m = Math.max(0.01, Math.hypot(pt({ x: 100, y: 0 }).x - o.x, pt({ x: 100, y: 0 }).y - o.y) / 100);
    x.globalCompositeOperation = 'destination-out';
    for (const e of this.eyes) {
      const q = pt(e), r = e.r * m;
      if (q.x < -r || q.y < -r || q.x > size.x + r || q.y > size.y + r) continue;
      const grad = x.createRadialGradient(q.x, q.y, r * 0.75, q.x, q.y, r);
      grad.addColorStop(0, 'rgba(0,0,0,1)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = grad;
      x.beginPath();
      x.arc(q.x, q.y, r, 0, Math.PI * 2);
      x.fill();
    }
    x.globalCompositeOperation = 'source-over';
  }

  remove(): void {
    this.map.off('move zoom resize viewreset', this.redraw);
    this.canvas.remove();
  }
}
