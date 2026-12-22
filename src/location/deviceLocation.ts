import { GpsKalmanFilter } from './kalman';
import { Emitter, type LocationProvider, type LocationSample } from './types';

/**
 * Oikea GPS selaimen Geolocation-rajapinnasta + Kalman-tasoitus.
 * Toimii vain HTTPS-osoitteessa (tai localhostissa).
 * Ei luovuta koskaan: virheen jälkeen yritetään automaattisesti uudelleen.
 */
export class DeviceLocationProvider implements LocationProvider {
  private filter = new GpsKalmanFilter();
  private emitter = new Emitter<LocationSample>();
  private watchId: number | null = null;
  private retryTimer: number | null = null;
  private attempts = 0;

  hasFix = false;
  /** Selain on evännyt luvan: sijaintia ei tule ennen kuin pelaaja muuttaa asetusta. */
  denied = false;
  current: LocationSample | null = null;
  lastRaw: LocationSample | null = null;
  statusText = 'Ei käynnistetty';

  onChange(cb: (s: LocationSample) => void) {
    return this.emitter.on(cb);
  }

  start(): void {
    if (!('geolocation' in navigator)) {
      this.statusText = 'Selain ei tue sijaintia';
      return;
    }
    if (!window.isSecureContext) {
      this.statusText = 'Sijainti vaatii HTTPS-osoitteen';
      return;
    }
    this.watch();
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  /** Pyytää sijaintia heti uudelleen (esim. kun lupa on juuri sallittu). */
  retry(): void {
    if (this.watchId !== null) this.watch();
  }

  stop(): void {
    if (this.watchId !== null) navigator.geolocation.clearWatch(this.watchId);
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.watchId = null;
    this.retryTimer = null;
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.statusText = 'Pysäytetty';
  }

  private onVisibility = () => {
    // Palattaessa sovellukseen käynnistetään haku uudelleen (taustalla selain voi pysäyttää sen).
    if (document.visibilityState === 'visible') this.watch();
  };

  private watch(): void {
    if (this.watchId !== null) navigator.geolocation.clearWatch(this.watchId);
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.attempts++;
    this.statusText = this.hasFix ? 'GPS päällä' : this.attempts > 1 ? `Haetaan sijaintia (yritys ${this.attempts})` : 'Haetaan sijaintia…';
    this.watchId = navigator.geolocation.watchPosition(this.onPosition, this.onError, {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 30000,
    });
  }

  private onPosition = (p: GeolocationPosition) => {
    const raw: LocationSample = {
      coord: { lat: p.coords.latitude, lon: p.coords.longitude },
      accuracy: p.coords.accuracy,
      time: p.timestamp / 1000,
    };
    this.lastRaw = raw;
    this.denied = false;
    if (!this.filter.process(raw.coord, raw.accuracy, raw.time)) return;
    this.current = { coord: this.filter.estimate, accuracy: this.filter.accuracy, time: raw.time, speed: p.coords.speed, course: p.coords.heading };
    this.hasFix = true;
    this.statusText = 'GPS päällä';
    this.emitter.emit(this.current);
  };

  private onError = (e: GeolocationPositionError) => {
    switch (e.code) {
      case e.PERMISSION_DENIED:
        this.denied = true;
        this.hasFix = false;
        this.statusText = 'Sijaintilupa puuttuu';
        return; // uudelleenyritys ei auta ennen kuin pelaaja muuttaa asetusta: retry() tai paluu sivulle
      case e.POSITION_UNAVAILABLE:
        this.statusText = 'Sijaintia ei saatavilla. Onko puhelimen sijainti päällä?';
        break;
      case e.TIMEOUT:
        this.statusText = 'GPS ei vastannut vielä, yritetään uudelleen';
        break;
    }
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = window.setTimeout(() => this.watch(), 5000);
  };
}
