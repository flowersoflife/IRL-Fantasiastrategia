import type { GeoCoordinate } from '../core/geo';
import type { TeamId } from '../game/tower';
import type { PubSub } from './pubsub';
import { Topics } from './topics';
import { asArea, asPresence, parseJson, type PlayerPresence, type SharedArea } from './validate';

/** Pelaaja katsotaan poistuneeksi, jos sijaintia ei ole kuulunut tähän aikaan. */
export const PRESENCE_TIMEOUT_MS = 60_000;

/**
 * Pelialueen ja pelaajien sijaintien jako saman pelin puhelimille.
 * - Pelialue on muistettu viesti: kaikki näkevät saman alueen, ja viimeisin asettaja voittaa.
 * - Sijainnit ovat tavallisia viestejä muutaman sekunnin välein, eivät jää palvelimelle.
 */
export class GameSync {
  /** true kun palvelimen muistamat tiedot on vastaanotettu (tai niitä ei ollut). */
  areaSynced = false;
  private players = new Map<string, PlayerPresence>();
  private unsubs: (() => void)[] = [];

  constructor(private net: PubSub, readonly gameId: string, private myId: string) {}

  onArea(cb: (a: SharedArea) => void, onSynced?: () => void): void {
    this.unsubs.push(
      this.net.subscribe(
        Topics.area(this.gameId),
        (_t, payload) => {
          const a = asArea(parseJson(payload));
          if (a) cb(a);
        },
        () => {
          if (this.areaSynced) return;
          this.areaSynced = true;
          onSynced?.();
        }
      )
    );
  }

  publishArea(center: GeoCoordinate, size: number): void {
    const a: SharedArea = { center, size, setBy: this.myId, time: Date.now() };
    this.net.publish(Topics.area(this.gameId), JSON.stringify(a), true);
  }

  listenPlayers(): void {
    this.unsubs.push(
      this.net.subscribe(Topics.players(this.gameId), (topic, payload) => {
        const id = Topics.last(topic);
        if (id === this.myId) return;
        const p = asPresence(parseJson(payload), id);
        if (p) this.players.set(id, { ...p, time: Date.now() }); // oma kello: puhelinten kellot voivat erota
      })
    );
  }

  publishPresence(team: TeamId, pos: GeoCoordinate): void {
    // Pyöristys ~1 m tarkkuuteen riittää ja pienentää viestiä.
    const r = (v: number) => Math.round(v * 1e5) / 1e5;
    const msg = { team, pos: { lat: r(pos.lat), lon: r(pos.lon) }, time: Date.now() };
    this.net.publish(Topics.player(this.gameId, this.myId), JSON.stringify(msg), false);
  }

  /** Muut pelaajat, joilta on kuulunut äskettäin. */
  otherPlayers(now = Date.now()): PlayerPresence[] {
    for (const [id, p] of this.players) if (now - p.time > PRESENCE_TIMEOUT_MS) this.players.delete(id);
    return [...this.players.values()];
  }

  dispose(): void {
    this.unsubs.forEach((u) => u());
    this.unsubs = [];
  }
}
