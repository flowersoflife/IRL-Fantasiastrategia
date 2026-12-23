import './style.css';
import { CampaignView } from './campaign/campaignView';
import { GameArea } from './core/gameArea';
import { bearingDegrees, distanceMeters } from './core/geo';
import { Player } from './game/player';
import { TowerRules } from './game/rules';
import { TEAM_NAMES, type Tower } from './game/tower';
import { declination } from './location/attitude';
import { DeviceHeadingProvider } from './location/deviceHeading';
import { DeviceLocationProvider } from './location/deviceLocation';
import { SimulatedProvider } from './location/simulated';
import { Storage } from './location/storage';
import type { HeadingProvider, LocationProvider } from './location/types';
import { MapView } from './map/mapView';
import { TILE_SOURCES } from './map/tileSources';
import { gameLink, newGameCode, normalizeGameCode } from './net/gameCode';
import { GameSync } from './net/gameSync';
import { DuelGuest, DuelHost } from './campaign/duelSession';
import { DualPubSub } from './net/dualPubSub';
import { BROKERS, MqttPubSub } from './net/mqttPubSub';
import { MqttTowerRepository } from './net/mqttTowerRepository';
import { MemoryBroker, type PubSub } from './net/pubsub';
import { deriveGameKeys, EncryptedPubSub } from './net/encryptedPubSub';
import { LocalTowerRepository, type TowerRepository } from './net/towerRepository';
import { Hud } from './ui/hud';
import { BUILD, watchUpdates } from './ui/update';

/*
 * Kompositiojuuri: valitsee sijaintilähteen (GPS tai simulaatio), kytkee kartan, tornit, moninpelin ja käyttöliittymän.
 * Osoitteen parametrit:
 *   ?peli=koodi  pelikoodi (puuttuessa jatketaan edellistä peliä tai luodaan uusi)
 *   ?sim=1       simulaatio (myös valikosta)
 *   ?verkko=0    ei palvelinta: tornit vain tällä laitteella (kehitys)
 *   ?tila=kaveri&peli=koodi  strategiapeli kahdelle: linkin luonut laite on isäntä, muut liittyvät kaverina
 *   ?tila=yksin | botit | moni  strategiapeli bottivaltakuntia vastaan (oletus), bottiottelu katsottavana
 *                (botit keskenään saman alueen maastossa) tai vanha tornimoninpeli (kutsulinkissä aina tila=moni)
 */
const DEFAULT_SIM_START = { lat: 60.4518, lon: 22.2666 }; // simulaation oletus, jos pelialuetta ei ole asetettu

const params = new URLSearchParams(location.search);
const simulated = params.has('sim') ? params.get('sim') !== '0' : Storage.loadSim();

const urlCode = normalizeGameCode(params.get('peli'));
const mode = params.get('tila');
// Vanha pelikoodi osoitteessa ei saa viedä huomaamatta tornimoninpeliin, josta strategiapelin rakennukset puuttuvat.
const solo = mode !== 'moni';
const bots = mode === 'botit';
/** Kaveripelin koodi. Isäntä on laite, joka loi koodin. */
const friendCode = mode === 'kaveri' ? urlCode : null;
const friendHost = !!friendCode && Storage.loadFriendCode() === friendCode;
/** Isännän peli saa olla auki vain yhdessä välilehdessä, muuten kaveri saisi kahta eri peliä. */
const alone = !friendHost || !navigator.locks || await new Promise<boolean>((ok) => {
  void navigator.locks.request(`tornipeli.kaveri.${friendCode}`, { ifAvailable: true }, (lock) => { ok(!!lock); return lock ? new Promise<void>(() => {}) : undefined; });
});
const GAME_ID = friendCode ? `kaveri-${friendCode}` : solo ? (simulated ? 'yksinpeli-sim' : 'yksinpeli') : urlCode ?? normalizeGameCode(Storage.loadLastGame()) ?? newGameCode();
if (!solo) Storage.saveLastGame(GAME_ID);
if (!solo && urlCode !== GAME_ID) {
  const u = new URL(location.href);
  u.searchParams.set('peli', GAME_ID);
  history.replaceState(null, '', u);
}

let area: GameArea | null = friendCode && !friendHost ? null : Storage.loadArea(GAME_ID);
const player = Player.loadOrCreate();
// Yksinpelissä sijaintia ei lähetetä pelipalvelimelle.
const offline = solo || params.get('verkko') === '0';
// Palvelimella peli näkyy vain pelikoodista johdettuna tunnisteena, ja viestit ovat salattuja.
const keys = await deriveGameKeys(GAME_ID);
const net: PubSub = offline ? new MemoryBroker().client() : new EncryptedPubSub(new MqttPubSub(), keys.key);
const towersRepo: TowerRepository = offline ? new LocalTowerRepository() : new MqttTowerRepository(net);
const friendKeys = friendCode && alone ? await deriveGameKeys(friendCode) : null;
const friendNet = friendKeys && new DualPubSub(BROKERS.map((b) => new MqttPubSub([b])));
const duel = !friendKeys || !friendNet ? null : friendHost ? new DuelHost(friendNet, friendKeys.roomId, friendKeys.key)
  : new DuelGuest(friendNet, friendKeys.roomId, friendKeys.key, player.id, {
    area: (a) => {
      applyArea(a, false);
      mapView.fitArea(a);
      // Tietokonetilassa komentaja aloittaa alueelta, vaikka edellinen peli olisi ollut muualla.
      if (sim && !(sim.current && a.contains(sim.current.coord))) campaign?.jump(a.innerPoint());
    },
    game: (g) => campaign?.receiveGame(g),
  });
const sync = new GameSync(net, keys.roomId, player.id);
let towers: Tower[] = [];
const savedTiles = localStorage.getItem('tornipeli.tiles');
let tileIndex = Math.max(0, TILE_SOURCES.findIndex((t) => t.id === savedTiles));

let loc: LocationProvider;
let heading: HeadingProvider;
let sim: SimulatedProvider | null = null;
if (simulated) {
  // Aloitus tallennetusta paikasta, jos se on alueella (oma paikka voi olla alueen reunalla), muuten alueen keskeltä.
  const saved = Storage.loadSimStart();
  sim = new SimulatedProvider(saved && (!area || area.contains(saved)) ? saved : area?.center ?? saved ?? DEFAULT_SIM_START);
  if (solo) {
    // Tietokonetila: ei GPS-kohinaa eikä suodatinviivettä, sijainti päivittyy joka kuvassa.
    sim.gpsNoise = 0;
    sim.headingNoise = 0;
    sim.applyFilters = false;
    sim.gpsInterval = 0.05;
  }
  loc = sim;
  heading = sim;
} else {
  loc = new DeviceLocationProvider();
  heading = new DeviceHeadingProvider();
}

const mapView = new MapView(document.getElementById('map')!);
if (tileIndex > 0) mapView.setTileSource(TILE_SOURCES[tileIndex]);
const needsCompassPermission =
  !simulated && typeof (DeviceOrientationEvent as unknown as { requestPermission?: unknown }).requestPermission === 'function';

const hudRoot = document.getElementById('hud')!;
const hud = new Hud(hudRoot, {
  build: () => void buildTower(),
  army: () => undefined,
  recenter: () => { if (!campaign?.recenter()) { if (bots) fitArea(); else mapView.recenter(); } },
  setAreaHere,
  toggleTeam: () => {
    player.team = player.team === 'red' ? 'blue' : 'red';
    player.save();
    refreshMenu();
  },
  cycleTiles: () => {
    tileIndex = (tileIndex + 1) % TILE_SOURCES.length;
    mapView.setTileSource(TILE_SOURCES[tileIndex]);
    campaign?.setPhoto(TILE_SOURCES[tileIndex]);
    try { localStorage.setItem('tornipeli.tiles', TILE_SOURCES[tileIndex].id); } catch { /* ei tallennusta */ }
    refreshMenu();
  },
  toggleSim,
  retryGps,
  enableCompass: async () => {
    await heading.requestPermission();
    heading.start();
    refreshMenu();
  },
  calibrate: (d) => {
    heading.calibrationOffset = d === null ? 0 : heading.calibrationOffset + d;
    hud.showToast(`Kalibrointi ${Math.round(heading.calibrationOffset)}°`, 1200);
  },
  shareGame,
  friend: newFriendGame,
  newGame: () => {
    if (campaign) return campaign.newGame();
    location.href = gameLink(newGameCode());
  },
  toggleTerrain: () => campaign?.toggleTerrain(),
  toggleMode: () => {
    const url = new URL(location.href);
    url.searchParams.delete('peli');
    url.searchParams.set('tila', solo ? 'moni' : 'yksin');
    location.href = url.toString();
  },
  library: () => campaign?.library(),
  newArea: () => {
    if (!campaign) return;
    if (sim) return campaign.desktop?.chooseStart();
    // Oikealla GPS:llä: uusi alue ympärille paikan päällä, tai kaukaa valittuna tietokonetilassa.
    const here = loc.current && loc.current.accuracy <= 50 ? loc.current.coord : undefined;
    campaign.newAreaFlow((a) => {
      const cur = loc.current;
      useArea(a);
      // Olet alueella: pelataan GPS:llä. Muuten alue pelataan tietokonetilassa sen keskeltä.
      if (cur && cur.accuracy <= 50 && a.contains(cur.coord)) return;
      Storage.saveSimStart(a.innerPoint());
      Storage.saveSim(true);
      const url = new URL(location.href);
      url.searchParams.delete('sim');
      location.href = url.toString();
    }, here);
  },
  toggleBots: () => {
    const url = new URL(location.href);
    url.searchParams.delete('peli');
    url.searchParams.set('tila', bots || friendCode ? 'yksin' : 'botit');
    location.href = url.toString();
  },
}, solo, bots, friendCode ? (friendHost ? 'host' : 'guest') : null);
const campaign = solo
  ? new CampaignView(mapView.map, hudRoot, `irl-strategia.${GAME_ID}`, { mode: bots ? 'bots' : 'solo', bar: hud.slot, fitArea, recenter: () => mapView.recenter(),
    duel: duel ? { session: duel, share: () => void shareGame() } : undefined, friend: newFriendGame, goDesktop: toggleSim })
  : null;

// Kehitysversiossa näkymä konsoliin (window.__cv) testausta varten.
if (campaign) campaign.locate = locate;
campaign?.setPhoto(TILE_SOURCES[tileIndex]);
if (import.meta.env.DEV && campaign) (window as unknown as { __cv: CampaignView }).__cv = campaign;

/** GPS pois tai takaisin päälle. Kummallakin on oma tallennettu pelinsä, joten sivu ladataan uudelleen. */
function toggleSim() {
  Storage.saveSim(!simulated);
  const url = new URL(location.href);
  url.searchParams.delete('sim');
  location.href = url.toString();
}

function retryGps() {
  if (loc instanceof DeviceLocationProvider) loc.retry();
}

/** Pelaajan oikea paikka viimeksi haettuna: simulaatiossa komentaja aloittaa siitä, jos se on valitulla alueella. */
let located: GameArea['center'] | null = null;
let locating = false;

/** Hakee oikean GPS-sijainnin myös silloin, kun peli on simulaatiossa. */
function locate(on: (c: GameArea['center']) => void) {
  const found = (c: GameArea['center'], accuracy: number) => {
    located = c;
    on(c);
    hud.showToast(`📍 Olet tässä (±${Math.round(accuracy)} m)`);
  };
  const cur = loc.current;
  if (!simulated && loc.hasFix && cur && cur.accuracy <= 50 && Date.now() / 1000 - cur.time < 15) return found(cur.coord, cur.accuracy);
  if (locating) return;
  if (!('geolocation' in navigator)) return hud.showToast('Selain ei tue sijaintia');
  locating = true;
  hud.showToast('📡 Haetaan sijaintiasi…', 20000);
  navigator.geolocation.getCurrentPosition((p) => {
    locating = false;
    found({ lat: p.coords.latitude, lon: p.coords.longitude }, p.coords.accuracy);
  }, (e) => {
    locating = false;
    if (e.code === e.TIMEOUT) return hud.showToast('📡 Sijaintia ei löytynyt vielä. Yritä uudelleen, mieluiten ulkona.', 5000);
    hud.showToast('📡 Sijaintia ei saatu', 1500);
    hud.showGpsHelp(() => locate(on));
  }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 });
}

function fitArea() {
  if (area) mapView.fitArea(area);
}

/** Kaveripeli nykyisellä pelialueella. Saman alueen edellinen kaveripeli jatkuu samalla koodilla. */
function newFriendGame() {
  if (!area) return hud.showToast('Odota, että pelialue on valmis');
  const old = Storage.loadFriendCode(), was = old && Storage.loadArea(`kaveri-${old}`);
  const same = !!was && JSON.stringify(was) === JSON.stringify(area);
  const code = same ? old : newGameCode();
  if (!same) {
    // Vain yksi tallennettu kaveripeli kerrallaan: kenttä vie tilaa.
    if (old) Storage.dropGame(`kaveri-${old}`);
    Storage.saveFriendCode(code);
    Storage.saveArea(`kaveri-${code}`, area);
  }
  location.href = gameLink(code, location.href, 'kaveri');
}

async function shareGame() {
  const code = friendCode ?? GAME_ID, url = gameLink(code, location.href, friendCode ? 'kaveri' : 'moni');
  try {
    if (navigator.share) {
      await navigator.share({ title: 'IRL-Fantasiastrategia', text: friendCode ? 'Tule pelaamaan strategiapeliä: avaa linkki pelialueella' : `Liity peliin ${GAME_ID}`, url });
      return;
    }
    await navigator.clipboard.writeText(url);
    hud.showToast('Pelilinkki kopioitu leikepöydälle');
  } catch (e) {
    if ((e as Error).name !== 'AbortError') hud.showToast(url, 8000);
  }
}

function refreshMenu() {
  hud.setMenuLabels(TEAM_NAMES[player.team], TILE_SOURCES[tileIndex].name, needsCompassPermission && !heading.available);
}

function applyArea(a: GameArea, store = true) {
  area = a;
  if (store) Storage.saveArea(GAME_ID, a);
  mapView.setArea(a);
  if (bots) mapView.fitArea(a);
  void campaign?.setArea(a);
}

/** Asettaa pelialueen ja jakaa sen kaikille saman pelin pelaajille. */
function createArea(center: GameArea['center']) {
  useArea(new GameArea(center, 1000));
}

function useArea(a: GameArea) {
  applyArea(a);
  sync.publishArea(a.center, a.sizeMeters);
}

function setAreaHere() {
  const cur = loc.current;
  if (!loc.hasFix || !cur) return hud.showToast('Ei sijaintia vielä');
  if (cur.accuracy > 50) return hud.showToast(`Sijainti liian epätarkka (±${Math.round(cur.accuracy)} m). Odota hetki.`);
  // Strategiapelissä valitaan koko, muoto ja oma paikka alueella.
  if (campaign && !bots) return campaign.newAreaFlow((a) => useArea(a), cur.coord);
  createArea(cur.coord);
  if (!solo) hud.showToast('Pelialue asetettu kaikille: 1 km × 1 km ympärilläsi');
}

/** Uudessa pelissä alue luodaan ensimmäisen pelaajan ympärille, kun palvelimelta on varmistettu, ettei aluetta vielä ole. */
function maybeAutoArea() {
  if (friendCode) return;
  const cur = loc.current;
  if (area || !sync.areaSynced || !loc.hasFix || !cur || cur.accuracy > 50) return;
  createArea(cur.coord);
  if (!solo) hud.showToast('Uusi peli: pelialue luotiin ympärillesi (1 km × 1 km). Jaa linkki muille ☰-valikosta.', 6000);
}

async function buildTower() {
  const cur = loc.current;
  if (!loc.hasFix || !cur) return hud.showToast('Ei sijaintia vielä');
  if (!area) return hud.showToast('Aseta ensin pelialue (☰-valikko)');
  const { result, nearest } = TowerRules.canPlace(area, cur.coord, cur.accuracy, towers);
  switch (result) {
    case 'inaccurate':
      return hud.showToast(`Sijainti liian epätarkka (±${Math.round(cur.accuracy)} m). Odota hetki.`);
    case 'outside':
      return hud.showToast('Olet pelialueen ulkopuolella');
    case 'tooClose':
      return hud.showToast(`Liian lähellä toista tornia (${Math.round(nearest)} m, vähintään ${TowerRules.minDistance} m)`);
  }
  try {
    await towersRepo.add(keys.roomId, {
      ownerId: player.id,
      team: player.team,
      pos: cur.coord,
      radius: TowerRules.defaultRadius,
      health: 100,
      createdAt: Date.now(),
    });
    hud.showToast('Torni rakennettu!');
  } catch (e) {
    console.error(e);
    hud.showToast('Tornin tallennus epäonnistui');
  }
}

// --- Kytkennät ---
if (!alone) hud.setStatus('👥 Peli on jo auki toisessa välilehdessä. Sulje tämä.');
else if (area) applyArea(area);
else if (friendHost) location.replace(location.pathname);   // pelialue on poistettu laitteelta
else if (duel) campaign?.waitFriend();
// Bottiottelu ilman tallennettua pelialuetta eikä sijaintia: käytetään oletusaluetta (ei tallenneta oman pelin alueeksi).
if (bots) setTimeout(() => { if (!area) applyArea(new GameArea(loc.current?.coord ?? DEFAULT_SIM_START, 1000), false); }, 4000);
towersRepo.subscribe(keys.roomId, (list) => {
  towers = list;
  mapView.setTowers(list, player.id);
});

loc.onChange((s) => {
  maybeAutoArea();
  if (heading instanceof DeviceHeadingProvider) {
    heading.declination = declination(s.coord);
    if (heading.walked(s)) hud.showToast('🧭 Suunta korjattu kulkusuunnasta', 2500);
  }
});
// Komentajan näkymän 📷 kohdistus korjaa myös kartan suuntanuolen.
if (campaign) {
  campaign.sensors = heading instanceof DeviceHeadingProvider ? heading.sensors : null;
  campaign.onHeadingOffset = (d) => { heading.calibrationOffset = d; };
  campaign.onSensors = () => { if (!simulated) heading.start(); refreshMenu(); };
}

let gotSharedArea = false;
sync.onArea(
  (shared) => {
    gotSharedArea = true;
    const same = area && area.center.lat === shared.center.lat && area.center.lon === shared.center.lon && area.sizeMeters === shared.size;
    if (same) return;
    applyArea(new GameArea(shared.center, shared.size));
    if (shared.setBy !== player.id) hud.showToast('Pelialue päivittyi palvelimelta');
  },
  () => {
    // Laite muisti alueen, mutta palvelimella sitä ei ole (esim. palvelin tyhjentynyt): jaetaan se uudelleen.
    if (area && !gotSharedArea && !offline) sync.publishArea(area.center, area.sizeMeters);
    maybeAutoArea();
  }
);
sync.listenPlayers();

const netText = () =>
  net.state === 'online' ? `Peli ${GAME_ID}` : net.state === 'connecting' ? `Yhdistetään (${net.brokerName})…` : 'Ei yhteyttä, yritetään uudelleen';
net.onState(() => hud.setNet(net.state, netText()));
hud.setNet(net.state, netText());
hud.setGameCode(friendCode ?? GAME_ID);

// Oma sijainti muille 5 s välein.
setInterval(() => {
  const cur = loc.current;
  if (loc.hasFix && cur && net.state === 'online') sync.publishPresence(player.team, cur.coord);
}, 5000);

if (sim && !bots) {
  hud.bindDpad(sim.uiInput);
  mapView.onLongPress((c, shift) => {
    if (shift) {
      if (campaign) campaign.jump(c); else sim!.teleport(c);
      mapView.recenter();
      hud.showToast('📍', 1200);
    } else sim!.walkTo(c);
  });
  if (campaign) {
    // Hiirellä: napsautus tyhjään maastoon kävelee komentajan siihen; aloituspaikan voi valita kartalta.
    campaign.desktop = {
      walkTo: (c) => sim!.walkTo(c),
      target: () => sim!.walkTarget,
      ride: (on) => { sim!.clickSpeed = on ? 5 : 2.5; },
      teleport: (c) => { sim!.teleport(c); Storage.saveSimStart(c); },
      chooseStart: () => campaign.newAreaFlow((a) => {
        // Komentaja omaan oikeaan paikkaan, jos se haettiin, muuten nykyiseen tai alueen keskelle; tarkka paikka valitaan aloitusasetuksissa.
        const c = [located, sim!.current?.coord].find((p) => p && a.contains(p)) ?? a.innerPoint();
        sim!.teleport(c);
        Storage.saveSimStart(c);
        useArea(a);
        mapView.recenter();
      }),
    };
    campaign.syncDesktop();
    // Sulava liike: komentaja ja nuoli päivittyvät joka kuvassa.
    const smooth = () => {
      const cur = loc.current;
      if (cur) { mapView.setPlayer(cur.coord, heading.heading, cur.accuracy); campaign.update(cur.coord, cur.accuracy, null, cur.time); }
      requestAnimationFrame(smooth);
    };
    requestAnimationFrame(smooth);
  }
}

// Tietokoneella (tai ilman tarkkaa GPS:ää) pelialuetta ei synny: tarjotaan tietokonetila, jossa komentaja liikkuu
// hiirellä ja näppäimillä. Aloituspaikaksi selaimen karkea sijainti.
if (solo && !simulated && campaign && !friendCode) {
  const desktop = typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches;
  setTimeout(() => {
    const cur = loc.current;
    if (cur && cur.accuracy <= 50) return;
    if (area && !desktop) return;   // puhelin, jolla alue on jo: GPS tarkentuu yleensä hetken päästä
    const startDesktop = (c: GameArea['center'] | null) => {
      if (c) Storage.saveSimStart(c);
      Storage.saveSim(true);
      const url = new URL(location.href);
      url.searchParams.delete('sim');
      location.href = url.toString();
    };
    campaign.offerDesktop(cur ? `📡 ±${Math.round(cur.accuracy)} m` : '📡❓', () => startDesktop(cur?.coord ?? null),
      () => campaign.newAreaFlow((a) => { useArea(a); startDesktop(a.innerPoint()); }));
  }, desktop ? 2500 : 12000);
}

loc.start();
if (!needsCompassPermission) heading.start();
refreshMenu();

// Lupa sallittiin selaimen asetuksista: jatketaan heti ilman sivun lataamista.
if (!simulated) {
  navigator.permissions?.query({ name: 'geolocation' }).then((p) => { p.onchange = () => retryGps(); }).catch(() => { /* selain ei kerro */ });
}
const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

// Näytön päivitys ~10 kertaa sekunnissa: nuoli, tilarivi ja debug.
setInterval(() => {
  const cur = loc.current;
  // Bottiottelussa oma sijainti ei näy eikä kamera seuraa pelaajaa.
  if (cur && !bots) mapView.setPlayer(cur.coord, heading.available ? heading.heading : null, cur.accuracy);
  campaign?.update(loc.hasFix && cur ? cur.coord : null, cur?.accuracy ?? Infinity, cur?.speed ?? null, cur?.time ?? 0);
  const others = sync.otherPlayers();
  mapView.setOtherPlayers(others);

  const denied = loc instanceof DeviceLocationProvider && loc.denied;
  hud.setGps(simulated ? 'off' : denied ? 'denied' : loc.hasFix ? 'on' : 'search');
  const trouble = loc instanceof DeviceLocationProvider ? loc.trouble : null;
  let status: string | null = null;
  let action: { name: string; on: () => void } | undefined;
  const waiting = campaign?.duelStatus() ?? null;
  if (bots) status = null;
  else if (!alone) status = '👥 Peli on jo auki toisessa välilehdessä. Sulje tämä.';
  else if (waiting) status = waiting;
  else if (denied) {
    status = '📡 Sijaintilupa puuttuu';
    action = { name: 'Korjaa', on: () => hud.showGpsHelp(retryGps) };
  } else if (!loc.hasFix) status = loc.statusText;
  else if (trouble) {
    status = trouble.kind === 'weak' ? `📡 GPS epätarkka (±${trouble.accuracy} m), paikkasi ei päivity` : `📡 GPS ei vastaa (${trouble.seconds} s), paikkasi ei päivity`;
    if (trouble.kind === 'silent') action = { name: 'Yritä', on: retryGps };
  }
  else if (area && cur && !area.contains(cur.coord)) status = friendCode ? '🚫 Olet pelialueen ulkopuolella: komentaja odottaa alueen reunalla' : solo ? '🚫 Olet pelialueen ulkopuolella · ☰ 📍' : 'Olet pelialueen ulkopuolella';
  // Puhelimella GPS:n puuttuminen näkyy aina, ja sen saa takaisin samasta rivistä. Tietokoneella ilman GPS:ää pelaaminen on tavallista.
  if (simulated && !bots && touch && !waiting && alone) {
    status = `${status ? '🚫 Alueen ulkopuolella · ' : ''}📡 GPS pois: hahmo ei seuraa kävelyäsi`;
    action = { name: 'Kytke päälle', on: toggleSim };
  }
  hud.setStatus(status, action);

  const lines = [
    `Lähde: ${loc.statusText}${simulated ? ' (simulaatio)' : ''}`,
    `Kompassi: ${heading.statusText}`,
  ];
  if (loc instanceof DeviceLocationProvider) lines.push(`GPS: ${loc.signal}`);
  if (cur) {
    lines.push(`Sijainti: ${cur.coord.lat.toFixed(6)}, ${cur.coord.lon.toFixed(6)}`);
    lines.push(`Tarkkuus: ±${cur.accuracy.toFixed(0)} m (raaka ±${loc.lastRaw?.accuracy.toFixed(0) ?? '-'} m)`);
    if (area) lines.push(`Keskipisteestä: ${distanceMeters(area.center, cur.coord).toFixed(0)} m, ${bearingDegrees(area.center, cur.coord).toFixed(0)}°`);
    if (sim) lines.push(`Sim. virhe: ${distanceMeters(sim.truePosition, cur.coord).toFixed(1)} m`);
  }
  lines.push(`Suunta: ${heading.heading.toFixed(0)}° (raaka ${heading.rawHeading.toFixed(0)}°, kalibrointi ${heading.calibrationOffset.toFixed(0)}°)`);
  lines.push(`Torneja: ${towers.length}, muita pelaajia: ${others.length}`);
  lines.push(`Peli: ${GAME_ID}, palvelin: ${offline ? 'ei (paikallinen)' : net.brokerName} (${net.state})`);
  if (friendNet && duel) lines.push(`Kaveripeli: ${friendHost ? 'isäntä' : 'kaveri'}, ${friendNet.brokerName} (${friendNet.state})`);
  lines.push(`Versio: ${BUILD}`);
  hud.setDebug(lines);
}, 100);

if (import.meta.env.PROD) watchUpdates(hudRoot);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('Service worker epäonnistui', e));
}
