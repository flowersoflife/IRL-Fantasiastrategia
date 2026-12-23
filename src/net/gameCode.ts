/**
 * Pelikoodi erottaa pelit toisistaan ja toimii salausavaimena. Se on linkin lopussa: ...?peli=abc23xyz
 * Pidempi koodi = vaikeampi arvata.
 */
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // ei sekaannusmerkkejä (i, l, o, 0, 1)

export function newGameCode(len = 8): string {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join('');
}

/** Siistii käyttäjän/linkin koodin: pienet kirjaimet, numerot ja väliviiva, max 32 merkkiä. */
export function normalizeGameCode(raw: string | null | undefined): string | null {
  const c = (raw ?? '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32);
  return c.length >= 3 ? c : null;
}

/** mode = moni (vanha tornipeli) tai kaveri (strategiapeli kahdelle). */
export function gameLink(code: string, href = location.href, mode: 'moni' | 'kaveri' = 'moni'): string {
  const url = new URL(href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('tila', mode);
  url.searchParams.set('peli', code);
  return url.toString();
}
