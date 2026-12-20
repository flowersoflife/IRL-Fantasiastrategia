/** Karttatiilien lähteet. MML vaatii ilmaisen API-avaimen (VITE_MML_API_KEY). */
export interface TileSource {
  id: string;
  name: string;
  url: string;
  attribution: string;
  maxNativeZoom: number;
}

export const TILE_SOURCES: TileSource[] = [
  {
    id: 'osm',
    name: 'Katukartta (OSM)',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    maxNativeZoom: 19,
  },
];

const mmlKey = import.meta.env.VITE_MML_API_KEY as string | undefined;
if (mmlKey) {
  TILE_SOURCES.push(
    {
      id: 'mml-orto',
      name: 'Ilmakuva (MML)',
      url: `https://avoin-karttakuva.maanmittauslaitos.fi/avoin/wmts/1.0.0/ortokuva/default/WGS84_Pseudo-Mercator/{z}/{y}/{x}.jpg?api-key=${mmlKey}`,
      attribution: '&copy; Maanmittauslaitos',
      maxNativeZoom: 16,
    },
    {
      id: 'mml-maasto',
      name: 'Maastokartta (MML)',
      url: `https://avoin-karttakuva.maanmittauslaitos.fi/avoin/wmts/1.0.0/maastokartta/default/WGS84_Pseudo-Mercator/{z}/{y}/{x}.png?api-key=${mmlKey}`,
      attribution: '&copy; Maanmittauslaitos',
      maxNativeZoom: 16,
    }
  );
}
