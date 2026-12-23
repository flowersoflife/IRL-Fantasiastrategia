/** Miksi paikka ei päivity: näytteet ovat liian epätarkkoja tai niitä ei tule lainkaan. */
export type FixTrouble = { kind: 'weak'; accuracy: number } | { kind: 'silent'; seconds: number };

/** Näin kauan (s) ilman yhtään näytettä, ennen kuin seuranta käynnistetään uudelleen. Väli kaksinkertaistuu joka yrityksellä. */
const RESTART = 10;
/** Näin kauan (s) ilman näytteitä, ennen kuin pelaajalle kerrotaan. */
const SILENT = 20;
/** Näin kauan (s) pelkkiä epätarkkoja näytteitä, ennen kuin pelaajalle kerrotaan. */
const WEAK = 8;

/** Vahtii, tuleeko sijaintia. Ajat sekunteina samasta kellosta. */
export class FixWatch {
  private seen: number | null = null;
  private used: number | null = null;
  private accuracy = 0;
  private wait = RESTART;
  private restarted = 0;
  /** Montako kertaa seuranta on käynnistetty uudelleen (debug). */
  restarts = 0;

  /** Uusi näyte laitteelta. used = kelpasiko se paikan päivitykseen. */
  sample(now: number, accuracy: number, used: boolean): void {
    this.seen = now;
    this.accuracy = accuracy;
    this.wait = RESTART;
    if (used || this.used === null) this.used = now;
  }

  /** Sivu oli piilossa: hiljaisuus alkaa alusta. */
  reset(now: number): void {
    if (this.seen !== null) this.seen = this.used = now;
    this.wait = RESTART;
  }

  /** Pitääkö seuranta käynnistää uudelleen nyt? Ensimmäistä näytettä odotetaan rauhassa. */
  shouldRestart(now: number): boolean {
    if (this.seen === null || now - Math.max(this.seen, this.restarted) < this.wait) return false;
    this.restarted = now;
    this.wait *= 2;
    this.restarts++;
    return true;
  }

  /** Aika viimeisestä näytteestä (s), tai null ennen ensimmäistä. */
  age(now: number): number | null { return this.seen === null ? null : now - this.seen; }

  trouble(now: number): FixTrouble | null {
    if (this.seen === null || this.used === null) return null;
    if (now - this.seen >= SILENT) return { kind: 'silent', seconds: Math.round(now - this.seen) };
    if (this.used < this.seen && now - this.used >= WEAK) return { kind: 'weak', accuracy: Math.round(this.accuracy) };
    return null;
  }
}
