import { afterEach, assert, beforeEach, expect, test, vi } from 'vitest';
import { GameArea } from '../core/gameArea';
import { DualPubSub } from '../net/dualPubSub';
import { deriveGameKeys } from '../net/encryptedPubSub';
import { MemoryBroker, type PubSub } from '../net/pubsub';
import { GUEST_FID, HOST_FID, RemoteGame, runAction } from './duel';
import { DuelGuest, DuelHost } from './duelSession';
import { Game, newGame, RULES } from './rules';
import { Grid } from './terrain';

vi.setConfig({ testTimeout: 20_000 });   // viestit kulkevat oikeassa ajassa, ja julkaisupalvelin on hidas

const area = new GameArea({ lat: 60.403456, lon: 25.105678 }, 1000);
/** Oikea kello, jota voi siirtää eteenpäin. */
let skip = 0;
const now = () => Date.now() + skip;
/** Pakkaus ja salaus ovat asynkronisia: annetaan viestien kulkea. */
const settle = () => new Promise((r) => setTimeout(r, 200));

function hostGame(bots = 0): Game {
  const setups = [{ race: 'human' as const, bot: false }, { race: 'orc' as const, bot: false }, ...Array.from({ length: bots }, () => ({ race: 'elf' as const, bot: true, style: 'balanced' }))];
  const s = newGame(area.center, 1000, new Grid(1000).cells, undefined, 'mixed', setups);
  s.duel = { run: Math.random().toString(36), act: 0, bots: 'far' };
  const g = new Game(s);
  g.moveCommander(HOST_FID, { x: -300, y: 0 });
  assert.equal(g.build(HOST_FID, 'castle', { x: -300, y: 0 }), null);
  return g;
}

let keys: Awaited<ReturnType<typeof deriveGameKeys>>, guests: DuelGuest[] = [];
function guest(net: PubSub, id = 'kaveri') {
  const got: { area: GameArea | null; game: RemoteGame | null; views: number } = { area: null, game: null, views: 0 };
  const d = new DuelGuest(net, keys.roomId, keys.key, id, { area: (a) => { got.area = a; }, game: (g) => { got.game = g; got.views++; } }, now);
  guests.push(d);
  return { d, got };
}
/** Isännän näkymän yksi kuva: askel, jos peli saa edetä, ja tila matkaan. */
async function frame(h: DuelHost, g: Game, steps = 2) {
  for (let i = 0; i < steps; i++) if (h.running()) g.tick(0.25);
  h.collect(g.events.splice(0));
  skip += 1100;
  h.frame(g.fx.splice(0));
  await settle();
}

beforeEach(async () => { skip = 0; keys = await deriveGameKeys('testikoodi'); });
afterEach(() => { guests.forEach((g) => g.dispose()); guests = []; vi.restoreAllMocks(); });

async function start(bots = 0) {
  const broker = new MemoryBroker(), g = hostGame(bots), host = new DuelHost(broker.client(), keys.roomId, keys.key, now);
  host.attach(g, area);
  const { d, got } = guest(broker.client());
  d.update({ x: 300, y: 0 }, false);
  await settle();
  await frame(host, g);
  await frame(host, g);
  return { broker, g, host, d, got };
}

test('kaveri saa kentän, perustaa linnan ja peli alkaa vasta silloin', async () => {
  const { g, host, got } = await start(1);
  assert.equal(got.area?.sizeMeters, 1000);
  assert.deepEqual(got.area?.center, area.center, 'kenttä on täsmälleen samassa paikassa');
  assert.equal(got.game?.s.phase, 'setup');
  assert.equal(g.s.phase, 'setup');
  assert.equal(g.castleOf(2), undefined, 'botti odottaa kaveria');

  got.game!.join('dwarf', { x: 300, y: 0 });
  await settle();
  assert.equal(g.s.phase, 'setup', 'tuntematon rotu hylätään');
  got.game!.join('human', { x: 300, y: 0 });
  await settle();
  assert.equal(g.s.phase, 'play');
  assert.ok(g.castleOf(GUEST_FID) && g.castleOf(2));
  assert.equal(g.f(GUEST_FID).race, 'human');
  assert.notEqual(g.f(GUEST_FID).color, g.f(HOST_FID).color, 'samalla rodulla eri väri');
  await frame(host, g);
  assert.equal(got.game!.s.phase, 'play');
  assert.equal(got.game!.castleOf(GUEST_FID)?.x, g.castleOf(GUEST_FID)!.x);
});

test('liian lähelle kaveria ei voi perustaa, ja asetukset palaavat näkyviin', async () => {
  const { g, host, d, got } = await start();
  d.update({ x: -250, y: 0 }, false);
  const views = got.views;
  got.game!.join('orc', { x: -250, y: 0 });
  assert.ok(d.waiting);
  await settle();
  await frame(host, g);
  assert.equal(g.castleOf(GUEST_FID), undefined);
  assert.equal(d.waiting, false);
  assert.equal(got.views, views + 1);
  assert.ok(got.game!.events.some((e) => e.text.includes(`/${RULES.castleGap} m`)));
});

async function playing() {
  const t = await start();
  t.got.game!.join('orc', { x: 300, y: 0 });
  await settle();
  await frame(t.host, t.g);
  return { ...t, r: t.got.game! };
}

test('kaverin käsky näkyy heti, toteutuu kerran ja vain hänen valtakunnassaan', async () => {
  const { g, host, r } = await playing();
  g.f(GUEST_FID).gold = g.f(HOST_FID).gold = 1000;
  await frame(host, g, 0);
  const gold = g.f(HOST_FID).gold;
  assert.equal(r.trade(GUEST_FID), null);
  assert.equal(r.f(GUEST_FID).gold, 1000 - RULES.trade.gold, 'vaikutus näkyy ennen vastausta');
  await settle();
  await frame(host, g, 0);
  await frame(host, g, 0);
  assert.equal(g.f(GUEST_FID).gold, 1000 - RULES.trade.gold);
  assert.equal(r.f(GUEST_FID).gold, 1000 - RULES.trade.gold);
  assert.equal(g.f(HOST_FID).gold, gold);
  const castle = r.castleOf(GUEST_FID);
  await frame(host, g);
  assert.equal(r.castleOf(GUEST_FID), castle, 'avoin paneeli seuraa samaa rakennusta');
  assert.equal(runAction(g, GUEST_FID, { a: 'up', b: g.castleOf(HOST_FID)!.id }), '❓');
});

test('kadonnut käsky lähtee uudelleen', async () => {
  const { g, host, r } = await playing();
  g.f(GUEST_FID).gold = 1000;
  await frame(host, g, 0);
  const lost = vi.spyOn(host as unknown as { receive(m: object): void }, 'receive').mockImplementation(() => {});
  r.trade(GUEST_FID);
  await settle();
  assert.equal(g.f(GUEST_FID).gold, 1000);
  lost.mockRestore();
  await new Promise((ok) => setTimeout(ok, 1500));   // kaverin seuraava merkki
  assert.equal(g.f(GUEST_FID).gold, 1000 - RULES.trade.gold);
});

test('peli odottaa, kun toinen on poissa, ja kävely tauolla lasketaan', async () => {
  const { g, host, d } = await playing();
  assert.equal(host.running(), true);
  d.setHidden(true);
  await settle();
  assert.equal(host.running(), false);
  expect(host.status()).toMatch(/näyttö on kiinni/);
  skip += 60_000;
  expect(host.status()).toMatch(/ei ole yhteyttä/);
  expect(d.status()).toMatch(/ei ole yhteyttä/);
  d.update({ x: 220, y: 0 }, false);
  d.setHidden(false);
  await settle();
  assert.equal(host.status(), null);
  assert.equal(host.running(), true);
  for (let i = 0; i < 4; i++) g.tick(0.25);
  assert.ok(Math.abs(g.f(GUEST_FID).commander.x - 220) < 5, 'komentaja kulki tauon matkan');
});

test('kolmas ei pääse mukaan, ja uusi peli alkaa samasta linkistä', async () => {
  const { broker, g, host, d, got } = await playing();
  const third = guest(broker.client(), 'kolmas');
  await settle();
  await settle();
  expect(third.d.status()).toMatch(/jo kaksi pelaajaa/);
  assert.equal(third.got.game, null);
  third.d.dispose();

  const next = hostGame(), old = got.game;
  host.attach(next, area);
  d.setHidden(false);
  await settle();
  await frame(host, next);
  assert.notEqual(got.game, old);
  assert.equal(got.game!.s.phase, 'setup');
  got.game!.join('elf', { x: 300, y: 0 });
  await settle();
  assert.equal(next.s.phase, 'play');
  void g;
});

test('verkosta tulevat vialliset käskyt eivät riko peliä', async () => {
  const { g } = await playing();
  const before = JSON.stringify(g.s);
  for (const a of [null, 5, {}, { a: 'build', type: 'constructor', x: 0, y: 0 }, { a: 'build', type: 'farm', x: 1e9, y: 0 }, { a: 'build', type: 'farm' }, { a: 'cast', id: '__proto__' },
    { a: 'order', order: { type: 'move', x: 'a', y: 1 }, who: 'all' }, { a: 'order', order: { type: 'attack', fid: 99 }, who: 'all' }, { a: 'order', order: { type: 'home' }, who: 'x' },
    { a: 'form', who: 'all', id: 'x' }, { a: 'make', b: 'x', type: 'sword' }, { a: 'troops', id: 'toString' }]) assert.equal(runAction(g, GUEST_FID, a), '❓', JSON.stringify(a));
  assert.equal(JSON.stringify(g.s), before);
});

test('kun toinen ihminen kaatuu, toinen voittaa tai jatkaa botteja vastaan', async () => {
  const { g } = await playing();
  g.damage(g.castleOf(HOST_FID)!, 1e6, GUEST_FID);
  g.tick(0.25);
  assert.equal(g.s.phase, 'over');
  assert.equal(g.s.winner, GUEST_FID);

  const b = await start(1);
  b.got.game!.join('orc', { x: 300, y: 0 });
  await settle();
  b.g.damage(b.g.castleOf(HOST_FID)!, 1e6, GUEST_FID);
  b.g.tick(0.25);
  assert.equal(b.g.s.phase, 'play');
});

test('kaksi palvelinta: toinen saa puuttua, eikä sama viesti mene läpi kahdesti', async () => {
  const a = new MemoryBroker(), b = new MemoryBroker(), g = hostGame();
  const down: PubSub = { ...a.client(), state: 'offline', publishLive() {}, publish() {}, subscribe: () => () => {} };
  const host = new DuelHost(new DualPubSub([a.client(), b.client()]), keys.roomId, keys.key, now);
  host.attach(g, area);
  const { d, got } = guest(new DualPubSub([down, b.client()]));
  d.update({ x: 300, y: 0 }, false);
  await settle();
  await frame(host, g);
  await frame(host, g);
  assert.ok(got.game);

  let n = 0;
  const x = new DualPubSub([a.client(), b.client()]), y = new DualPubSub([a.client(), b.client()]);
  y.subscribe('t', () => n++);
  x.publishLive('t', '1');
  assert.equal(n, 2, 'ennen vastausta kaikkien kautta');
  x.subscribe('u', () => {});
  y.publishLive('u', '1');
  x.publishLive('t', '2');
  assert.equal(n, 3, 'sen jälkeen yhden kautta');
});
