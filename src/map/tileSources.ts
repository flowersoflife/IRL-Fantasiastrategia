/** Karttatiilien lähteet. MML vaatii ilmaisen API-avaimen (VITE_MML_API_KEY). */
export interface TileSource {
  id: string;
  name: string;
  url: string;
  attribution: string;
  maxNativeZoom: number;
  /** Ulkoasu: CSS-luokka, joka sävyttää tiilet (ks. style.css, .style-*). */
  style?: 'drawn' | 'parchment' | 'oldmap' | 'relief';
  subdomains?: string;
  /** Ilmakuva: 3D-näkymässä levitetään korkeusmallin päälle (aerial.ts). */
  photo?: boolean;
}

/*
 * Pergamentti piirretään itse (fantasyLayer.ts). Muut fantasiatyylit tehdään sävyttämällä ilmaisia, avaimettomia karttatiiliä CSS-suotimilla
 * ja lisäämällä reunoille pergamentin tummuus. Ensimmäinen on oletus.
 */
const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

export const TILE_SOURCES: TileSource[] = [
  {
    id: 'fantasia',
    name: 'Pergamentti',
    url: '',
    attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> &copy; <a href="https://www.openmaptiles.org/">OpenMapTiles</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, <a href="https://www.syke.fi/avointieto">SYKE</a>, <a href="https://www.metsakeskus.fi">Metsäkeskus</a>, <a href="https://mapterhorn.com/attribution">Mapterhorn</a>',
    maxNativeZoom: 14,
    style: 'drawn',
  },
  {
    // blankTile=false: puuttuvasta tiilestä tulee virhe eikä harmaa "ei kuvaa" -ruutu, joten aerial.ts osaa käyttää karkeampaa kuvaa.
    id: 'ilmakuva',
    name: 'Ilmakuva',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?blankTile=false',
    attribution: 'Esri, Maxar, Earthstar Geographics, GIS User Community',
    maxNativeZoom: 19,
    photo: true,
  },
  {
    id: 'fantasy-topo',
    name: 'Maastokartta (sävytetty)',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    subdomains: 'abc',
    attribution: `${OSM_ATTR}, SRTM | <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)`,
    maxNativeZoom: 17,
    style: 'parchment',
  },
  {
    id: 'fantasy-relief',
    name: 'Kohokuvakartta',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri',
    maxNativeZoom: 19,
    style: 'relief',
  },
  {
    id: 'fantasy-old',
    name: 'Vanha kartta',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: OSM_ATTR,
    maxNativeZoom: 19,
    style: 'oldmap',
  },
  {
    id: 'osm',
    name: 'Katukartta (OSM)',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: OSM_ATTR,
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
      photo: true,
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
