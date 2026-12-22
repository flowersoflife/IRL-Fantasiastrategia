import { normalizeDegrees } from '../core/geo';
import { askOrientation, attitude } from './attitude';
import { HeadingFilter } from './headingFilter';
import { Storage } from './storage';
import type { HeadingProvider, LocationSample } from './types';
import { YawFuser } from './yawFuser';

type OrientationEventWithCompass = DeviceOrientationEvent & { webkitCompassHeading?: number };

const screenAngle = () => screen.orientation?.angle ?? 0;

/**
 * Suunta selaimen DeviceOrientation-tapahtumista: gyroskooppi antaa liikkeen, kompassi pohjoisen ja kävely GPS:n mukaan
 * korjaa kompassin, joka on selvästi väärässä (YawFuser).
 * - Android/Chrome: 'deviceorientation' (gyroskooppi) ja 'deviceorientationabsolute' (kompassi), suunta kiertomatriisista
 *   (attitude.ts), joten se on oikein myös puhelin pystyssä.
 * - iOS/Safari: webkitCompassHeading (vaatii luvan napautuksesta).
 */
export class DeviceHeadingProvider implements HeadingProvider {
  /** Sama suunta kartalle ja komentajan näkymälle. */
  readonly yaw = new YawFuser();
  private filter = new HeadingFilter();
  private running = false;
  private lastRel = -Infinity;
  private pitch = -90;

  /** Eranto (°): magneettisesta pohjoisesta kartan pohjoiseen. Pääohjelma asettaa sen sijainnista. */
  declination = 0;
  available = false;
  rawHeading = 0;
  statusText = 'Kompassi ei käynnissä';

  constructor() {
    this.yaw.bias = Storage.loadHeadingOffset();
    this.filter.timeConstant = 0.12;   // gyroskooppi on jo tasainen
  }

  get heading(): number {
    return this.filter.value;
  }

  get calibrationOffset(): number {
    return this.yaw.bias;
  }
  set calibrationOffset(v: number) {
    const b = ((v % 360) + 540) % 360 - 180;
    // Komentajan näkymän kohdistus on jo samassa suunnassa: vain talteen, jotta kohdistus pysyy voimassa.
    if (Math.abs(b - this.yaw.bias) > 0.01) this.yaw.setBias(b);
    Storage.saveHeadingOffset(b);
  }

  async requestPermission(): Promise<void> {
    if (!await askOrientation()) this.statusText = 'Kompassin lupa evätty';
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    window.addEventListener('deviceorientation', this.onRelative as EventListener);
    window.addEventListener('deviceorientationabsolute', this.onAbsolute as EventListener);
    this.statusText = 'Odotetaan kompassia (liikuta puhelinta)';
  }

  stop(): void {
    this.running = false;
    window.removeEventListener('deviceorientation', this.onRelative as EventListener);
    window.removeEventListener('deviceorientationabsolute', this.onAbsolute as EventListener);
  }

  /** Uusi sijainti: kun pelaaja kävelee puhelin kädessä edessään, kulkusuunta paljastaa väärän kompassin. Palauttaa true, kun suunta korjattiin. */
  walked(s: LocationSample): boolean {
    if (s.course == null || !Number.isFinite(s.course) || (s.speed ?? 0) < 0.9 || s.accuracy > 20 || this.pitch < -85 || this.pitch > 15) return false;
    if (!this.yaw.course(s.course, s.time)) return false;
    Storage.saveHeadingOffset(this.yaw.bias);
    return true;
  }

  private onRelative = (e: OrientationEventWithCompass) => {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    const t = e.timeStamp / 1000;
    this.lastRel = t;
    this.feed(e, t);
    if (typeof e.webkitCompassHeading === 'number') this.compass(e.webkitCompassHeading + screenAngle(), t);
    else if (e.absolute) this.compass(attitude(e.alpha, e.beta, e.gamma, screenAngle()).heading, t);
    this.publish(t);
  };

  private onAbsolute = (e: OrientationEventWithCompass) => {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    const t = e.timeStamp / 1000;
    // Puhelin ilman gyroskooppia: asentokin tulee kompassista.
    if (t - this.lastRel > 1) this.feed(e, t);
    this.compass(attitude(e.alpha, e.beta, e.gamma, screenAngle()).heading, t);
    this.publish(t);
  };

  private feed(e: DeviceOrientationEvent, t: number): void {
    const a = attitude(e.alpha!, e.beta!, e.gamma!, screenAngle());
    this.pitch = a.pitch;
    this.yaw.relative(a.heading, t);
  }

  private compass(h: number, t: number): void {
    this.rawHeading = normalizeDegrees(h + this.declination);
    this.yaw.absolute(this.rawHeading, t);
  }

  private publish(t: number): void {
    if (!this.yaw.ready) return;
    this.filter.process(this.yaw.heading, t);
    this.available = true;
    this.statusText = this.yaw.aligned ? 'Kompassi päällä, suunta kohdistettu' : 'Kompassi päällä';
  }
}
