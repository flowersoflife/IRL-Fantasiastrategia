import type { GeoCoordinate } from '../core/geo';

export interface LocationSample {
  coord: GeoCoordinate;
  /** Arvioitu vaakavirhe metreinä. */
  accuracy: number;
  /** Aikaleima sekunteina. */
  time: number;
  /** Laitteen mittaama vauhti (m/s), tai null, jos laite ei kerro sitä. */
  speed?: number | null;
  /** Kulkusuunta GPS:stä (0 = pohjoinen, 90 = itä), tai null paikallaan. */
  course?: number | null;
}

/** Sijainnin lähde: oikea GPS tai simulaatio. Muu peli käyttää vain tätä rajapintaa. */
export interface LocationProvider {
  readonly hasFix: boolean;
  /** Tasoitettu sijainti, jota peli käyttää. */
  readonly current: LocationSample | null;
  /** Tasoittamaton viimeisin näyte (debug). */
  readonly lastRaw: LocationSample | null;
  readonly statusText: string;
  onChange(cb: (s: LocationSample) => void): () => void;
  start(): void;
  stop(): void;
}

/** Suunnan lähde. Asteina 0..360, 0 = pohjoinen. */
export interface HeadingProvider {
  readonly available: boolean;
  /** Tasoitettu suunta + kalibrointikorjaus. */
  readonly heading: number;
  readonly rawHeading: number;
  calibrationOffset: number;
  readonly statusText: string;
  /** iOS vaatii luvan käyttäjän napautuksesta. */
  requestPermission(): Promise<void>;
  start(): void;
  stop(): void;
}

/** Pieni apuri tapahtumakuuntelijoille. */
export class Emitter<T> {
  private listeners = new Set<(v: T) => void>();
  on(cb: (v: T) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
  emit(v: T): void {
    for (const l of [...this.listeners]) l(v);
  }
}
