// Kaveripelin yhteys: viestit pakataan ja salataan pelikoodista johdetulla avaimella. Isäntä ja kaveri lähettävät
// eri aiheisiin. Viesti voi kadota, tulla kahdesti tai myöhässä: vanhat ja toistuvat jätetään pois, ja ylempi kerros
// (duelSession.ts) lähettää tärkeät asiat uudelleen, kunnes ne on kuitattu.
import { decryptBytes, encryptBytes } from './encryptedPubSub';
import type { PubSub } from './pubsub';
import { Topics } from './topics';

/** Puretun viestin enimmäiskoko (merkkiä): 2 km kenttä on noin 210 000. */
const MAX_TEXT = 3_000_000;
/** Näin paljon vanhempi numero tarkoittaa, että lähettäjän kello siirtyi, ei myöhästynyttä viestiä. */
const CLOCK_JUMP = 60_000;

const pipe = (data: BlobPart, t: CompressionStream | DecompressionStream) => new Blob([data]).stream().pipeThrough(t as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);

export async function pack(text: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(pipe(text, new CompressionStream('deflate-raw')) as BodyInit).arrayBuffer());
}

export async function unpack(data: Uint8Array<ArrayBuffer>): Promise<string | null> {
  const reader = pipe(data, new DecompressionStream('deflate-raw')).getReader(), dec = new TextDecoder();
  let out = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out + dec.decode();
    out += dec.decode(value, { stream: true });
    if (out.length > MAX_TEXT) { void reader.cancel(); return null; }
  }
}

/** Tekstit päätyvät näytölle myös HTML:nä, joten merkkauksen merkit poistetaan jo vastaanotossa. */
const clean = (key: string, v: unknown) => (key === '__proto__' ? undefined : typeof v === 'string' ? v.replace(/[<>&"'`]/g, '') : v);

export class DuelLink {
  private seq = 0;
  private seen = 0;
  private readonly unsub: () => void;
  /** Purku ja salaus ovat asynkronisia: jono pitää viestit järjestyksessä. */
  private inbox: Promise<void> = Promise.resolve();
  private outbox: Promise<void> = Promise.resolve();
  /** Lähetetyt merkit (mittausta varten). */
  sent = 0;

  constructor(private readonly net: PubSub, private readonly room: string, private readonly key: CryptoKey, private readonly side: 'host' | 'guest', on: (m: Record<string, unknown>) => void) {
    this.unsub = net.subscribe(Topics.duel(room, side === 'host' ? 'guest' : 'host'), (_t, payload) => {
      this.inbox = this.inbox.then(async () => {
        const raw = await decryptBytes(this.key, payload), text = raw && await unpack(raw);
        if (!text) return;
        const m = JSON.parse(text, clean) as Record<string, unknown> | null;
        if (!m || typeof m !== 'object' || typeof m.seq !== 'number' || !Number.isFinite(m.seq)) return;
        if (m.seq <= this.seen && this.seen - m.seq < CLOCK_JUMP) return;
        this.seen = m.seq;
        on(m);
      }).catch((e) => console.warn('Kaveripelin viesti hylättiin', e));
    });
  }

  send(m: object, replacer?: (key: string, v: unknown) => unknown): Promise<void> {
    this.seq = Math.max(Date.now(), this.seq + 1);
    const text = JSON.stringify({ ...m, seq: this.seq }, replacer);
    return (this.outbox = this.outbox.then(async () => {
      const payload = await encryptBytes(this.key, await pack(text));
      this.sent += payload.length;
      this.net.publishLive(Topics.duel(this.room, this.side), payload);
    }).catch((e) => console.warn('Kaveripelin viesti ei lähtenyt', e)));
  }

  dispose(): void {
    this.unsub();
  }
}
