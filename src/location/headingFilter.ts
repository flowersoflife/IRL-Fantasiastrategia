import { deltaAngleDegrees, normalizeDegrees } from '../core/geo';

/**
 * Kompassin tasoitus: kulmat osaava eksponentiaalinen liukuva keskiarvo (359° → 1° = 2°).
 * Isoissa käännöksissä seurataan nopeammin, jottei näkymä laahaa.
 */
export class HeadingFilter {
  timeConstant = 0.4;
  fastTimeConstant = 0.12;
  fastThreshold = 35;

  private h = 0;
  private last = 0;
  private has = false;

  get hasValue(): boolean {
    return this.has;
  }
  get value(): number {
    return this.h;
  }

  reset(): void {
    this.has = false;
  }

  process(raw: number, time: number): number {
    if (!this.has) {
      this.h = normalizeDegrees(raw);
      this.last = time;
      this.has = true;
      return this.h;
    }
    const dt = Math.max(0, time - this.last);
    this.last = time;
    const delta = deltaAngleDegrees(this.h, raw);
    const tau = Math.abs(delta) > this.fastThreshold ? this.fastTimeConstant : this.timeConstant;
    const alpha = tau <= 0 ? 1 : 1 - Math.exp(-dt / tau);
    this.h = normalizeDegrees(this.h + alpha * delta);
    return this.h;
  }
}
