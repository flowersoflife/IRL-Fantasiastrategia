// AR-näkymän laskut ilman piirtoa: milloin puhelin on pystyssä, kuinka laajan kulman kamera näyttää,
// milloin pelaaja kävelee ja missä aurinko on.
import { normalizeDegrees, type GeoCoordinate } from '../core/geo';

const D2R = Math.PI / 180;

/**
 * Asennon vaihto: komentajan näkymä, kun puhelin on selvästi pystyssä, ja kartta, kun se lasketaan. Karttaa luetaan usein
 * 30–60° kallistuksessa, joten nostoksi kelpaa vasta lähes pysty asento, joka kestää hetken. Ylösalaisin (taskussa) ei ole nosto.
 */
export class PoseSwitch {
  upright = false;
  private since: number | null = null;
  /** pitch = kameran kallistus (°), t = aika (s), up = ruudun yläreunan nousu (−1–1). Palauttaa true, kun tila vaihtui. */
  update(pitch: number, t: number, up = 1): boolean {
    const want = up > 0.5 && (this.upright ? pitch > -38 : pitch > -18);
    if (want === this.upright) { this.since = null; return false; }
    this.since ??= t;
    if (t - this.since < (want ? 0.6 : 0.25)) return false;
    this.upright = want;
    this.since = null;
    return true;
  }
}

/** Kuvan polttoväli näytön pikseleinä, kun video täyttää näytön (object-fit: cover). longFov = kameran kuvakulma pitkällä sivulla (°). */
export function focalPixels(videoW: number, videoH: number, screenW: number, screenH: number, longFov: number): number {
  const f = Math.max(videoW, videoH) / 2 / Math.tan((longFov * D2R) / 2);
  return f * Math.max(screenW / videoW, screenH / videoH);
}

/** Näkymän pystykulma (°) polttovälistä. */
export const verticalFov = (focal: number, screenH: number): number => (2 * Math.atan(screenH / 2 / focal)) / D2R;

/** Kävelyn tunnistus: näkymä peitetään, kun pelaaja liikkuu, ja avataan, kun hän pysähtyy. */
export class WalkGuard {
  walking = false;
  private since: number | null = null;
  private track: { x: number; y: number; t: number }[] = [];

  /** speed = laitteen mittaama vauhti (m/s); ilman sitä vauhti lasketaan matkasta. t = sijainnin aika (s). */
  update(p: { x: number; y: number }, speed: number | null | undefined, t: number): boolean {
    const last = this.track[this.track.length - 1];
    if (last && t <= last.t) return this.walking;
    this.track.push({ ...p, t });
    while (this.track.length > 2 && t - this.track[1].t >= 5) this.track.shift();
    const a = this.track[0], v = speed ?? (t - a.t >= 3 ? Math.hypot(p.x - a.x, p.y - a.y) / (t - a.t) : 0);
    const want = this.walking ? v > 0.45 : v > 0.8;
    if (want === this.walking) { this.since = null; return this.walking; }
    this.since ??= t;
    // Yksittäinen GPS-hyppy ei peitä näkymää.
    if (t - this.since >= 1) { this.walking = want; this.since = null; }
    return this.walking;
  }

  /** Uutta sijaintia ei ole tullut hetkeen: puhelin vaikenee usein juuri pysähtyessä, eikä viimeinen vauhti saa jäädä voimaan. */
  rest(): void {
    this.walking = false;
    this.since = null;
    this.track = [];
  }
}

/** Auringon suunta ja korkeus (°), tarkkuus noin 0,1°. Korkeus ilman ilmakehän taittumista. */
export function sunPosition(date: Date, { lat, lon }: GeoCoordinate): { azimuth: number; altitude: number } {
  const d = date.getTime() / 86400000 - 10957.5;   // päiviä hetkestä J2000
  const g = (357.529 + 0.98560028 * d) * D2R, q = 280.459 + 0.98564736 * d;
  const l = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D2R, e = (23.439 - 0.00000036 * d) * D2R;
  const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)), dec = Math.asin(Math.sin(e) * Math.sin(l));
  const hour = ((18.697374558 + 24.06570982441908 * d) * 15 + lon) * D2R - ra, la = lat * D2R;
  return {
    azimuth: normalizeDegrees(Math.atan2(-Math.sin(hour), Math.tan(dec) * Math.cos(la) - Math.sin(la) * Math.cos(hour)) / D2R),
    altitude: Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(hour)) / D2R,
  };
}
