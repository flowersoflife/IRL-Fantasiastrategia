# IRL-Fantasiastrategia (selainpeli)

Karttapohjainen IRL-strategiapeli selaimessa. Pelaajat liikkuvat oikeasti ~1 km × 1 km alueella ja
rakentavat torneja GPS-sijaintiinsa. Komentajan näkymä 📷 (AR) on kokeiluversio.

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

Uusi versio: jokainen julkaisu saa tunnisteen (`versio.json`). Peli tarkistaa sen avattaessa, esiin palatessa ja 3 minuutin välein (`src/ui/update.ts`).
Avattaessa vanha sivu ladataan itsestään uudelleen, ja kesken pelin näkyy "Uusi versio saatavilla" ja päivitysnappi. Käynnissä oleva versio: ☰ → 🐞.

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

## Käyttöliittymä: kartta edellä

Kartta täyttää ruudun, ja valikot ovat alareunassa yhdessä pienessä palkissa symboleina: ◎ 🏗️ ⚔️ ✨ 🏰, 3D 🏔️ ja ☰.
Yläreunassa on yksi ohut rivi: varat ja komentajan kunto. ▾ näyttää loput (tulot, taso, into, joukot, linna, vastustajat, äänet), ja varoitukset
tulevat näkyviin itsestään. Paneeli on matala levy palkin päällä: rivit vierivät sivusuunnassa puhelimella, ja saman napin
toinen napautus sulkee sen. Aloitusasetukset ovat välilehtinä, ja avoimen välilehden napautus piilottaa sen. ℹ️ näyttää nappien nimet.
Tietokonetilan ohjain on piilossa: ☰ → 🕹️.

Symbolit ovat 3D-kuvakkeita yhdessä kuvassa (`src/assets/icons.webp`). Koodissa ja teksteissä käytetään edelleen emojeja, ja
`src/ui/icons.ts` vaihtaa ne näytölle kuvakkeiksi. Rakennusten, joukkojen, taikojen ja päivitysten omat kuvat ovat tiedostossa
`src/campaign/art.ts`. Kuvat ovat Kingdoms of Magicista ja arkeista `tools/icons/`; uusi kuvake lisätään työkalulla
`python3 -I tools/pack-icons.py <kingdoms-of-magic/public/img>`.

## Strategiapeli (örkkejä vastaan)

Kaksi ihmistä samassa pelissä: katso [Kaveripeli](#kaveripeli-). Oletustila. Vanhan tornimoninpelin saa valikosta tai osoitteella `?tila=moni`.

- Maasto: Suomessa SYKEn maanpeitekartta ja OpenStreetMap (OpenFreeMap, varalla Overpass) 10 m ruudukkona. Tie ja polku
  nopeuttavat joukkoja, pelto, metsä, suo ja oja hidastavat, metsä suojaa, ja vesi ja talot estävät kulun.
  Metsässä kulku riippuu tiheydestä: metsän reuna ja pienet metsiköt ovat harvaa (0,8×), tavallinen metsä 0,6× ja
  yhtenäisen metsän sisus tiheää (0,42×). Tiheys lasketaan siitä, kuinka suuri osa 50 m ympäristöstä on metsää.
  Kilpimuuri ja legioona marssivat tiellä kapeana jonona, joten nekin saavat tien vauhdin.
- Komentajan paikka ratkaisee (`RULES.vantage`, `RULES.hide`): metsässä komentaja on piilossa, eli vihollinen näkee hänet ja
  hyökkää vasta 40 / 30 / 20 m päästä (harva / tavallinen / tiheä metsä). Taika tai isku paljastaa 8 s, samoin 👁️. Kukkulalta
  komentaja näkee 1,5× ja vuorelta 2× kauemmas, ja taiat kantavat 1,25× ja 1,5×. Yläpalkin 👑 kertoo voimassa olevat edut.
- Pelaaja on komentaja: rakennuttaa käskyn kantaman sisälle ja käskee joukkoja, kaikkia tai lajeittain.
- Korkeuserot: Mapterhornin maanpintamalli (`src/map/dem.ts`, Suomessa Maanmittauslaitoksen 2 m, ei avainta; varalla AWS Terrarium) luokitellaan kukkuloiksi ja vuoriksi.
- Metsän rajat: Metsäkeskuksen laserkeilattu latvusmalli (`src/map/canopy.ts`, 1 m, CC BY 4.0): ruutu on metsää, kun vähintään 40 % siitä on latvustoa.
  Kulkusuunta ratkaisee: ylämäki hidastaa kaikkia joukkoja (10 % nousu ≈ 0,67×, jyrkimmillään 0,4×) ja alamäki
  nopeuttaa (enintään +25 %). Kukkula antaa +1 ja vuori +2 puolustusta, ja korkealta ammutaan kauemmas ja helpommin.
- Resurssit (Kingdoms of Magicin tapaan): kulta 💰, hakut 🔨, ruoka 🌾 ja mana 🔮. Linna, maatila ja puunhakkuu keräävät
  ympäriltään: metsä, kukkulat ja vuoret antavat hakkuja (vuoret eniten), pellot ja vesi ruokaa. Rakennukset maksavat
  kultaa ja hakkuja, joukot ruokaa.
- Taistelu Kingdoms of Magicin säännöillä (`combat.ts`): d8, lähitaistelu osuu 5+ − (hyökkäys − puolustus), kaukohyökkäys 6+,
  panssariheitto torjuu, swarm-bonus täydelle joukolle. Yksiköt ja tilastot Kingdomsista (Heavy Infantry, Archer, Horseman,
  Battlemage, Orc Warrior, Wolf Rider, Ogre). Reaaliajassa jokainen hyökkää 2,5 s välein.
- Loputtomat aallot 🐉 (`waves.ts`, `viewWaves.ts`, luvut `RULES.waves`): yksinpelin pelimuoto ilman muita valtakuntia, valitaan
  aloitusasetusten ensimmäiseltä välilehdeltä. Hirviöitä tulee portaaleista 130–360 m päästä linnasta: ensimmäinen aalto 2,5 min kohdalla
  ja seuraavat 85 s välein, vaikka edellinen olisi kesken. Portaali aukeaa 25 s ennen aaltoa. Peliä ei voi voittaa: tulos on aalto, johon asti
  linna ja komentaja kestivät (ennätys laitteella). Tulijoita on joka aallossa noin 30 % enemmän, aallosta 6 alkaen ne ovat myös kokeneempia.
  Pomot: ogrepäällikkö 3, lohikäärme 5, maajättiläinen 7, tulilohikäärme 9, kaksi lohikäärmettä 10, sen jälkeen pomoja joka aallossa.
  Portaali ja pomo näkyvät sumun läpi. Ylärivin napautus näyttää ne, ⏩ kutsuu seuraavan aallon heti ja antaa kultaa.
- Voittotavat (`victory.ts`, luvut `RULES.goal`), valitaan aloitusasetusten 🏆-välilehdeltä ja toimivat jokaisen skenaarion kanssa. Komentajan
  tai linnan menetys on aina häviö, ja viimeinen pystyssä oleva voittaa aina.
  - ⚔️ Valloitus: vain muiden kaataminen (oletus).
  - 🗼 Obeliskin herruus: kello käy, kun omia joukkoja tai komentaja on alle 30 m päässä eikä vihollisia ole paikalla (3 / 5 / 10 min).
  - 👑 Kruunajaiset: sama, mutta komentajan on itse seistävä obeliskilla (2 / 4 / 8 min).
  - 🚩 Valtapisteet: kylä 1, kohde 2 ja fantasiarakennus 1 pistettä minuutissa, aarre 5, kaadettu joukko 0,2, kaadettu valtakunta 15 (60 / 100 / 160 p).

  Obeliski on linnojen puolivälissä kuivalla maalla, vähintään ruudun päässä taloista ja vedestä, mieluiten polulla eikä ajotiellä. Se herää
  3 minuutin kohdalla ja näyttää kaikille ympäristönsä. Aika ei nollaudu, vaikka paikan menettää. Eteneminen näkyy yläpalkin alla.
- Skenaariot (`scenario.ts`): pelaajien väliin sijoitetaan maaston mukaan manalähteitä, kultasuonia ja aarteita, joita
  vartioivat hirviöleirit. Kohde vallataan rakentamalla viereen tai pitämällä joukkoja paikalla 8 s. Komentaja noutaa aarteen.
- Fantasiarakennukset (`places.ts`) oikeiden talojen päällä toimivat, kun komentaja seisoo 6 s alle 15 m päässä seinästä.
  Vallattavat, enintään 3 per laji: ⛩️ temppeli +0,15 🔮/s, 🛒 kauppahalli +0,5 💰/s, 🏴 linnake (näkee 180 m, joukkokatto +4).
  Palvelut, sama rakennus uudestaan 5 min ja sama laji 1,5 min päästä: 🎓 akatemia +25 ⭐ ja +8 🔮, 🍺 majatalo parantaa komentajan
  ja palkkaa joukon (20 💰), 👁️ noidan torni paljastaa viholliset 250 m säteellä. Vihollinen paikalla estää valtauksen.
  Rajat ovat samat maalla ja kaupungissa. Tasapaino: `SIM_PLACES=250 npm run sim`.
- Komentajan taika: tulipallo (20 🔮), yksi taikaisku jokaiseen viholliseen alueella.
- Kasarmi, ampumarata, ratsutalli ja velhotorni tuottavat joukkoja itsestään. Kaivos tuo lisää kultaa, vartiotorni ampuu.
  Rakennuksen kuvake näyttää mitä se tuottaa tai tekee: 🪙 kultakaivos, 🪵 puunhakkuu, 🛡️ kasarmi, 🏹 ampumarata,
  🧙 velhotorni, 🪨 piirityspaja, 🐝 pesä, 🎖️ sotakoulu (muodostelmat), 🗿 kutsupiiri, 🔭 vartiotorni.
- 2–4 valtakuntaa (ihmiset 🤴 +15 % kultaa ja hakkuita, örkit 👺 nopeampi koulutus, haltiat 🧝‍♀️ pidemmät jouset, metsä ei hidasta).
  Botit käyttävät samoja sääntöjä kuin pelaaja; tyylit tasapainoinen, ryntäys, kilpikonna, liikkuva ja taikuri.
- Into 🔥: komentajan kävely nostaa intoa, ja into kasvattaa tuloja ja taistelua. Paikallaan istuminen laskee sitä.
  Kylän 🏘️ voi perustaa vain komentaja paikan päällä, ja jokainen kylä nostaa joukkokattoa (40 + 8 / kylä, enintään 88).
- Käskyjen kulku 📯 (`relay.ts`, valinta aloitusasetuksissa): komentajan lähellä (120–240 m kantaman tason mukaan) olevat joukot
  kuulevat käskyn heti. Muille lähtee viestinviejä 🐎, ja ne jatkavat vanhaa käskyä, kunnes hän on perillä. Vihollinen voi kaapata
  viestinviejän, myös komentaja kävelemällä kohdalle. Linna, pääkaupunki ja vartiotornit välittävät käskyn merkkitulilla toisilleen
  350 metriin asti, kun komentaja on jonkin niistä lähellä. Joukkopaneeli näyttää kuuluvuusalueet sinisellä.
- Komentajan enimmäisvauhti 👑🐢: 7 km/h (tietokonetilassa 13 km/h, napsautuskävely pysyy mukana). Jos liikut nopeammin ja väliä
  tulee 20 m, komentaja irtoaa sinusta ja kulkee omaa vauhtiaan lyhintä kuljettavaa reittiä luoksesi (katkoviiva kartalla).
  Käskyn kantama, taiat, into ja kokemus lasketaan komentajasta. Kun puhelin on taskussa, komentaja kävelee perässä samaa vauhtia.
- Komentajan hevonen 🐎 pyöräilijälle: enimmäisvauhti 22 km/h. Aloitusasetuksissa sovitaan, mistä sen saa: 🐴 talli (rakenna
  Ratsutalli, hae hevonen omasta linnasta; oletus), 🗺️ kartalta (kaksi hevoslaidunta / pyöräparkkia), 🐎 heti alusta tai
  🚶 ei hevosta. Hevosella intoa, manaa ja kokemusta kertyy ajassa enintään kävelyn verran. Botit kävelevät aina.
- Muodostelmat (⚔️ sotakoulu): kilpimuuri 🛡️ suojaa takana olevia nuolilta, legioona 🦅 antaa tiiviille joukolle
  +1 hyökkäys, puolustus ja panssari, kiila (sotakoulu taso 2) iskee ensin. Yksi yksikkö piirretään jopa kuutena hahmona.
- **Pidemmälle rakentamalla paremmat joukot.** Linnan taso avaa rakennusten tasot, ja rakennuksen taso avaa joukot:

  | Rakennus | Taso 1 | Taso 2 (🏰2) | Taso 3 (🏰3) |
  | --- | --- | --- | --- |
  | 🛡️ Kasarmi | nostoväki, keihäsmies | miekkamies | legioonalainen |
  | 🏹 Ampumarata | jousimies | pitkäjousi | |
  | 🐴 Ratsutalli | ratsumies | ritari | paladiini |
  | 🧙 Velhotorni | taistelumaagi | sotavelho | tulivelho |
  | 🪨 Piirityspaja (🏰2) | katapultti | heittokone (🏰3) | |
  | 🐝 Pesä | jättiampiainen | lohikäärmeenpoikanen (🏰3) | |
  | 🗿 Kutsupiiri (kutsut) | tulihenget | maaelementaalit | maajättiläinen, tulilohikäärme |

  Kun joukkokatto on täynnä, parempi rakennus kouluttaa linnan lähellä olevat vanhat joukot uudelleen. Kutsutut olennot
  eivät vie paikkaa joukkokatosta ja katoavat ajan kuluttua. Kutsupiiri tuottaa manaa tasonsa mukaan.
- Joukot päihittävät toisiaan: keihäät pysäyttävät ratsut, ratsut ajavat ampujat ja velhot kiinni (iholla olevaa vihollista
  ammutaan puolet hitaammin), nuolet eivät pure haarniskaan, taikuus puree. Piirityskoneet ovat rakennuksia varten.
- Pikamarssi: vapaassa muodossa joukot kulkevat pitkän matkan 1,7-kertaista vauhtia, kun ne eivät ole hetkeen taistelleet.
  Hyökkäys valittua vastustajaa vastaan vie joukot suoraan linnalle; pelkkä ⚔️ vie lähimmälle vihollisen rakennukselle.
- Lisäksi 15 taikaa, linnan tasot, pajan päivitykset ja linnan kauppa 🏪 (kulta hakuiksi).
- Peli etenee vain, kun näyttö on auki, ja tallentuu laitteelle. Komentajan kaatuminen tai linnan menetys on aina häviö.
- Yksinpelissä sijaintia ei lähetetä pelipalvelimelle. Karttapalvelimet näkevät, minkä alueen kartta ja maasto haetaan.

### Kaveripeli 👥

Kaksi ihmistä, kumpikin oman valtakuntansa komentajana samalla alueella, ja halutessa 0–2 bottia. ☰ → 👥 (tai 👥 aloitusasetuksissa) luo
pelin nykyiselle alueelle. Luoja on isäntä: hän valitsee asetukset, perustaa linnansa ja lähettää linkin (`?tila=kaveri&peli=koodi`).
Kaveri saa kentän isännältä, valitsee valtakunnan ja linnan paikan (vähintään 100 m isännän linnasta), ja peli alkaa.

- Isännän laite laskee pelin (`duelSession.ts`, `DuelHost`) ja lähettää tilan kaksi kertaa sekunnissa. Kaverin laite näyttää sen
  (`RemoteGame`, `duel.ts`) ja lähettää sijaintinsa ja käskynsä. Isäntä tarkistaa jokaisen käskyn samoilla säännöillä kuin omansa.
- Käskyn vaikutus näkyy kaverilla heti ennakkoon. Käskyt ja ilmoitukset lähetetään uudelleen, kunnes toinen on kuitannut ne.
- Peli etenee vain, kun molempien näyttö on auki ja yhteys toimii. Tauon aikana kävelty matka lasketaan komentajille.
- Isännän peli tallentuu hänen laitteelleen. Kumpikin voi ladata sivun uudelleen ja jatkaa samasta linkistä. 🔁 aloittaa uuden pelin samalla linkillä.
- Yhteys kulkee HiveMQ:n ja EMQX:n kautta yhtä aikaa (`dualPubSub.ts`), joten toinen saa olla estetty. Viestit on pakattu ja salattu pelikoodilla.
  Isossa taistelussa (noin 60 joukkoa) kaverille tulee noin 12 kt/s.
- Kaverin laite saa koko pelin tilan, ja sumu piilottaa viholliset vasta näytöllä. Peli luottaa siihen, että kaveri ei huijaa.

### Käyttöliittymä (symbolit ensin)

- Napit ovat kuvakkeita. Pitkä painallus (tai hiiri napin päällä) näyttää suomenkielisen nimen, selityksen ja hinnan.
- Rakennusvalikossa rakennuksen vieressä näkyy, mitä se tuottaa tasolla 1: resurssit, joukot tai muu hyöty (`makesOf`, `src/campaign/art.ts`).
  Uusi rakennus saa kuvakkeet tiedoistaan; vain muu hyöty (esim. vartiotornin näkö) lisätään `GIVES`-listaan.
  Hinnat näkyvät symboleina (`60💰 40🔨`), puuttuva resurssi punaisena. Lukittu nappi näyttää lukon ja vaatimuksen (`🔒⭐3`, `🔒🎖️`);
  napautus lukittuun tai liian kalliiseen näyttää syyn ilmoituksena.
- Ylärivi: 💰🔨🌾🔮 ja tuotto minuutissa, ⭐ taso ja kokemuspalkki, 🔥 into, ❤️ komentaja, ⚔️ joukot, 🏰 linna, vastustajat, 🔊/🔇.
- Alarivi: 🏗️ rakenna (valitse ja napauta karttaa; kylä 🏘️ rakennetaan aina siihen, missä seisot), ⚔️ joukot (ryhmä, käsky 🚩🏰⚔️📍,
  hyökkäyksen kohde, muodostelma), ✨ taiat (latausrengas, kohdetaioille kantama kartalla), 🏰 valtakunta (linnan taso, käskyn kantama,
  pajan päivitykset, rakennusten tasot). Oman rakennuksen napautus: kunto, tuotanto ja taso. Oman joukon napautus avaa sen ryhmän käskyt.
- Ennen linnaa valitaan skenaario, oma rotu, vastustajien määrä (1–3) sekä kunkin rotu ja tyyli.

### Komentajan näkymä 📷 (AR, kokeilu)

- Alarivin 📷 avaa kameran. Puhelin vaakatasossa näyttää kartan, ja pystyyn nostettuna kameran kuvan, jonka päällä joukot, rakennukset ja kohteet
  ovat oikeissa suunnissaan (`src/ar/`). Näkymä piirtää samat asiat kuin kartta, joten komentajan näkölinja ja sumu pätevät siinäkin.
- Nosto avaa näkymän itsestään, kun sitä on käytetty kerran ja kameran lupa on voimassa. Ennen sitä nosto näyttää kehotteen, koska lupaa saa kysyä
  vain napautuksesta. Nostoksi kelpaa lähes pysty asento (alle 18° kallistus, 0,6 s), eikä se avaa mitään paneelin tai valinnan aikana (peli kertoo syyn)
  tai heti kosketuksen jälkeen. Kamera sammuu 8 s päästä laskemisesta. 📷 kytkee noston pois ja takaisin.
- Oikea maasto, talot ja puut (samat aineistot kuin 3D-näkymässä) piirretään vain syvyyspuskuriin (`view3d/occluders.ts`), joten ne peittävät
  takanaan olevat. Metsään näkee silmän korkeudella noin 25 m. GPS:n virhettä (6–15 m) lähempänä olevat puut ja seinät eivät peitä.
- Kartan fantasiarakennukset piirretään täysikokoisina oikeiden talojen päälle (alle 450 m päässä). Muut talot jäävät kameran kuvaan omina itsenään.
  Rakennus seisoo maanpintamallin korkeudella, joten mäellä oleva näkyy ylempänä. Näkymätön maa on 0,4 m + 1,5 % matkasta liian alhaalla, koska mallin
  virhe leikkaisi muuten rakennuksen tyven pois ja se näyttäisi leijuvan. 🧭 Kohdista korjaa myös pystysuunnan (`arTilt`): vedä talon alareuna oikean talon juureen.
  Rakennus katoaa, kun pelaaja on sisällä tai alle 3 m seinästä. Pelin omat rakennukset kutistuvat, jos pelaaja seisoisi muuten niiden sisällä.
- ✨ Taika (alarivin nappi kameranäkymässä) vaihtaa: 🏰 Linnat, 🔥 Taikatuli, pois. Jokainen kartan talo saa päälleen linnan tai taikatulen, joka kulkee
  talon oman pohjan ulkopuolella ja nousee räystään yli. Vain katseltavaa: peli jatkuu ennallaan. Muodot ovat tiedostossa `view3d/wonderShapes.ts` ja
  varjostimet, valo ja lataus `view3d/wonder.ts`. Valo tulee oikean auringon suunnasta, ja pimeällä ikkunat hehkuvat. Puut eivät tässä tilassa peitä,
  koska GPS:n virhe siirtäisi reiän väärään kohtaan ja paljastaisi talon. Tarkat muodot alle 100 m päässä, piirto 450 m asti.
- 🪽 Maassa / Leijuu (kokeilu, `view3d/floating.ts`) vaihtaa kaiken leijuvaksi: linna on kivisaarella 16 m korkeudella, muut rakennukset, obeliski ja kohteet
  pienemmillä saarilla matalammalla ja fantasiarakennukset oikean talon katon yläpuolella. Joukot ovat jalattomia henkiä, joiden yllä on sotalippu
  merkin sijaan. Leijuvalla ei ole kosketuskohtaa maahan, joten GPS:n heitto ei pistä silmään.
  Puut eivät tässä tilassa peitä, koska väärään kohtaan osuva reikä paljastaisi heiton. Vain ulkoasu: paikat ja säännöt ovat samat.
- Suunta (`location/orientation.ts`, `YawFuser`): kaikki liike tulee gyroskoopista. Kompassista lasketaan vain gyroskoopin ja pohjoisen ero, ja eranto lisätään.
  Ero on arvio kaikista lähiminuuttien lukemista eri ilmansuunnissa ja asennoissa, joten yksittäinen heilahdus ei näy. Puhelimen oma magneettisuus
  (tavallisin virhe, vaakatasossa ja pystyssä erilainen) ratkaistaan samalla pois sitä paremmin, mitä useampaan suuntaan puhelin on katsonut.
  Äkillinen muutos ohitetaan 6 s. Kameranäkymässä korjaus liukuu hitaasti ja mieluiten pelaajan kääntyessä. Käden tärinän tasoittaa `Steady`.
- Kompassi voi silti olla kymmeniä asteita väärässä (yläreunan 🧭 ± on arvio), joten 🧭 Kohdista näyttää talot, puut ja auringon kuvan päällä, ja kuvaa
  vedetään sivulle, kunnes ne osuvat. Sen jälkeen suunta pysyy gyroskoopin varassa, kunnes sivu menee piiloon. Korjaus siirtyy myös kartan nuoleen ja
  kelpaa puoli tuntia, koska kompassin virhe vaihtelee paikan mukaan. Suoraan kävely puhelin edessä tarkentaa suuntaa itsestään.
- Rajat: GPS:n 5 m virhe siirtää 30 m päässä olevaa hahmoa noin 10° ja 200 m päässä noin 1,5°. Selain ei kerro kameran kuvakulmaa, joten se säädetään
  kohdistuksessa (Koko, oletus 65°). Puiden lajia aineisto ei kerro, joten yksittäisen puun muoto on arvio. Autoja, ihmisiä ja uusia taloja peli ei tunne.
- Turvallisuus: kävellessä (yli 0,8 m/s) näkymä peittyy ja pyytää pysähtymään.

### Tietokoneella

Jos tarkkaa sijaintia ei tule (tietokone), peli tarjoaa tietokonetilan: 🖥️▶️ aloittaa selaimen karkeasta sijainnista,
🖥️🗺️👆 kartalta valitusta paikasta (aloitusvalikon 🧍🗺️👆 siirtää myöhemmin). Napsautus tyhjään maastoon (tai hiiren
oikea painike) kävelee komentajan siihen, W/A/S/D liikkuu kartan suunnassa, Shift juoksee ja Shift + oikea painike
siirtää heti. Liike päivittyy joka kuvassa ilman GPS-kohinaa. Uusi peli toisella alueella: ☰ → 🗺️ Uusi alue, hae paikka 🔍-kentällä
(esim. Livonsaari) ja napauta kohtaa kartalla: alue asettuu siihen. **📍 Minä** siirtää alueen ja kartan
sinne, missä oikeasti olet (GPS myös simulaatiossa). Koko (0,6–2 km) ja muoto (⬛ neliö, ▬ leveä, ▮ korkea,
⚪ pyöreä) valitaan paneelista, ja aluetta voi siirtää raahaamalla (tai ✥-kahvasta). ✏️ oma muoto alkaa nykyisen alueen
kulmista: kulmia raahataan, napautus lisää kulman lähimmälle sivulle ja ↩️ poistaa viimeksi lisätyn (enintään 2 km).
Sama valinta avautuu GPS:llä ☰ → 📍 Alue tähän. Muodon ulkopuoli on reunaa (🚫), jossa ei kuljeta. Takaisin oikeaan GPS:ään: tilarivin **Kytke päälle** (puhelin) tai ☰ → 📡 Kytke GPS.

**Aloitusasetukset** (ennen linnaa): 🌫️ näkyvyys (sumu: viholliset näkyvät vain omien joukkojen, rakennusten ja
komentajan näkölinjalla; 👁️ = kaikki näkyy), oma linna 📍 tähän (tietokonetilassa napsautus kävelee komentajan) / 👆 kartalta (napautus näyttää 🏰-paikan) / 🎲 arvottu (arvonta ja kaukainen valinta
tietokonetilassa) ja bottien linnat ⚖️ kauas / 🎲 arvotut / 🤝 samasta paikasta lähelle / 👆 itse valitut (napautetaan
jokaiselle botille paikka). Sumussa näkee kauas 🔭 vartiotornista (500 m), 👁️ paljastus -taika näyttää kaukaisen alueen
30 sekunniksi ja 🧿 näkyorbi jättää pysyvän silmän (enintään 2). Nähdyt vihollisen rakennukset jäävät muistiin.

**Komentajan näkö** (`src/campaign/sight.ts`): komentaja näkee aukealla 160 m, kukkulalta 1,5- ja vuorelta 2-kertaisen matkan.
Metsä, talot, kalliot ja mäet katkaisevat näön: metsään näkee 20–40 m, mutta kukkulalta latvojen yli. 🏰-paneelin tähystys 👁️
pidentää matkaa (160 → 200 → 250 → 300 m). Valkoinen viiva kartalla ja 3D:ssä on näköraja, ja näkemätön alue on tumma.
Joukot, rakennukset ja taiat näkevät yhä koko ympyränsä. Botit eivät käytä sumua: ne tietävät vihollisten paikat.

**Linnan ja kylän rakennusalue**: linnan ympärille (70 / 90 / 110 m linnan tason mukaan) ja valmiin kylän ympärille (katkoviivaympyrä) voi rakentaa, vaikka komentaja on kaukana.
Perusalue 45 m (komentajan oma kantama on 60 m), 🏛️ kaupungintalo kasvattaa sen 75 metriin (yksi per kylä) ja
🏯 pääkaupunki 110 metriin (+1 kulta/s, yksi per pelaaja, vaatii kaupungintalon ja linnan tason 2).

**📖 Kirjasto** (☰ → 📖 tai rakennusvalikon 📖): rakennuspolut (linnan tasot, kantama, kylä → kaupungintalo → pääkaupunki, tasot 1–3),
yksiköt rakennuksittain (oman rodun nimet ja arvot), taiat komentajan tasoittain sekä pajan päivitykset ja muodostelmat. Pelin aikana näkyy oma tilanne (✅ / 🔒).

Jokaisen valikon ℹ️-nappi näyttää nappien nimet, ja napautus kertoo selityksen tekemättä toimintoa.

### Kartan ulkoasu

- Pergamenttikartta (`src/map/fantasyLayer.ts`) piirretään tiili kerrallaan kerran: puut ovat valmiita leimoja (`treeSprites.ts`),
  läheltä (zoom 15 alkaen) jokainen puu on latvusmallista oikealla paikallaan (`canopy.ts`, `loadGrove`; kaukaa ruudusta piirretään vain korkein),
  mäkien varjostus tulee tarkasta maanpintamallista (`elevation.ts`, kaukaa ja varalla AWS Terrarium) ja paikannimet
  Cinzel-kirjasimella (`public/fonts`, SIL OFL).
- Se, saako puu tai muu symboli seistä kohdassa (ei tiellä, vedessä eikä katolla), luetaan tiilelle kerran piirretystä maskista (`masked`).
  Älä käytä puukohtaisia `isPointInStroke`-kyselyjä: kaupungissa ne pysäyttivät kartan sekunneiksi. Tiilet piirretään jonosta muutama kuvaa kohden.
- Rakennukset ja kohteet ovat piirroskuvia (`src/campaign/buildingArt.ts`), jotka piirretään kerran per rakennus, väri ja taso.
  Pieni merkki kertoo yhä, mitä rakennus tuottaa. Kaukaa (zoom alle 16) näkyvät vain merkit, linnat, kylät ja pääkaupunki.
  Uusi rakennus: lisää piirros `ART`-taulukkoon; ilman piirrosta näkyy pelkkä kuvake.
- Kevyenä pysyminen: sumu piirretään puolikkaalla tarkkuudella, ei koko ruudun sekoitustiloja (`mix-blend-mode`), ja jatkuvat
  animaatiot käyttävät vain `transform`-ominaisuutta. 3D:ssä rakennuksen osat yhdistetään materiaaleittain, ja puhelimella
  tarkkuus on enintään 1,5-kertainen. 3D-maaston pinta (peltotilkut, tien reunat), taivas, meri ja vuoret: `src/view3d/scenery.ts`.
  3D-kasvit: `src/view3d/flora.ts`; ne piirretään lohkoittain, joten näkymän ulkopuoliset jäävät pois. Puhelimella koko alueen
  varjot piirretään kerran yhteen kuvaan ja uudestaan vain, kun rakennus nousee, valmistuu tai katoaa (`stale`).

### 3D-näkymä

🏔️-nappi (oikealla ylhäällä) vaihtaa kartan 3D-näkymään ja 🗺️ takaisin; valinta muistetaan laitteella.
Maasto piirretään oikeasta maanpinnasta (2 m malli) korkeuserot 1,7-kertaisina, ja pinnan väri
tulee pelin omasta maastoruudukosta. Pinta on puhelimella noin 5 m ja tietokoneella 2,5 m ruutuina, ja pienemmät muodot (ojat, kivet)
näkyvät valaistuksessa (`normalTexture`). Puut ovat oikeita: jokainen latvusmallin huippu on puu oikealla paikallaan ja oikean korkuisena
(`src/map/trees.ts`), mutta laji on arvottu. Rakennukset ovat rosoisia kallioita, joiden pohja on oikean
talon muotoinen (`src/map/crag.ts`), ja osa on fantasiarakennuksia: temppeli, velhoakatemia, linnake, kauppahalli, majatalo tai noidan torni.
Lajin ratkaisee oikean talon käyttö (kirkko, koulu, kauppa…) ja muilla arpa (`src/map/landmarks.ts`). Rakennus kootaan talon pohjan, suunnan ja koon mukaan
(`src/map/fantasyBuildings.ts`), ja se on este kuten kalliokin. Toiminnot: `src/campaign/places.ts`. 2D-kartta käyttää samoja muotoja. Korkeus on arvio,
jos OpenStreetMap ei tiedä sitä. Jos jokin lähde ei vastaa, käytetään arvottuja puita, yksinkertaisia kalliopylväitä tai karkeampaa pintaa.
Puhelimella piirtotarkkuus laskee itsestään, jos kuvataajuus jää alle noin 22:n. Näin 3D näyttää juuri sen,
minkä mukaan joukot liikkuvat. Joukkojen hahmot piirretään instansseina (kilvet muodostelman mukaan, legioonalla
katto), ja kaukaa joukot näkyvät kuvakkeina. Hiiren vasen veto siirtää, oikea veto kääntää ja rulla zoomaa;
napautus toimii kuten kartalla (rakentaminen, valinta, kävely). ◎ keskittää komentajaan. Koodi: `src/view3d/world3d.ts`
(three.js, ladataan vasta kun 3D avataan).

Hahmot, kylät, kaupungintalot, pääkaupungit ja puut ovat Kingdoms of Magicin teksturoituja 3D-malleja
(`public/models/`, `src/view3d/models.ts`). Mallit ladataan vasta, kun 3D avataan (yhteensä noin 2,5 Mt, sen jälkeen
välimuistista); siihen asti näkyvät yksinkertaiset muodot. Mallien siniset kankaat ja katot värjätään valtakunnan
värillä, ja jokaisen hahmon jaloissa on värirengas. Jokaisesta mallista on kolme tarkkuutta: kaukaiset hahmot ja
puut piirretään kevyempinä, kaukaisimmat puut kevyinä kerrosmuotoina (`flora.ts`; vaihto liukuu puittain, metsässä 1–3 puuta per ruutu). Puhelimella hahmot ovat aina kevyempiä ja kaikki puut kerrosmuotoja.
Mallit pakataan Kingdoms of Magic -reposta komennolla `node tools/pack-models.mjs <kingdoms-of-magic/public/models>`
(kääntää mallit kulkusuuntaan, tekee tarkkuustasot ja pienentää tekstuurit 256 px:iin).

### Bottiottelu

☰ → 🤖 Bottiottelu tai `?tila=botit`: 2–4 bottivaltakuntaa pelaa keskenään pelialueen oikeassa maastossa. Nopeus ⏸️ 1× 4× 16×,
👁 seuraa valtakuntaa (myös ylärivin kortista tai joukkoa napauttamalla). Lopussa sijoitukset ja tilastot, 🔁 uusi ottelu.
GPS ei vaikuta otteluun, eikä ottelua tallenneta.

### Tasapainosimulaattori

`npm run sim` pelaa botteja keskenään satunnaisilla kartoilla ilman näyttöä ja tulostaa voittoprosentit tyyleittäin ja
roduittain, otteluiden keston ja rakennetut rakennukset. Muuttujat: `SIM_GAMES` (oletus 30), `SIM_MODE=styles|races|fixed|waves`,
`SIM_STYLES=rush,turtle,mobile` (fixed), `SIM_MAX` (aikaraja sekunteina, oletus 2400), `SIM_FROM` (aloituskohta rinnakkaisia ajoja varten),
`SIM_RELAY=0` (käskyt perille heti), `SIM_GOAL=conquest|obelisk|crown|points` ja `SIM_LENGTH=short|normal|long` (voittotapa).

- `node tools/sim.mjs 120 styles`: iso mittaus kaikilla ytimillä. `node tools/sim.mjs 96 tiers` kertoo, kannattaako pidemmälle
  rakentaminen: kolme samanlaista bottia, joista yhden linna saa kasvaa tasolle 1, toisen 2 ja kolmannen 3.
- `node tools/sim.mjs 48 waves`: loputtomat aallot, yksi botti kerrallaan. Kertoo, mihin aaltoon pelit päättyvät (mediaani 9, vaihtelu 6–11).
- `npm run sim:arena`: jokainen joukko jokaista vastaan samalla hinnalla ja samalla määrällä. `balance.test.ts` vahtii tärkeimmät
  tulokset (vastajoukot toimivat, ylempi taso voittaa alemman) jokaisessa testiajossa.

`src/campaign/`: `campaignView.ts` (pelinäkymä: silmukka, kartan napautukset, ylä- ja alarivi), `viewPanels.ts` (paneelit),
`viewKit.ts` (kuvakenapit, vihjeet, ilmoitukset), `viewMap.ts` (rakennukset, kohteet, alueet kartalla),
`squadLayer.ts` (joukot pikkuhahmoina), `fxLayer.ts` ja `sfx.ts` (efektit ja äänet), `ai.ts` (botit), `sim.ts` (simulaattori).

`src/campaign/`: `terrain.ts` (maasto, reitinhaku), `relief.ts` (korkeuserot), `combat.ts` (Kingdomsin taistelu), `scenario.ts` (kohteet), `vectorTiles.ts` (maaston haku), `content.ts` (yksiköt, rakennukset, loitsut, säännöt), `rules.ts` (moottori, tila pelkkää JSONia),
`campaignView.ts` (kartta ja napit).

## Moninpeli

Pelit erotetaan linkin pelikoodilla: `...?peli=abc123`. Ilman koodia jatketaan edellistä peliä tai luodaan
uusi. ☰ → 🔗 Jaa abc123 jakaa linkin muille.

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

Avaa `?sim=1` tai valitse ☰ → 📡 GPS päällä ja vahvista toisella painalluksella. Puhelimella yläreunassa lukee silloin
koko ajan "GPS pois päältä", ja viereinen **Kytke päälle** palauttaa GPS:n (myös ☰ → 📡 Kytke GPS). GPS-pelillä ja simulaatiolla
on omat tallennuksensa, joten GPS-peli jatkuu siitä, mihin se jäi. Jos selain on evännyt sijaintiluvan, tilarivin **Korjaa** näyttää ohjeen. Liiku W/A/S/D, käänny Q/E, Shift juoksee.
Puhelimella näytön nuolinapit. Pitkä painallus / hiiren oikea nappi kartalla siirtää pelaajan.

## Pelialue

Uudessa pelissä alue luodaan ensimmäisen pelaajan ympärille (1 km × 1 km) ja jaetaan kaikille.
Siirto: ☰ → 📍 Alue tähän (kaksi painallusta); muutos näkyy kaikilla pelaajilla.

## Karttalähteet

☰ → 🎨 (karttapohja) → **Ilmakuva**: tarkka ilmakuva 2D-karttana, ja 3D-näkymässä se levitetään korkeusmallin päälle (`src/map/aerial.ts`,
`photoMaterial` tiedostossa `src/view3d/scenery.ts`). Kuva on Esrin World Imagery -palvelusta ilman avainta, enintään zoom 19; jos tarkinta tiiltä
ei ole, käytetään karkeampaa. 3D:ssä koko alueen kuva on yksi tekstuuri (puhelin 3072 px, tietokone 4096 px, 1 km alueella noin 0,3 m/pikseli).
Esrin ehdot: ilmainen käyttö edellyttää maksutonta ArcGIS-kehittäjätiliä, ei tuloja sovelluksesta ja alle miljoona tiiltä kuussa.
MML:n avoin WMTS-ortokuva on selaimen projektiossa enintään zoom 16 (Suomessa noin 1,2 m/pikseli).

Oletus on pergamenttikartta, joka piirretään OpenStreetMapin vektoritiedoista (`src/map/fantasyLayer.ts`).
Metsät, pellot ja kosteikot tulevat Suomessa SYKEn CORINE-maanpeitekartasta 2024 (20 m, CC BY 4.0, `src/map/landCover.ts`), koska OpenStreetMapista ne puuttuvat monin paikoin. Tavallisen katukartan saa valikosta. MML:n ilmakuva ja maastokartta saa käyttöön asettamalla `VITE_MML_API_KEY`
tiedostoon `.env.local` (ei versionhallintaan).
