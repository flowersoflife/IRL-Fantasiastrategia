// Puhelimen asento selaimen kulmista (alpha, beta, gamma): suunta ja kallistus samalla kaavalla kaikissa asennoissa.
//
// Pelkkä 360 − alpha on oikein vain, kun puhelin on vaakatasossa. Pystyyn nostettuna alpha hyppää jopa 180°, kun puhelin
// kallistuu pystyasennon yli. Siksi suunta luetaan kiertomatriisista.
import { normalizeDegrees, type GeoCoordinate } from '../core/geo';

const D2R = Math.PI / 180;

export interface Attitude {
  /** Suunta (0 = pohjoinen, 90 = itä): vaakatasossa ruudun yläreunan, pystyssä takakameran suunta. */
  heading: number;
  /** Takakameran kallistus: −90 = kohti maata (puhelin vaakatasossa), 0 = vaakasuoraan, 90 = taivaalle. */
  pitch: number;
  /** Ruudun yläreunan nousu: 1 = suoraan ylös, 0 = vaakatasossa tai kyljellään, −1 = ylösalaisin. */
  up: number;
}

/** Laitteen kiertomatriisi riveittäin: sarakkeet ovat laitteen x (oikea), y (yläreuna) ja z (ruudusta ulos) itä–pohjoinen–ylös-akseleilla. */
export type Rotation = readonly number[];

/** R = Rz(alpha) Rx(beta) Ry(gamma). */
export function rotation(alpha: number, beta: number, gamma: number): Rotation {
  const a = alpha * D2R, b = beta * D2R, g = gamma * D2R;
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cg = Math.cos(g), sg = Math.sin(g);
  return [ca * cg - sa * sb * sg, -sa * cb, ca * sg + sa * sb * cg, sa * cg + ca * sb * sg, ca * cb, sa * sg - ca * sb * cg, -cb * sg, sb, cb * cg];
}

export interface Angles { alpha: number; beta: number; gamma: number }

/** Selaimen kulmat kiertomatriisista (rotation-funktion käänteinen). */
export function anglesOf(m: Rotation): Angles {
  // Tasan pystyssä alpha ja gamma kiertävät saman akselin ympäri: kaikki kierto alphaan.
  if (Math.hypot(m[6], m[8]) < 1e-9) return { alpha: Math.atan2(m[3], m[0]) / D2R, beta: m[7] > 0 ? 90 : -90, gamma: 0 };
  const s = m[8] < 0 ? -1 : 1, b = Math.asin(Math.max(-1, Math.min(1, m[7])));
  return { alpha: Math.atan2(-m[1] * s, m[4] * s) / D2R, beta: (s > 0 ? b : (b < 0 ? -Math.PI : Math.PI) - b) / D2R, gamma: Math.atan2(-m[6] * s, m[8] * s) / D2R };
}

/** screenAngle = näytön kierto (screen.orientation.angle). */
export function attitudeOf(m: Rotation, screenAngle = 0): Attitude {
  const s = screenAngle * D2R, ss = Math.sin(s), cs = Math.cos(s);
  const pitch = Math.asin(Math.max(-1, Math.min(1, -m[8]))) / D2R;
  // Vaakatasossa suunnan kertoo ruudun yläreuna (kiertyy näytön mukana) ja pystyssä kamera. Pystyssä yläreuna ei saa vaikuttaa:
  // se osoittaa ylös, ja jo pieni kallistus kyljelleen kääntäisi suuntaa yhtä paljon.
  const flat = Math.max(0, Math.min(1, (-40 - pitch) / 30));
  const unit = (e: number, n: number, w: number) => { const l = Math.hypot(e, n); return l > 1e-6 ? [(e / l) * w, (n / l) * w] : [0, 0]; };
  const top = unit(m[0] * ss + m[1] * cs, m[3] * ss + m[4] * cs, flat), cam = unit(-m[2], -m[5], 1 - flat);
  return { heading: normalizeDegrees(Math.atan2(top[0] + cam[0], top[1] + cam[1]) / D2R), pitch, up: m[6] * ss + m[7] * cs };
}

export const attitude = (alpha: number, beta: number, gamma: number, screenAngle = 0): Attitude => attitudeOf(rotation(alpha, beta, gamma), screenAngle);

/** Kahden asennon välinen kierto (°). */
export function angleBetween(a: Rotation, b: Rotation): number {
  const trace = a.reduce((s, v, i) => s + v * b[i], 0);
  return Math.acos(Math.max(-1, Math.min(1, (trace - 1) / 2))) / D2R;
}

/**
 * Kuinka paljon asento from pitää kääntää pystyakselin ympäri (° myötäpäivään), jotta siitä tulee asento to. Toimii kaikissa
 * asennoissa. null, jos asennot kallistuvat eri tavalla: silloin ne eivät ole samalta hetkeltä.
 */
export function yawBetween(from: Rotation, to: Rotation): number | null {
  const at = (r: number, c: number) => to[r * 3] * from[c * 3] + to[r * 3 + 1] * from[c * 3 + 1] + to[r * 3 + 2] * from[c * 3 + 2];
  return at(2, 2) < 0.94 ? null : -Math.atan2(at(1, 0) - at(0, 1), at(0, 0) + at(1, 1)) / D2R;
}

/** Asento käännettynä pystyakselin ympäri (° myötäpäivään). */
export function turned(m: Rotation, deg: number): Rotation {
  const c = Math.cos(deg * D2R), s = Math.sin(deg * D2R);
  return [c * m[0] + s * m[3], c * m[1] + s * m[4], c * m[2] + s * m[5], c * m[3] - s * m[0], c * m[4] - s * m[1], c * m[5] - s * m[2], m[6], m[7], m[8]];
}

/**
 * Eranto: kompassi näyttää magneettiseen pohjoiseen, joka on Suomessa 9–16° kartan pohjoisesta itään.
 * Tasosovitus WMM2025-malliin (alkuvuosi 2027), virhe Suomessa alle 0,6°. Muualla 0.
 */
export function declination({ lat, lon }: GeoCoordinate): number {
  if (lat < 59 || lat > 71 || lon < 18.5 || lon > 32.5) return 0;
  return 11.2 + 0.443 * (lat - 62) + 0.441 * (lon - 25);
}

/**
 * Asentoanturin lupa. iOS ja uudet Chromen versiot kysyvät sen, ja kysyä saa vain napautuksesta: kutsutaan heti, ennen muita odotuksia.
 * absolute = myös kompassi (Chrome kysyy magnetometrin luvan erikseen).
 */
export async function askOrientation(): Promise<boolean> {
  const ask = (globalThis.DeviceOrientationEvent as unknown as { requestPermission?: (absolute?: boolean) => Promise<string> } | undefined)?.requestPermission;
  if (typeof ask !== 'function') return true;
  try { return (await ask.call(DeviceOrientationEvent, true)) === 'granted'; } catch { return false; }
}
