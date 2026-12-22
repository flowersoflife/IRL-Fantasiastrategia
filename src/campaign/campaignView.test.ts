// @vitest-environment jsdom
import L from 'leaflet';
import { assert, beforeEach, test, vi } from 'vitest';
import { GameArea } from '../core/gameArea';
import { CampaignView } from './campaignView';
import { Grid } from './terrain';
import { BUILD_MENU, type CampaignState } from './rules';

vi.mock('./vectorTiles', () => ({ fetchTerrain: async (_: unknown, size: number) => new Grid(size) }));
vi.mock('./relief', async (orig) => ({ ...(await orig<typeof import('./relief')>()), fetchRelief: async (_: unknown, size: number) => new Uint8Array((size / 10) ** 2) }));

const C = { lat: 61, lon: 24 }, area = new GameArea(C, 1000);
let map: L.Map, view: CampaignView, now = 0;
const toasts = () => [...document.querySelectorAll('.cv-toast')].map((t) => t.textContent!);
const btn = (key: string) => {
  const b = document.querySelector<HTMLElement>(`[data-k="${key}"]`);
  assert.ok(b, `nappi puuttuu: ${key}; näkyvissä: ${[...document.querySelectorAll<HTMLElement>('[data-k]')].map((x) => x.dataset.k).join(' ')}`);
  return b;
};
const press = (key: string) => btn(key).click();
const tap = (x: number, y: number) => { const p = area.toGeo({ x, y }); map.fire('click', { latlng: L.latLng(p.lat, p.lon) }); };
const pass = (seconds: number, step = 1) => { for (let t = 0; t < seconds; t += step) { now += step * 1000; view.update(C, 5); } };
const saved = () => JSON.parse(localStorage.getItem('testi')!) as CampaignState;

async function makeView(mode: 'solo' | 'bots' = 'solo') {
  document.body.innerHTML = '<div id="map"></div><div id="hud"></div>';
  map = L.map('map').setView([C.lat, C.lon], 17);
  view = new CampaignView(map, document.getElementById('hud')!, 'testi', { mode });
  await view.setArea(area);
  now += 1000;
  view.update(C, 5);
}

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(performance, 'now').mockImplementation(() => now);
});

test('asetukset, linnan perustus, rakennusvalikko ja rakennuksen paikka kartalta', async () => {
  await makeView();
  assert.ok(document.querySelector('.cv-setup'), 'asetukset näkyvät ennen linnaa');
  press('n:3');
  assert.equal(document.querySelectorAll('[data-k^="rr:"]').length, 3, 'kolme vastustajaa');
  press('found:here');
  const g = view.game!;
  assert.equal(g.s.phase, 'play');
  assert.equal(g.s.factions.length, 4);
  assert.ok(g.castleOf(0) && g.castleOf(1) && g.castleOf(3), 'kaikilla linna');
  pass(12);
  assert.match(document.querySelector('.cv-top')!.textContent!, /💰/);
  press('a:build');
  assert.ok(document.querySelector('.cv-build'));
  assert.equal(document.querySelectorAll('.cv-build [data-k^="b:"]').length, BUILD_MENU.length);
  press('b:farm');
  assert.ok(document.querySelector('.cv-pick'), 'paikan valinta');
  tap(0, 300);
  assert.match(toasts().join(' '), /📏/, 'liian kaukana');
  tap(40, 0);
  assert.ok(g.s.buildings.some((b) => b.type === 'farm' && b.side === 0), 'maatila rakenteilla');
  assert.notOk(document.querySelector('.cv-pick'));
  pass(6);
  assert.ok(saved().buildings.some((b) => b.type === 'farm'), 'tallentuu');
  // Oman rakennuksen napautus avaa sen paneelin.
  tap(40, 0);
  assert.ok(document.querySelector('.cv-building'));
});

test('joukoille käsky ja muodostelma, taika', async () => {
  await makeView();
  press('n:1');
  press('found:here');
  const g = view.game!;
  pass(10);
  const castle = g.castleOf(0)!;
  for (let k = 0; k < 3; k++) g.spawn('sword', 0, castle);
  g.spawn('archer', 0, castle);
  press('a:army');
  press('o:attack');
  assert.equal(g.f(0).orders.inf.type, 'attack');
  press('g:inf');
  press('o:home');
  assert.equal(g.f(0).orders.inf.type, 'home');
  assert.equal(g.f(0).orders.ranged.type, 'attack');
  press('f:legion');
  assert.equal(g.f(0).formation.inf, 'loose', 'legioona lukittu ilman sotakoulua');
  assert.match(toasts().join(' '), /🔒🎖️/);
  press('o:move');
  tap(30, 30);
  const o = g.f(0).orders.inf;
  assert.ok(o.type === 'move' && Math.abs(o.x - 30) < 1 && Math.abs(o.y - 30) < 1, 'paikka kartalta');
  assert.equal(g.f(0).orders.ranged.type, 'attack', 'muut ryhmät ennallaan');
  // Parannus komentajan ympärille.
  g.f(0).mana = 50;
  press('a:spells');
  press('s:heal');
  assert.ok((g.f(0).spellCd.heal ?? 0) > 0, 'parannus taiottu');
  // Tulipallo vaatii kohteen kartalta.
  press('s:fireball');
  assert.ok(document.querySelector('.cv-pick'));
  tap(20, 0);
  assert.ok((g.f(0).spellCd.fireball ?? 0) > 0, 'tulipallo taiottu');
});

test('bottiottelu: kolme bottia, nopeus 16× ja peli etenee', async () => {
  await makeView('bots');
  assert.ok(document.querySelector('.cv-bots'), 'ottelun asetukset');
  assert.equal(document.querySelectorAll('[data-k^="rr:"]').length, 3);
  press('bots:start');
  const g = view.game!;
  assert.equal(g.s.mode, 'bots');
  assert.equal(g.s.phase, 'play');
  assert.equal(document.querySelectorAll('.cv-king').length, 3);
  press('sp:16');
  const buildings = g.s.buildings.length;
  for (let k = 0; k < 400 && g.s.time < 120; k++) { now += 100; view.update(null, Infinity); }
  assert.ok(g.s.time >= 120, `aikaa kului ${g.s.time}`);
  assert.ok(g.s.buildings.length > buildings + 2, 'botit rakentavat');
  press('follow');
  assert.match(btn('follow').textContent!, /👁./u);
  assert.equal(localStorage.getItem('testi'), null, 'bottiottelua ei tallenneta oman pelin paikalle');
});

test('vanhan moottorin tallennus ei kaada: uusi peli samalla maastolla', async () => {
  const n = 100, cells = '4'.repeat(n * n);
  localStorage.setItem('testi', JSON.stringify({ v: 2, center: C, size: 1000, cells, relief: '0'.repeat(n * n), phase: 'play', commander: { x: 0, y: 0 } }));
  await makeView();
  const g = view.game!;
  assert.equal(g.s.v, 3);
  assert.equal(g.s.phase, 'setup');
  assert.equal(g.grid.cells[0], 4, 'maasto säilyi');
  assert.ok(document.querySelector('.cv-setup'));
});

test('tallennettu peli jatkuu', async () => {
  await makeView();
  press('found:here');
  pass(5);
  const id = view.game!.castleOf(0)!.id;
  await makeView();
  assert.equal(view.game!.s.phase, 'play');
  assert.equal(view.game!.castleOf(0)!.id, id);
});

test('käskyt kulkevat komentajalta: ilmoitus viestinviejästä, ja asetuksen voi ottaa pois', async () => {
  await makeView();
  press('n:1');
  press('found:here');
  const g = view.game!;
  assert.equal(g.s.relay, true, 'oletuksena päällä');
  pass(10);
  const castle = g.castleOf(0)!, enemy = g.castleOf(1)!;
  g.spawn('sword', 0, { x: castle.x - Math.sign(enemy.x || 1) * 300, y: castle.y });
  press('a:army');
  press('o:home');
  assert.match(toasts().join(' '), /📯 \d+✅ 1🐎/u);
  assert.equal(g.s.couriers!.length, 1);
  assert.match(btn('g:all').textContent!, /📯1/u);
  await makeView();
  localStorage.clear();
  await makeView();
  press('relay:off');
  press('found:here');
  assert.equal(view.game!.s.relay, false);
});

test('kartta edellä: asetusten välilehti piiloutuu, ja uuden alueen valinta on kahdella rivillä', async () => {
  await makeView();
  const shown = () => [...document.querySelectorAll('.cv-body > .cv-row:not(.hidden) [data-k]')].map((e) => (e as HTMLElement).dataset.k!);
  assert.ok(shown().includes('n:2') && !shown().includes('fog:on'), 'vain avoin välilehti näkyy');
  press('tab:rules');
  assert.ok(shown().includes('fog:on') && !shown().includes('n:2'));
  press('fog:off');
  assert.ok(shown().includes('fog:on'), 'valinta ei vaihda välilehteä');
  press('tab:rules');
  assert.deepEqual(shown(), [], 'avoimen välilehden napautus vapauttaa kartan');
  assert.ok(btn('found:here'), 'aloitus näkyy silti');
  let made: GameArea | null = null;
  view.newAreaFlow((a) => { made = a; });
  assert.equal(document.querySelectorAll('.cv-area .cv-row').length, 2);
  assert.notOk(document.querySelector('.cv-search'), 'haku avautuu vasta 🔍-napista');
  press('area:search');
  assert.ok(document.querySelector('.cv-search'));
  press('area:search');
  press('area:size:600');
  press('area:go');
  assert.equal(made!.sizeMeters, 600);
  // 📍 Minä: alue siirtyy omaan paikkaan; myöhässä tullut sijainti ei enää vaikuta.
  let arrive: ((c: { lat: number; lon: number }) => void) | null = null;
  view.locate = (on) => { arrive = on; };
  view.newAreaFlow((a) => { made = a; });
  press('area:here');
  arrive!({ lat: 61.5, lon: 23.8 });
  press('area:go');
  assert.deepEqual(made!.center, { lat: 61.5, lon: 23.8 });
  arrive!({ lat: 62, lon: 24 });
  assert.notOk(document.querySelector('[data-k="area:go"]'), 'valinta pysyy suljettuna');
});

test('voittotapa valitaan asetuksissa ja näkyy pelin yläreunassa', async () => {
  await makeView();
  assert.ok(document.querySelector('.cv-win-len.hidden'), 'valloituksella ei ole pituutta');
  press('goal:crown');
  press('len:short');
  assert.match(btn('len:short').textContent!, /2 min/);
  press('found:here');
  const g = view.game!;
  assert.equal(g.s.goal, 'crown');
  assert.equal(g.s.goalLength, 'short');
  const o = g.s.sites.find((x) => x.kind === 'obelisk')!;
  pass(3);
  assert.match(btn('goal').textContent!, /💤2:5\d.*m/u, 'uniaika ja matka');
  tap(o.x, o.y);
  assert.match(document.querySelector('.cv-info')!.textContent!, /💤/u);
  await makeView();
  assert.equal(view.game!.s.goal, 'crown', 'tallentuu');
  assert.ok(document.querySelector('[data-k="goal"]'));
});
