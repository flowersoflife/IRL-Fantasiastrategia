import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';

/** OpenStreetMapin vektoritiilet OpenFreeMapista (maksuton, ei avainta). Käytössä sekä maaston luvussa että pergamenttikartassa. */
const INDEX = 'https://tiles.openfreemap.org/planet';
const SAVED = 'irl-strategia.tiiliosoite';

async function get(url: string): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r;
    } catch (e) {
      if (attempt >= 2) throw e;
      await new Promise((done) => setTimeout(done, 1000));
    }
  }
}

let template: Promise<string> | null = null;
/** Tiilien osoite vaihtuu viikoittain. Edellinen jää muistiin, jotta välimuistissa olevat tiilet löytyvät ilman yhteyttä. */
function tileTemplate(): Promise<string> {
  template ??= get(INDEX)
    .then((r) => r.json() as Promise<{ tiles: string[] }>)
    .then(({ tiles }) => {
      try { localStorage.setItem(SAVED, tiles[0]); } catch { /* yksityinen selaustila */ }
      return tiles[0];
    })
    .catch((e) => {
      template = null;
      const saved = localStorage.getItem(SAVED);
      if (saved) return saved;
      throw e;
    });
  return template;
}

export async function loadTile(z: number, x: number, y: number): Promise<VectorTile> {
  const url = (await tileTemplate()).replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
  return new VectorTile(new PbfReader(new Uint8Array(await (await get(url)).arrayBuffer())));
}
