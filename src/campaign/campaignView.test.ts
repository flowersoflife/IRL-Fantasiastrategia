// @vitest-environment jsdom
import L from 'leaflet';
import { assert, beforeEach, test, vi } from 'vitest';
import { GameArea } from '../core/gameArea';
import { CampaignView } from './campaignView';
import { Grid } from './terrain';
import type { CampaignState } from './rules';

vi.mock('./vectorTiles', () => ({ fetchTerrain: async (_: unknown, size: number) => new Grid(size) }));
vi.mock('./relief', async (orig) => ({ ...(await orig<typeof import('./relief')>()), fetchRelief: async (_: unknown, size: number) => new Uint8Array((size / 10) ** 2) }));

const C = { lat: 61, lon: 24 }, area = new GameArea(C, 1000);
let map: L.Map, view: CampaignView, toasts: string[], now = 0;
const sheet = () => document.querySelector('.sheet')!;
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('.sheet .menu-item')];
const press = (text: string | RegExp) => {
  const b = buttons().find((x) => (typeof text === 'string' ? x.textContent!.includes(text) : text.test(x.textContent!)));
  assert.ok(b, `nappi puuttuu: ${text}; näkyvissä: ${buttons().map((x) => x.textContent).join(' | ')}`);
  assert.ok(!b.disabled, `nappi ei käytössä: ${b.textContent}`);
  b.click();
};
const tap = (x: number, y: number) => { const p = area.toGeo({ x, y }); map.fire('click', { latlng: L.latLng(p.lat, p.lon) }); };
const pass = (seconds: number) => { for (let t = 0; t < seconds; t++) { now += 1000; view.update(C, 5); } };
const saved = () => JSON.parse(localStorage.getItem('testi')!) as CampaignState;

beforeEach(async () => {
  document.body.innerHTML = '<div id="map"></div><div id="hud"></div>';
  localStorage.clear();
  toasts = [];
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  map = L.map('map').setView([C.lat, C.lon], 17);
  view = new CampaignView(map, document.getElementById('hud')!, (t) => void toasts.push(t), 'testi');
  await view.setArea(area);
  view.update(C, 5);
});

test('linnan perustaminen aukeaa heti, ja rakennusvalikosta saa kasarmin kartalle', () => {
  assert.match(sheet().textContent!, /Perusta linnasi/);
  press('missä seison');
  pass(12);
  assert.match(document.querySelector('.stats')!.textContent!, /🏰 60 /);
  view.openBuild();
  assert.equal(buttons().length, 11);
  press('Kasarmi');
  tap(0, 200);
  assert.match(toasts.at(-1)!, /Liian kaukana/);
  tap(40, 0);
  assert.match(toasts.at(-1)!, /Kasarmi: rakentaminen aloitettu/);
  pass(60);
  const s = saved();
  assert.ok(s.buildings.some((b) => b.type === 'barracks'));
  assert.ok(s.units.some((u) => u.type === 'sword'));
  assert.ok(document.querySelector('.piece.warlord'), 'Gorak näkyy kartalla');
  assert.match(document.querySelector('.piece.building em')!.textContent!, /Linna/);
});

test('joukot saavat käskyn valikosta ja kartalta', () => {
  press('missä seison');
  pass(10);
  view.openBuild();
  press('Kasarmi');
  press('missä seison');
  pass(40);
  view.openArmy();
  press('Puolustakaa linnaa');
  pass(6);
  assert.equal(saved().orders.sword.type, 'home');
  view.openArmy();
  [...document.querySelectorAll<HTMLButtonElement>('.chip')][1].click();
  press('Menkää paikkaan');
  tap(-100, -50);
  pass(6);
  const { sword, archer } = saved().orders;
  assert.ok(sword.type === 'move' && Math.abs(sword.x + 100) < 1 && Math.abs(sword.y + 50) < 1);
  assert.equal(archer.type, 'home');
  assert.ok(document.querySelector('.piece.flag'));
  tap(40, -200);
  press('Joukot tänne');
  pass(6);
  assert.equal(saved().orders.archer.type, 'move');
});

test('uusi peli palaa alkuun ja skenaarion voi valita uudelleen', () => {
  press('missä seison');
  pass(12);
  assert.equal(saved().phase, 'play');
  view.newGame();
  assert.match(sheet().textContent!, /Perusta linnasi/);
  [...document.querySelectorAll<HTMLButtonElement>('.chip')].find((c) => c.textContent === 'Aarteenetsintä')!.click();
  press('missä seison');
  pass(6);
  const s = saved();
  assert.equal(s.scenario, 'treasure');
  assert.equal(s.buildings.filter((b) => b.type === 'castle').length, 1);
});
