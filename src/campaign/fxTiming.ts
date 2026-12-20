// Efektien ja äänten yhteinen ajoitus: ammuksen lentoaika ja tulipallon putoaminen.
// Erillään fxLayer.ts:stä, jotta äänimoottori ei tarvitse Leafletia.

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Ammuksen lentoaika sekunteina aseen ja matkan (m) mukaan. Ääni käyttää samaa, jotta jysähdys osuu kohdalleen. */
export function flightTime(weapon: string | undefined, dist: number): number {
  switch (weapon) {
    case 'arrow': return clamp(0.18 + dist / 140, 0.25, 0.75);
    case 'bolt': return clamp(0.1 + dist / 220, 0.12, 0.45);
    case 'boulder': return clamp(0.45 + dist / 110, 0.6, 1.4);
    case 'magic': return clamp(0.15 + dist / 160, 0.2, 0.6);
    case 'fire': return clamp(0.15 + dist / 150, 0.2, 0.65);
    case 'sting': return 0.16;
    default: return 0;
  }
}

/** Tulipallon putoamisaika taivaalta ennen räjähdystä (s). */
export const FIREBALL_FALL = 0.28;
