/**
 * Minimaalinen julkaise/tilaa-rajapinta (MQTT:n kaltainen). Pelin verkkokoodi käyttää vain tätä,
 * joten oikean palvelimen voi testeissä korvata muistissa toimivalla versiolla.
 */
export type ConnectionState = 'connecting' | 'online' | 'offline';

export interface PubSub {
  readonly state: ConnectionState;
  /** Palvelimen nimi tilariville (esim. "HiveMQ"). */
  readonly brokerName: string;
  onState(cb: (s: ConnectionState) => void): void;
  /** Pelin jatkuva liikenne: lähetetään kerran, ja katkoksen aikana viesti jää pois (uudempi korvaa sen). */
  publishLive(topic: string, payload: string): void;
  /** retain = palvelin muistaa viestin ja antaa sen myöhemmin liittyville. Tyhjä retained-viesti poistaa muistetun. */
  publish(topic: string, payload: string, retain: boolean): void;
  /**
   * Tilaa aiheen (MQTT-jokerit + ja # sallittu). onReady kutsutaan, kun palvelin on kuitannut tilauksen
   * ja muistetut viestit ovat ehtineet tulla. Palauttaa peruutusfunktion.
   */
  subscribe(filter: string, cb: (topic: string, payload: string) => void, onReady?: () => void): () => void;
}

/** MQTT-aihesuodattimen vertailu: + = yksi taso, # = loput tasot. */
export function topicMatches(filter: string, topic: string): boolean {
  const f = filter.split('/');
  const t = topic.split('/');
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return true;
    if (i >= t.length) return false;
    if (f[i] !== '+' && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
}

/** Muistissa toimiva "palvelin" testeihin ja paikalliseen kehitykseen (?verkko=0). */
export class MemoryBroker {
  private retained = new Map<string, string>();
  private subs = new Set<{ filter: string; cb: (topic: string, payload: string) => void }>();

  client(): PubSub {
    const broker = this;
    return {
      state: 'online',
      brokerName: 'paikallinen',
      onState: () => {},
      publishLive(topic, payload) { this.publish(topic, payload, false); },
      publish(topic, payload, retain) {
        if (retain) {
          if (payload === '') broker.retained.delete(topic);
          else broker.retained.set(topic, payload);
        }
        for (const s of [...broker.subs]) if (topicMatches(s.filter, topic)) s.cb(topic, payload);
      },
      subscribe(filter, cb, onReady) {
        const sub = { filter, cb };
        broker.subs.add(sub);
        for (const [t, p] of broker.retained) if (topicMatches(filter, t)) cb(t, p);
        onReady?.();
        return () => broker.subs.delete(sub);
      },
    };
  }
}
