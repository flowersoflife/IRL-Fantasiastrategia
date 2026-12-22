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

/** screenAngle = näytön kierto (screen.orientation.angle). */
export function attitude(alpha: number, beta: number, gamma: number, screenAngle = 0): Attitude {
  const a = alpha * D2R, b = beta * D2R, g = gamma * D2R, s = screenAngle * D2R;
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cg = Math.cos(g), sg = Math.sin(g);
  // R = Rz(alpha) Rx(beta) Ry(gamma), sarakkeet laitteen x (oikea), y (yläreuna) ja z (ruudusta ulos) itä–pohjoinen–ylös-akseleilla
  const x = [ca * cg - sa * sb * sg, sa * cg + ca * sb * sg], y = [-sa * cb, ca * cb];
  const z = [ca * sg + sa * sb * cg, sa * sg - ca * sb * cg, cb * cg];
  // Ruudun yläreuna kiertyy näytön mukana. Yläreunan ja kameran vaakasuorat osat osoittavat samaan suuntaan, joten summa toimii kaikilla kallistuksilla.
  const east = x[0] * Math.sin(s) + y[0] * Math.cos(s) - z[0], north = x[1] * Math.sin(s) + y[1] * Math.cos(s) - z[1];
  return { heading: normalizeDegrees(Math.atan2(east, north) / D2R), pitch: Math.asin(Math.max(-1, Math.min(1, -z[2]))) / D2R, up: -cb * sg * Math.sin(s) + sb * Math.cos(s) };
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
