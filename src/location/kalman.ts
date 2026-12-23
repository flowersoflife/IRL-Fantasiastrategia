import { fromLocalMeters, type GeoCoordinate } from '../core/geo';

/**
 * Yksinkertainen Kalman-suodin GPS-sijainnille.
 * Epävarmuus kasvaa ajan myötä (variance += dt·q²), ja mittaus painotetaan sen tarkkuuden mukaan.
 * Pieni q = sileämpi mutta laahaavampi, iso q = nopeampi mutta hyppivämpi.
 * Kun laite kertoo vauhdin ja kulkusuunnan, arviota siirretään niiden mukaan ennen mittausta, joten se ei jää kävelijästä jälkeen.
 */
export class GpsKalmanFilter {
  processNoiseMps = 2;
  minAccuracy = 3;
  maxAcceptedAccuracy = 60;
  /** Pienempi mitattu vauhti (m/s) on paikallaan seisovan GPS:n värinää. */
  minSpeed = 0.4;
  /** Pidemmältä tauolta (s) kuljettua matkaa ei arvata viimeisestä vauhdista. */
  maxStep = 3;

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

  /** speed = laitteen mittaama vauhti (m/s), course = kulkusuunta (°). Palauttaa false, jos näyte hylättiin. */
  process(m: GeoCoordinate, accuracy: number, time: number, speed?: number | null, course?: number | null): boolean {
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
      if (speed != null && course != null && Number.isFinite(course) && speed >= this.minSpeed) {
        const d = speed * Math.min(dt, this.maxStep), a = (course * Math.PI) / 180;
        const p = fromLocalMeters(this.estimate, { x: Math.sin(a) * d, y: Math.cos(a) * d });
        this.lat = p.lat;
        this.lon = p.lon;
      }
    }
    const k = this.variance / (this.variance + acc * acc);
    this.lat += k * (m.lat - this.lat);
    this.lon += k * (m.lon - this.lon);
    this.variance = (1 - k) * this.variance;
    return true;
  }
}
