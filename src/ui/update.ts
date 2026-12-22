// Uusi versio käyttöön ilman arvailua. Peli voi olla auki välilehdessä tuntikausia, ja selain voi antaa vanhan sivun
// välimuistista vielä 10 minuuttia julkaisun jälkeen. Siksi peli vertaa omaa tunnistettaan palvelimen tiedostoon versio.json.
import { h } from './dom';

declare const __BUILD__: string;
/** Käynnissä olevan version tunniste (julkaisuaika ja commit). */
export const BUILD: string = typeof __BUILD__ === 'string' ? __BUILD__ : 'kehitys';

const TRIED = 'tornipeli.paivitys';
/** Kuinka usein versio tarkistetaan pelin ollessa esillä (ms). */
const EVERY = 3 * 60_000;

/** Mitä uudelle versiolle tehdään: heti avattaessa sivu ladataan kerran uudelleen, kesken pelin näytetään nappi. */
export function updateAction(running: string, latest: unknown, starting: boolean, tried: string | null): 'none' | 'reload' | 'ask' {
  if (typeof latest !== 'string' || !latest || latest === running) return 'none';
  // Jos lataus toi silti vanhan version, ei jäädä lataamaan sitä kehään.
  return starting && tried !== latest ? 'reload' : 'ask';
}

export function watchUpdates(root: HTMLElement): void {
  let last = 0, box: HTMLElement | null = null;
  const reload = (id: string) => {
    try { sessionStorage.setItem(TRIED, id); } catch { return false; }
    location.reload();
    return true;
  };
  const ask = (id: string) => {
    if (box) return;
    const b = h('button', { class: 'btn' }, 'Päivitä');
    b.addEventListener('click', (e) => { e.stopPropagation(); if (!reload(id)) location.reload(); });
    box = h('div', { class: 'update' }, h('span', {}, '✨ Uusi versio saatavilla'), b);
    root.append(box);
  };
  const check = async (starting: boolean) => {
    if (document.hidden || Date.now() - last < 20_000) return;
    last = Date.now();
    try {
      const r = await fetch('./versio.json', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (!r.ok) return;
      const id = ((await r.json()) as { id?: unknown }).id;
      let tried: string | null = null;
      try { tried = sessionStorage.getItem(TRIED); } catch { /* ei tallennusta */ }
      const act = updateAction(BUILD, id, starting, tried);
      if (act === 'none' || (act === 'reload' && reload(id as string))) return;
      ask(id as string);
    } catch { /* ei verkkoa: kokeillaan myöhemmin */ }
  };
  void check(true);
  document.addEventListener('visibilitychange', () => void check(false));
  setInterval(() => void check(false), EVERY);
}
