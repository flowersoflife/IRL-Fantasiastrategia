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

## Strategiapeli (örkkejä vastaan)

Oletustila. Vanhan tornimoninpelin saa valikosta tai osoitteella `?tila=moni`.

- Maasto: Suomessa SYKEn maanpeitekartta ja OpenStreetMap (OpenFreeMap, varalla Overpass) 10 m ruudukkona. Tie ja polku
  nopeuttavat joukkoja, pelto, metsä, suo ja oja hidastavat, metsä suojaa, ja vesi ja talot estävät kulun.
- Pelaaja on komentaja: rakennuttaa käskyn kantaman sisälle ja käskee joukkoja, kaikkia tai lajeittain.
- Korkeuserot: AWS:n avoimet Terrarium-korkeustiilet (Suomessa ArcticDEM 5 m) luokitellaan kukkuloiksi ja vuoriksi.
  Rinteessä kulku hidastuu, kukkula antaa +1 ja vuori +2 puolustusta, ja korkealta ammutaan kauemmas ja helpommin.
- Resurssit (Kingdoms of Magicin tapaan): kulta 💰, hakut 🔨, ruoka 🌾 ja mana 🔮. Linna, maatila ja puunhakkuu keräävät
  ympäriltään: metsä, kukkulat ja vuoret antavat hakkuja (vuoret eniten), pellot ja vesi ruokaa. Rakennukset maksavat
  kultaa ja hakkuja, joukot ruokaa.
- Taistelu Kingdoms of Magicin säännöillä (`combat.ts`): d8, lähitaistelu osuu 5+ − (hyökkäys − puolustus), kaukohyökkäys 6+,
  panssariheitto torjuu, swarm-bonus täydelle joukolle. Yksiköt ja tilastot Kingdomsista (Heavy Infantry, Archer, Horseman,
  Battlemage, Orc Warrior, Wolf Rider, Ogre). Reaaliajassa jokainen hyökkää 2,5 s välein.
- Skenaariot (`scenario.ts`): pelaajien väliin sijoitetaan maaston mukaan manalähteitä, kultasuonia ja aarteita, joita
  vartioivat hirviöleirit. Kohde vallataan rakentamalla viereen tai pitämällä joukkoja paikalla 8 s. Komentaja noutaa aarteen.
- Komentajan taika: tulipallo (20 🔮), yksi taikaisku jokaiseen viholliseen alueella.
- Kasarmi, ampumarata, ratsutalli ja velhotorni tuottavat joukkoja itsestään. Kaivos tuo lisää kultaa, vartiotorni ampuu.
- Bottivastustaja Gorak kulkee kartalla, rakennuttaa, puolustaa, kokoaa joukkonsa ja hyökkää. Hän tavoittelee myös kohteita.
- Peli etenee vain, kun näyttö on auki, ja tallentuu laitteelle. Komentajan kaatuminen tai linnan menetys on aina häviö,
  Gorakin kaatuminen tai örkkilinnakkeen tuho voitto.
- Sijaintia ei lähetetä pelipalvelimelle. Karttapalvelimet näkevät, minkä alueen kartta ja maasto haetaan.

### Käyttöliittymä (symbolit ensin)

- Napit ovat kuvakkeita. Pitkä painallus (tai hiiri napin päällä) näyttää suomenkielisen nimen, selityksen ja hinnan.
  Hinnat näkyvät symboleina (`60💰 40🔨`), puuttuva resurssi punaisena. Lukittu nappi näyttää lukon ja vaatimuksen (`🔒⭐3`, `🔒🏫`);
  napautus lukittuun tai liian kalliiseen näyttää syyn ilmoituksena.
- Ylärivi: 💰🔨🌾🔮 ja tuotto minuutissa, ⭐ taso ja kokemuspalkki, 🔥 into, ❤️ komentaja, ⚔️ joukot, 🏰 linna, vastustajat, 🔊/🔇.
- Alarivi: 🏗️ rakenna (valitse ja napauta karttaa; kylä 🏘️ rakennetaan aina siihen, missä seisot), ⚔️ joukot (ryhmä, käsky 🚩🏰⚔️📍,
  hyökkäyksen kohde, muodostelma), ✨ taiat (latausrengas, kohdetaioille kantama kartalla), 🏰 valtakunta (linnan taso, käskyn kantama,
  pajan päivitykset, rakennusten tasot). Oman rakennuksen napautus: kunto, tuotanto ja taso. Oman joukon napautus avaa sen ryhmän käskyt.
- Ennen linnaa valitaan skenaario, oma rotu, vastustajien määrä (1–3) sekä kunkin rotu ja tyyli.

### Bottiottelu

☰ → 🤖 Bottiottelu tai `?tila=botit`: 2–4 bottivaltakuntaa pelaa keskenään pelialueen oikeassa maastossa. Nopeus ⏸️ 1× 4× 16×,
👁 seuraa valtakuntaa (myös ylärivin kortista tai joukkoa napauttamalla). Lopussa sijoitukset ja tilastot, 🔁 uusi ottelu.
GPS ei vaikuta otteluun, eikä ottelua tallenneta.

`src/campaign/`: `campaignView.ts` (pelinäkymä: silmukka, kartan napautukset, ylä- ja alarivi), `viewPanels.ts` (paneelit),
`viewKit.ts` (kuvakenapit, vihjeet, ilmoitukset), `viewMap.ts` (rakennukset, kohteet, alueet kartalla),
`squadLayer.ts` (joukot pikkuhahmoina), `fxLayer.ts` ja `sfx.ts` (efektit ja äänet), `ai.ts` (botit), `sim.ts` (simulaattori).

`src/campaign/`: `terrain.ts` (maasto, reitinhaku), `relief.ts` (korkeuserot), `combat.ts` (Kingdomsin taistelu), `scenario.ts` (kohteet), `vectorTiles.ts` (maaston haku), `rules.ts` (säännöt ja botti, tila pelkkää JSONia),
`campaignView.ts` (kartta ja napit).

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
