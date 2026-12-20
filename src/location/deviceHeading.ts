import { normalizeDegrees } from '../core/geo';
import { HeadingFilter } from './headingFilter';
import { Storage } from './storage';
import type { HeadingProvider } from './types';

type OrientationEventWithCompass = DeviceOrientationEvent & { webkitCompassHeading?: number };

/**
 * Kompassi selaimen DeviceOrientation-tapahtumista.
 * - Android/Chrome: 'deviceorientationabsolute', suunta = 360 − alpha.
 * - iOS/Safari: webkitCompassHeading (vaatii luvan napautuksesta).
 * Näytön kierto huomioidaan (screen.orientation.angle).
 */
export class DeviceHeadingProvider implements HeadingProvider {
  private filter = new HeadingFilter();
  private offset = Storage.loadHeadingOffset();
  private running = false;

  available = false;
  rawHeading = 0;
  statusText = 'Kompassi ei käynnissä';

  get heading(): number {
    return normalizeDegrees(this.filter.value + this.offset);
  }

  get calibrationOffset(): number {
    return this.offset;
  }
  set calibrationOffset(v: number) {
    this.offset = ((v % 360) + 540) % 360 - 180;
    Storage.saveHeadingOffset(this.offset);
  }

  async requestPermission(): Promise<void> {
    const DOE = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
    if (typeof DOE.requestPermission === 'function') {
      const r = await DOE.requestPermission();
      if (r !== 'granted') this.statusText = 'Kompassin lupa evätty';
    }
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    const w = window as Window;
    const absolute = 'ondeviceorientationabsolute' in w;
    w.addEventListener(absolute ? 'deviceorientationabsolute' : 'deviceorientation', this.onOrientation as EventListener);
    this.statusText = 'Odotetaan kompassia (liikuta puhelinta)';
  }

  stop(): void {
    this.running = false;
    window.removeEventListener('deviceorientationabsolute', this.onOrientation as EventListener);
    window.removeEventListener('deviceorientation', this.onOrientation as EventListener);
  }

  private onOrientation = (e: OrientationEventWithCompass) => {
    let heading: number | null = null;
    if (typeof e.webkitCompassHeading === 'number') {
      heading = e.webkitCompassHeading; // iOS: valmiiksi myötäpäivään pohjoisesta
    } else if (e.absolute !== false && typeof e.alpha === 'number') {
      heading = 360 - e.alpha; // alpha kasvaa vastapäivään
    }
    if (heading === null) {
      this.statusText = 'Kompassia ei saatavilla tällä laitteella';
      return;
    }
    const screenAngle = (screen.orientation && screen.orientation.angle) || 0;
    this.rawHeading = normalizeDegrees(heading + screenAngle);
    this.filter.process(this.rawHeading, performance.now() / 1000);
    this.available = true;
    this.statusText = 'Kompassi päällä';
  };
}
