import type { GeoCoordinate } from '../core/geo';

/**
 * Yksinkertainen Kalman-suodin GPS-sijainnille.
 * Epävarmuus kasvaa ajan myötä (variance += dt·q²), ja mittaus painotetaan sen tarkkuuden mukaan.
 * Pieni q = sileämpi mutta laahaavampi, iso q = nopeampi mutta hyppivämpi.
 */
export class GpsKalmanFilter {
  processNoiseMps = 2;
  minAccuracy = 3;
  maxAcceptedAccuracy = 60;

  private lat = 0;
  private lon = 0;
  private variance = -1;
  private lastTime = 0;

  get hasEstimate(): boolean {
    return this.variance >= 0;
  }
  get estimate(): GeoCoordinate {
    return { lat: this.lat, lon: this.lon };
  }
  get accuracy(): number {
    return this.hasEstimate ? Math.sqrt(this.variance) : Infinity;
  }

  reset(): void {
    this.variance = -1;
  }

  /** Palauttaa false, jos näyte hylättiin. */
  process(m: GeoCoordinate, accuracy: number, time: number): boolean {
    if (!(accuracy > 0)) accuracy = this.maxAcceptedAccuracy;
    const acc = Math.max(accuracy, this.minAccuracy);

    if (!this.hasEstimate) {
      this.lat = m.lat;
      this.lon = m.lon;
      this.variance = acc * acc;
      this.lastTime = time;
      return true;
    }
    if (accuracy > this.maxAcceptedAccuracy) return false;

    const dt = time - this.lastTime;
    if (dt > 0) {
      this.variance += dt * this.processNoiseMps * this.processNoiseMps;
      this.lastTime = time;
    }
    const k = this.variance / (this.variance + acc * acc);
    this.lat += k * (m.lat - this.lat);
    this.lon += k * (m.lon - this.lon);
    this.variance = (1 - k) * this.variance;
    return true;
  }
}
