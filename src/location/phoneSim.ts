// Keinotekoinen puhelin testeihin: oikea asento, josta lasketaan gyroskoopin ja kompassin lukemat virheineen.
// Kompassi mittaa Suomen magneettikenttää (vaakaosa vain noin 15 µT, pystyosa 50 µT), johon puhelimen oma magneettisuus summautuu.
import { anglesOf, rotation, turned, type Angles, type Rotation } from './attitude';

const D2R = Math.PI / 180;

export interface Pose { heading: number; pitch: number; roll: number }
export interface Flaws {
  /** Puhelimen oma magneettikenttä laitteen akseleilla (µT). */
  iron: [number, number, number];
  /** Lisäkenttä, kun kamera on auki (µT). */
  camera: [number, number, number];
  /** Gyroskoopin nollakohta (°) ja ryömintä (°/s). */
  zero: number;
  drift: number;
  /** Kompassin viive (s). */
  lag: number;
}

export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Puhelimen todellinen asento: pitch = kameran kallistus, roll = kierto kameran akselin ympäri. */
export function poseMatrix({ heading, pitch, roll }: Pose): Rotation {
  const m = rotation(-heading, 90 + pitch, 0), c = Math.cos(roll * D2R), s = Math.sin(roll * D2R);
  return [0, 3, 6].flatMap((r) => [m[r] * c + m[r + 1] * s, m[r + 1] * c - m[r] * s, m[r + 2]]);
}

/** Selaimen kulmat kuten Chrome ne antaa, 0,1° pyöristettyinä. */
export function browserAngles(m: Rotation): Angles {
  const a = anglesOf(m), r = (v: number) => Math.round(v * 10) / 10;
  return { alpha: (r(a.alpha) + 360) % 360, beta: r(a.beta), gamma: r(a.gamma) };
}

export class PhoneSim {
  private err: number | null = null;
  /** Ulkoinen häiriö kompassin suuntaan (°), esim. auto vieressä. */
  disturb = 0;
  constructor(private readonly f: Flaws, private readonly rnd: () => number) {}

  /** Gyroskoopin asento hetkellä t. */
  gyro(p: Pose, t: number): Rotation { return turned(poseMatrix(p), this.zero(t)); }
  /** Paljonko gyroskoopin lukemaan pitää lisätä, että saadaan oikea suunta (°). */
  offset(t: number): number { return -this.zero(t); }
  private zero(t: number): number { return this.f.zero + this.f.drift * t; }

  /** Kompassin asento. dt = aika edellisestä lukemasta (s). */
  compass(p: Pose, dt: number, camera: boolean): Rotation {
    const m = poseMatrix(p), n = () => (this.rnd() - 0.5) * 2, own = this.f.iron.map((v, i) => v + (camera ? this.f.camera[i] : 0) + n());
    const east = m[0] * own[0] + m[1] * own[1] + m[2] * own[2], north = 15.3 + m[3] * own[0] + m[4] * own[1] + m[5] * own[2];
    const now = -Math.atan2(east, north) / D2R + this.disturb, old = this.err ?? now;
    this.err = old + ((((now - old) % 360) + 540) % 360 - 180) * (1 - Math.exp(-dt / this.f.lag));
    return turned(m, this.err);
  }
}
