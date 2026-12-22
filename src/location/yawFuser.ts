import { deltaAngleDegrees, normalizeDegrees } from '../core/geo';

const D2R = Math.PI / 180;

/**
 * Katselusuunta kahdesta anturista. Suhteellinen asento (gyroskooppi) on tasainen mutta ei tiedä pohjoista, ja kompassi
 * tietää pohjoisen mutta heiluu ja voi olla kymmeniä asteita väärässä. Gyroskooppi antaa liikkeen, ja kompassi hakee vain
 * niiden eron. Kohdistettu suunta pitää, ja kompassi korjaa siitä enää gyroskoopin hidasta ryömintää.
 * Kohdistuksen tekee pelaaja käsin tai kävely: GPS tietää, mihin suuntaan pelaaja kulkee (course).
 */
export class YawFuser {
  /** Kompassin virhe (°), joka on mitattu kohdistamalla. Lisätään kompassin lukemaan. */
  bias = 0;
  aligned = false;
  /** Pelaaja on kohdistanut suunnan käsin: kävely ei muuta sitä. */
  private byHand = false;
  private walk: { d: number; t: number }[] = [];
  private rel: number | null = null;
  private offset: number | null = null;
  private lastRel = -Infinity;
  private lastAbs = -Infinity;
  private abs: number | null = null;

  get ready(): boolean { return this.rel !== null && this.offset !== null; }
  get heading(): number { return normalizeDegrees((this.rel ?? 0) + (this.offset ?? 0)); }
  /** Gyroskoopin suunnasta kartan suuntaan (°). */
  get yaw(): number { return this.offset ?? 0; }

  relative(h: number, t: number): void {
    // Tauon jälkeen (näyttö kiinni, toinen sovellus) gyroskoopin nollakohta voi olla uusi: suunta haetaan kompassista uudelleen.
    if (t - this.lastRel > 1.5) { this.offset = null; this.aligned = this.byHand = false; this.walk = []; }
    this.rel = h;
    this.lastRel = t;
  }

  absolute(h: number, t: number): void {
    const dt = Math.min(0.5, Math.max(0, t - this.lastAbs));
    this.lastAbs = t;
    this.abs = h;
    if (this.rel === null) return;
    const want = normalizeDegrees(h + this.bias - this.rel);
    if (this.offset === null) { this.offset = want; return; }
    const d = deltaAngleDegrees(this.offset, want);
    // Kohdistuksen jälkeen iso ero on kompassin häiriö (auto, aita, voimalinja) eikä ryömintää.
    if (this.aligned && Math.abs(d) > 20) return;
    const tau = this.aligned ? 120 : Math.abs(d) > 25 ? 0.6 : 3;
    this.offset = normalizeDegrees(this.offset + d * (1 - Math.exp(-dt / tau)));
  }

  /** Kääntää katselusuuntaa käsin (° myötäpäivään). */
  turn(deg: number): void {
    this.offset = normalizeDegrees((this.offset ?? 0) + deg);
    this.aligned = this.byHand = true;
  }

  /** Kohdistus valmis: kompassin virhe talteen seuraavaa kertaa varten. */
  align(): number {
    this.aligned = this.byHand = true;
    return this.measure();
  }

  private measure(): number {
    if (this.abs !== null) this.bias = deltaAngleDegrees(this.abs, this.heading);
    return this.bias;
  }

  /**
   * Kulkusuunta GPS:stä (°), kun pelaaja kävelee puhelin edessään. Jos suunta on usean sekunnin ajan samalla tavalla
   * reilusti pielessä, kompassi on väärässä ja suunta käännetään kulkusuuntaan. Palauttaa true, kun suunta korjattiin.
   */
  course(deg: number, t: number): boolean {
    if (!this.ready || this.byHand) return false;
    if (this.walk.length && t - this.walk[this.walk.length - 1].t > 4) this.walk = [];
    this.walk.push({ d: deltaAngleDegrees(this.heading, deg) * D2R, t });
    while (t - this.walk[0].t > 10) this.walk.shift();
    const n = this.walk.length;
    if (n < 5 || t - this.walk[0].t < 5) return false;
    const x = this.walk.reduce((s, w) => s + Math.cos(w.d), 0) / n, y = this.walk.reduce((s, w) => s + Math.sin(w.d), 0) / n;
    const off = Math.atan2(y, x) / D2R;
    // Hajonta yli noin 25°: pelaaja kääntyilee tai katselee ympärilleen, joten erosta ei voi päätellä mitään.
    if (Math.hypot(x, y) < 0.9 || Math.abs(off) < 35) return false;
    this.offset = normalizeDegrees(this.offset! + off);
    this.aligned = true;
    this.walk = [];
    this.measure();
    return true;
  }

  /** Kompassin korjaus käsin (°). */
  setBias(deg: number): void {
    this.reset();
    this.bias = deg;
    if (this.offset !== null) this.offset = normalizeDegrees(this.offset + deg);
  }

  /** Takaisin pelkkään kompassiin. */
  reset(): void {
    this.bias = 0;
    this.aligned = this.byHand = false;
    this.walk = [];
    this.offset = this.abs !== null && this.rel !== null ? normalizeDegrees(this.abs - this.rel) : null;
  }
}
