import type { ConnectionState, PubSub } from './pubsub';

/*
 * Salaus julkiselle palvelimelle: pelikoodista johdetaan
 *  - huoneen tunniste (aihepolkuun), josta itse koodia ei saa selville, ja
 *  - AES-GCM-avain, jolla jokainen viesti salataan.
 * Näin palvelinta kuunteleva (esim. jokerilla irl-tornipeli/#) näkee vain sotkua,
 * ja vain pelilinkin saaneet voivat lukea ja lähettää pelin viestejä.
 */
const enc = new TextEncoder();
const dec = new TextDecoder();

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
/** Paloina, koska koko kentän viesti on liian pitkä yhden kutsun parametreiksi. */
function b64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s);
}
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export interface GameKeys {
  roomId: string;
  key: CryptoKey;
}

export async function deriveGameKeys(gameCode: string): Promise<GameKeys> {
  const roomId = hex(await sha256('irl-tornipeli/huone/' + gameCode)).slice(0, 20);
  const material = await crypto.subtle.importKey('raw', enc.encode(gameCode), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: enc.encode('irl-tornipeli/avain/v1'), iterations: 100_000, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  return { roomId, key };
}

export const encryptText = (key: CryptoKey, text: string): Promise<string> => encryptBytes(key, enc.encode(text));

export async function encryptBytes(key: CryptoKey, data: Uint8Array<ArrayBuffer>): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return b64(out);
}

/** Palauttaa null, jos viesti ei ole salattu tällä avaimella (väärä peli tai roskaa). */
export async function decryptText(key: CryptoKey, payload: string): Promise<string | null> {
  const pt = await decryptBytes(key, payload);
  return pt && dec.decode(pt);
}

export async function decryptBytes(key: CryptoKey, payload: string): Promise<Uint8Array<ArrayBuffer> | null> {
  try {
    const raw = unb64(payload);
    if (raw.length < 13) return null;
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, key, raw.slice(12));
    return new Uint8Array(pt);
  } catch {
    return null;
  }
}

/** Salaa lähtevät ja purkaa saapuvat viestit. Tyhjä viesti (muistetun poisto) kulkee sellaisenaan. */
export class EncryptedPubSub implements PubSub {
  constructor(private inner: PubSub, private key: CryptoKey) {}

  get state(): ConnectionState {
    return this.inner.state;
  }
  get brokerName(): string {
    return this.inner.brokerName;
  }
  onState(cb: (s: ConnectionState) => void): void {
    this.inner.onState(cb);
  }

  publish(topic: string, payload: string, retain: boolean): void {
    if (payload === '') return this.inner.publish(topic, '', retain);
    encryptText(this.key, payload).then((p) => this.inner.publish(topic, p, retain));
  }

  publishLive(topic: string, payload: string): void {
    encryptText(this.key, payload).then((p) => this.inner.publishLive(topic, p));
  }

  subscribe(filter: string, cb: (topic: string, payload: string) => void, onReady?: () => void): () => void {
    return this.inner.subscribe(
      filter,
      (topic, payload) => {
        if (payload === '') return cb(topic, '');
        decryptText(this.key, payload).then((pt) => pt !== null && cb(topic, pt));
      },
      // Purku on asynkroninen: annetaan muistettujen viestien purkautua ennen valmis-ilmoitusta.
      onReady && (() => setTimeout(onReady, 50))
    );
  }
}
