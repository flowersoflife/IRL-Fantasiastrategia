# IRL-Fantasiastrategia (selainpeli)

Karttapohjainen IRL-strategiapeli selaimessa. Pelaajat liikkuvat oikeasti ~1 km × 1 km alueella ja
rakentavat torneja GPS-sijaintiinsa. AR jätettiin pois (päätös 2026-12-20).

Pino: TypeScript + Vite, Leaflet (OSM / MML-tiilet), selaimen Geolocation + DeviceOrientation,
moninpeli julkisen MQTT-palvelimen kautta (HiveMQ, varalla EMQX). Ei omaa palvelinta eikä kirjautumista.

## Kehitys

```

npm install
npm run dev      # http://localhost:5173  (lisää ?sim=1 simulaatioon)
npm test         # yksikkötestit (Vitest)
npm run build    # julkaisuversio kansioon dist/
```

Puhelimen GPS ja kompassi toimivat vain HTTPS-osoitteessa, joten puhelintestit tehdään julkaistusta
versiosta (mikä tahansa staattinen https-palvelu, `dist/`-kansio sellaisenaan).

## Rakenne

```
src/
  core/      geomatematiikka (GeoCoordinate, etäisyys, suunta, paikalliset metrit), pelialue
  location/  GPS (Geolocation), kompassi (DeviceOrientation), Kalman- ja kompassisuodin, simulaatio
  game/      tornin malli, säännöt (TowerRules), pelaaja
  net/       moninpeli: MQTT-yhteys, tornit, pelialueen ja sijaintien jako, pelikoodi, viestien tarkistus
  map/       Leaflet-karttanäkymä ja karttalähteet
  ui/        käyttöliittymä (alarivi, ☰-valikko, debug)
  main.ts    kompositiojuuri
public/      manifest, service worker (tiilet välimuistiin), ikoni
```

## Yksinpeli (örkkejä vastaan)

Oletustila. Vaihto valikosta tai osoitteella `?tila=yksin` / `?tila=moni`. Kutsulinkki (`?peli=`) avaa aina moninpelin.

- Pelialueen maasto haetaan OpenStreetMapin tiedoista (OpenFreeMapin vektoritiilet, varalla Overpass) ja muutetaan 10 m ruudukoksi: tie ja polku nopeuttavat joukkoja,
  pelto, metsä, suo ja oja hidastavat, metsä suojaa, ja vesi ja talot estävät kulun. Korkeuseroja ei vielä huomioida.
- Pelaaja on komentaja. Linna, kasarmi ja torni rakennetaan käskyn kantaman sisälle, ja kantamaa voi kehittää.
- Joukot suojaavat komentajaa tai menevät käskettyyn paikkaan. Kaatunut komentaja toipuu kävelemällä linnaan.
- Peli etenee vain, kun näyttö on auki, ja tallentuu laitteelle. Voitto: örkkilinnake tuhottu. Tappio: linna tuhoutuu.
- Sijaintia ei lähetetä pelipalvelimelle. Karttapalvelimet näkevät, minkä alueen kartta ja maasto haetaan.

`src/campaign/`: `terrain.ts` (maasto, reitinhaku), `vectorTiles.ts` (maaston haku), `rules.ts` (säännöt, tila pelkkää JSONia), `campaignView.ts` (kartta ja napit).

## Moninpeli

Pelit erotetaan linkin pelikoodilla: `...?peli=abc123`. Ilman koodia jatketaan edellistä peliä tai luodaan
uusi. ☰ → "Peli abc123: jaa linkki" jakaa linkin muille.

MQTT-aiheet (`irl-tornipeli/v1/<pelikoodi>/...`):

| Aihe | Sisältö | Muistettu (retained) |
|---|---|---|
| `towers/<id>` | torni JSON, tyhjä = poistettu | kyllä |
| `area` | pelialueen keskipiste ja koko | kyllä |
| `players/<id>` | joukkue ja sijainti 5 s välein | ei |

Palvelin on julkinen eikä viestejä salata: pelikoodin tietävä voi seurata peliä ja lähettää viestejä.
Saapuvat viestit tarkistetaan (`net/validate.ts`). Testipeleihin riittää; laajempaan käyttöön oma palvelin.
`?verkko=0` ajaa pelin ilman palvelinta (tornit vain tällä laitteella).

## Simulaatiotila

Avaa `?sim=1` tai valitse ☰ → Simulaatio. Liiku W/A/S/D, käänny Q/E, Shift juoksee.
Puhelimella näytön nuolinapit. Pitkä painallus / hiiren oikea nappi kartalla siirtää pelaajan.

## Pelialue

Uudessa pelissä alue luodaan ensimmäisen pelaajan ympärille (1 km × 1 km) ja jaetaan kaikille.
Siirto: ☰ → Aseta pelialue tähän (kaksi painallusta); muutos näkyy kaikilla pelaajilla.

## Karttalähteet

Oletus on pergamenttikartta, joka piirretään OpenStreetMapin vektoritiedoista (`src/map/fantasyLayer.ts`).
Metsät, pellot ja kosteikot tulevat Suomessa SYKEn CORINE-maanpeitekartasta 2024 (20 m, CC BY 4.0, `src/map/landCover.ts`), koska OpenStreetMapista ne puuttuvat monin paikoin. Tavallisen katukartan saa valikosta. MML:n ilmakuva ja maastokartta saa käyttöön asettamalla `VITE_MML_API_KEY`
tiedostoon `.env.local` (ei versionhallintaan).
