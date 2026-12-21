import { fromLocalMeters, normalizeDegrees, toLocalMeters, type GeoCoordinate, type Vec2 } from '../core/geo';
import { HeadingFilter } from './headingFilter';
import { GpsKalmanFilter } from './kalman';
import { Storage } from './storage';
import { Emitter, type HeadingProvider, type LocationProvider, type LocationSample } from './types';

/**
 * Simulaatiotila: sijaintia ja suuntaa ohjataan käsin, joten peliä voi testata kävelemättä.
 * Näppäimet (kartan suunnassa): W/↑ pohjoiseen, S/↓ etelään, A/← länteen, D/→ itään, Q/E käänny, Shift juokse.
 * Hiiren oikea painike (puhelimessa pitkä painallus) kävelee komentajan siihen; Shift+oikea siirtää heti.
 * Tuottaa GPS:n kaltaista kohinaa (1 Hz), joka ajetaan samojen suodattimien läpi kuin oikealla laitteella.
 */
export class SimulatedProvider implements LocationProvider, HeadingProvider {
  walkSpeed = 1.4;
  runMultiplier = 5;
  turnSpeed = 90;
  gpsNoise = 8;
  headingNoise = 8;
  applyFilters = true;
  /** GPS-näytteen väli sekunteina (oikea GPS 1 s; tietokonetilassa tiheämpi ja ilman kohinaa, jotta liike on sulavaa). */
  gpsInterval = 1;

  private origin: GeoCoordinate;
  private trueLocal: Vec2 = { x: 0, y: 0 };
  private trueHeading = 0;
  private offset = Storage.loadHeadingOffset();
  private gpsFilter = new GpsKalmanFilter();
  private headingFilter = new HeadingFilter();
  private emitter = new Emitter<LocationSample>();
  private keys = new Set<string>();
  private raf = 0;
  private lastFrame = 0;
  private gpsTimer = 0;
  private headingTimer = 0;
  /** Hiirellä valittu kävelykohde (paikalliset metrit). */
  private target: Vec2 | null = null;
  /** Hiirikävelyn nopeus kävelyyn verrattuna (testaamisen nopeuttamiseksi). */
  clickSpeed = 2.5;
  /** Näytön nappien syöte: {x, y, turn} välillä -1..1. */
  uiInput = { x: 0, y: 0, turn: 0 };

  hasFix = false;
  current: LocationSample | null = null;
  lastRaw: LocationSample | null = null;
  rawHeading = 0;
  available = true;
  readonly statusText = 'Simulaatio';

  constructor(start: GeoCoordinate) {
    this.origin = start;
  }

  get truePosition(): GeoCoordinate {
    return fromLocalMeters(this.origin, this.trueLocal);
  }

  get heading(): number {
    return normalizeDegrees(this.headingFilter.value + this.offset);
  }
  get calibrationOffset(): number {
    return this.offset;
  }
  set calibrationOffset(v: number) {
    this.offset = ((v % 360) + 540) % 360 - 180;
    Storage.saveHeadingOffset(this.offset);
  }

  async requestPermission(): Promise<void> {}

  onChange(cb: (s: LocationSample) => void) {
    return this.emitter.on(cb);
  }

  teleport(p: GeoCoordinate): void {
    this.target = null;
    this.origin = p;
    this.trueLocal = { x: 0, y: 0 };
    this.gpsFilter.reset();
    this.emitGps();
  }

  /** Hiirikävelyn kohde, tai null kun komentaja ei ole matkalla. */
  get walkTarget(): GeoCoordinate | null {
    return this.target ? fromLocalMeters(this.origin, this.target) : null;
  }

  /** Kävele kohti pistettä (hiiren oikea painike / pitkä painallus). */
  walkTo(p: GeoCoordinate): void {
    this.target = toLocalMeters(this.origin, p);
  }

  start(): void {
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKey);
    window.addEventListener('blur', this.onBlur);
    this.emitGps();
    this.emitHeading();
    this.lastFrame = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  stop(): void {
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKey);
    window.removeEventListener('blur', this.onBlur);
    cancelAnimationFrame(this.raf);
  }

  private onKey = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement) return;
    const k = e.key.toLowerCase();
    if (e.type === 'keydown') this.keys.add(k);
    else this.keys.delete(k);
  };

  private onBlur = () => this.keys.clear();

  private tick = (now: number) => {
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    const k = this.keys;

    let mx = this.uiInput.x, my = this.uiInput.y, turn = this.uiInput.turn;
    if (k.has('w') || k.has('arrowup')) my += 1;
    if (k.has('s') || k.has('arrowdown')) my -= 1;
    if (k.has('d') || k.has('arrowright')) mx += 1;
    if (k.has('a') || k.has('arrowleft')) mx -= 1;
    if (k.has('e')) turn += 1;
    if (k.has('q')) turn -= 1;
    const run = k.has('shift');

    this.trueHeading = normalizeDegrees(this.trueHeading + Math.max(-1, Math.min(1, turn)) * this.turnSpeed * dt);
    const len = Math.hypot(mx, my);
    if (len > 0) {
      // Kartan suunnassa (pohjoinen ylös), ja nuoli kääntyy kulkusuuntaan.
      this.target = null;
      const s = (this.walkSpeed * (run ? this.runMultiplier : 1) * dt) / Math.max(1, len);
      this.trueLocal = { x: this.trueLocal.x + mx * s, y: this.trueLocal.y + my * s };
      this.trueHeading = normalizeDegrees((Math.atan2(mx, my) * 180) / Math.PI);
    } else if (this.target) {
      const dx = this.target.x - this.trueLocal.x, dy = this.target.y - this.trueLocal.y, d = Math.hypot(dx, dy);
      const step = this.walkSpeed * (run ? this.runMultiplier : this.clickSpeed) * dt;
      if (d <= step) { this.trueLocal = this.target; this.target = null; }
      else {
        this.trueLocal = { x: this.trueLocal.x + (dx / d) * step, y: this.trueLocal.y + (dy / d) * step };
        this.trueHeading = normalizeDegrees((Math.atan2(dx, dy) * 180) / Math.PI);
      }
    }

    this.gpsTimer += dt;
    if (this.gpsTimer >= this.gpsInterval) {
      this.gpsTimer = 0;
      this.emitGps();
    }
    this.headingTimer += dt;
    if (this.headingTimer >= 0.05) {
      this.headingTimer = 0;
      this.emitHeading();
    }
    this.raf = requestAnimationFrame(this.tick);
  };

  private emitGps(): void {
    const now = performance.now() / 1000;
    const n = this.gpsNoise > 0 ? gauss2(this.gpsNoise * 0.7) : { x: 0, y: 0 };
    const raw = fromLocalMeters(this.origin, { x: this.trueLocal.x + n.x, y: this.trueLocal.y + n.y });
    const acc = Math.max(3, this.gpsNoise * (0.8 + Math.random() * 0.5));
    this.lastRaw = { coord: raw, accuracy: acc, time: now };
    if (this.applyFilters) {
      if (!this.gpsFilter.process(raw, acc, now)) return;
      this.current = { coord: this.gpsFilter.estimate, accuracy: this.gpsFilter.accuracy, time: now };
    } else {
      this.current = this.lastRaw;
    }
    this.hasFix = true;
    this.emitter.emit(this.current);
  }

  private emitHeading(): void {
    const noise = this.headingNoise > 0 ? gauss() * this.headingNoise * 0.5 : 0;
    this.rawHeading = normalizeDegrees(this.trueHeading + noise);
    if (!this.applyFilters) this.headingFilter.reset();
    this.headingFilter.process(this.rawHeading, performance.now() / 1000);
  }
}

function gauss(): number {
  const u1 = 1 - Math.random(), u2 = Math.random();
  return Math.sqrt(-2 * Math.log(u1)) * Math.sin(2 * Math.PI * u2);
}
function gauss2(scale: number): Vec2 {
  return { x: gauss() * scale, y: gauss() * scale };
}
