// Käden tärinän ja anturin kohinan tasoitus: liukuva keskiarvo, joka on pitkä puhelimen ollessa paikallaan ja lyhenee
// käännöksessä, ettei kuva laahaa perässä (One Euro -suodin kvaternioille).
import { anglesOf, type Angles, type Rotation } from './attitude';

/** x, y, z, w */
type Quat = [number, number, number, number];

/** Rajataajuus paikallaan (Hz) ja sen kasvu kääntymisnopeuden mukaan (Hz per °/s). */
export const WITH_GYRO = { rest: 0.8, gain: 0.2 };
/** Ilman gyroskooppia koko asento on kompassin varassa ja kohisee: tasoitus on paljon vahvempi. */
export const NO_GYRO = { rest: 0.3, gain: 0.03 };

function quaternion(m: Rotation): Quat {
  // Suurin alkio ensin: tarkka kaikissa asennoissa.
  const [a, b, c, d, e, f, g, h, i] = m, n = [a - e - i, e - a - i, i - a - e, a + e + i], k = n.indexOf(Math.max(...n)), s = 0.5 * Math.sqrt(1 + n[k]), r = 0.25 / s;
  return k === 0 ? [s, (b + d) * r, (c + g) * r, (h - f) * r] : k === 1 ? [(b + d) * r, s, (f + h) * r, (c - g) * r]
    : k === 2 ? [(c + g) * r, (f + h) * r, s, (d - b) * r] : [(h - f) * r, (c - g) * r, (d - b) * r, s];
}

function matrix([x, y, z, w]: Quat): Rotation {
  return [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
}

export class Steady {
  tuning = WITH_GYRO;
  private target: Quat | null = null;
  private out: Quat | null = null;
  /** Kääntymisnopeus vektorina (°/s): edestakainen tärinä kumoutuu. */
  private spin = [0, 0, 0];
  private at = 0;
  private drawn = 0;

  /** Uusi asento anturilta. t sekunteina. */
  push(m: Rotation, t: number): void {
    const q = quaternion(m), p = this.target;
    if (p) {
      const dt = Math.max(0.004, t - this.at), s = q[0] * p[0] + q[1] * p[1] + q[2] * p[2] + q[3] * p[3] < 0 ? -1 : 1, k = 1 - Math.exp(-dt / 0.05);
      // q · p⁻¹ pienelle kulmalle: kiertovektori on 2 × vektoriosa
      const v = [q[0] * p[3] - q[3] * p[0] - q[1] * p[2] + q[2] * p[1], q[1] * p[3] - q[3] * p[1] - q[2] * p[0] + q[0] * p[2], q[2] * p[3] - q[3] * p[2] - q[0] * p[1] + q[1] * p[0]];
      this.spin = this.spin.map((o, i) => o + (((v[i] * s * 2 * 180) / Math.PI / dt) - o) * k);
    }
    this.target = q;
    this.at = t;
  }

  /** Tasoitettu asento piirtohetkellä. */
  view(now: number): Angles | null {
    const q = this.target;
    if (!q) return null;
    const dt = now - this.drawn;
    this.drawn = now;
    if (!this.out || dt > 0.5) return anglesOf(matrix(this.out = [...q]));
    // Selain vaikenee, kun puhelin on paikallaan.
    const speed = now - this.at > 0.1 ? 0 : Math.hypot(...this.spin), k = 1 - Math.exp(-2 * Math.PI * (this.tuning.rest + this.tuning.gain * speed) * Math.max(0, dt));
    const o = this.out, s = o[0] * q[0] + o[1] * q[1] + o[2] * q[2] + o[3] * q[3] < 0 ? -1 : 1, n = o.map((v, i) => v + (q[i] * s - v) * k), l = Math.hypot(...n);
    return anglesOf(matrix(this.out = n.map((v) => v / l) as Quat));
  }

  reset(): void {
    this.target = this.out = null;
    this.spin = [0, 0, 0];
  }
}
