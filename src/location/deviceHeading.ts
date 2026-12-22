import { normalizeDegrees } from '../core/geo';
import { askOrientation } from './attitude';
import { HeadingFilter } from './headingFilter';
import { Orientation } from './orientation';
import { Storage } from './storage';
import type { HeadingProvider, LocationSample } from './types';

/**
 * Kartan suuntanuoli puhelimen antureista: gyroskooppi antaa liikkeen, kompassin keskiarvo pohjoisen ja kävely GPS:n mukaan
 * korjaa kompassin, joka on selvästi väärässä (YawFuser).
 */
export class DeviceHeadingProvider implements HeadingProvider {
  /** Sama asento ja suunta kartalle ja komentajan näkymälle. */
  readonly sensors = new Orientation();
  private filter = new HeadingFilter();
  private started = false;

  available = false;

  constructor() {
    this.sensors.yaw.bias = Storage.loadHeadingOffset();
    this.sensors.onUpdate = (t) => {
      if (!this.sensors.yaw.ready) return;
      // Gyroskooppi on jo tasainen, pelkkä kompassi ei.
      this.filter.timeConstant = this.sensors.gyro ? 0.12 : 0.6;
      this.filter.process(this.sensors.yaw.heading, t);
      this.available = true;
    };
  }

  /** Eranto (°): magneettisesta pohjoisesta kartan pohjoiseen. Pääohjelma asettaa sen sijainnista. */
  set declination(v: number) {
    this.sensors.yaw.declination = v;
  }

  get heading(): number {
    return this.filter.value;
  }
  get rawHeading(): number {
    return normalizeDegrees(this.sensors.raw + this.sensors.yaw.declination);
  }

  get statusText(): string {
    const { yaw, gyro } = this.sensors;
    if (!this.started) return 'ei käynnissä';
    if (!yaw.ready) return 'odotetaan (liikuta puhelinta)';
    return `${gyro ? 'gyroskooppi ja kompassi' : 'pelkkä kompassi, ei gyroskooppia'}, ${yaw.aligned ? 'kohdistettu' : `arvio ±${Math.round(yaw.error)}°`}, ${yaw.views} mittaussuuntaa`;
  }

  get calibrationOffset(): number {
    return this.sensors.yaw.bias;
  }
  set calibrationOffset(v: number) {
    const b = ((v % 360) + 540) % 360 - 180;
    // Komentajan näkymän kohdistus on jo samassa suunnassa: vain talteen, jotta kohdistus pysyy voimassa.
    if (Math.abs(b - this.sensors.yaw.bias) > 0.01) this.sensors.yaw.setBias(b);
    Storage.saveHeadingOffset(b);
  }

  async requestPermission(): Promise<void> {
    await askOrientation();
  }

  start(): void {
    this.started = true;
    this.sensors.start();
  }

  stop(): void {
    this.started = false;
    this.sensors.stop();
  }

  /** Uusi sijainti: kun pelaaja kävelee puhelin kädessä edessään, kulkusuunta paljastaa väärän kompassin. Palauttaa true, kun suunta korjattiin. */
  walked(s: LocationSample): boolean {
    const { pitch, yaw } = this.sensors;
    if (s.course == null || !Number.isFinite(s.course) || (s.speed ?? 0) < 0.9 || s.accuracy > 20 || pitch < -85 || pitch > 15) return false;
    if (!yaw.course(s.course, s.time)) return false;
    Storage.saveHeadingOffset(yaw.bias);
    return true;
  }
}
