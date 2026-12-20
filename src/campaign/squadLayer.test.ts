// @vitest-environment jsdom
import L from 'leaflet';
import { assert, describe, test } from 'vitest';
import { GameArea } from '../core/gameArea';
import {
  drawnCount, drawnMax, figureHeightPx, formationSlots, lerpAngle, newMotion, retargetMotion, sampleMotion,
  SH_BACK, SH_FRONT, SH_LEFT, SH_RIGHT, SH_ROOF, SquadLayer,
} from './squadLayer';
import type { SquadSprite } from './visualTypes';

const slot = (t: Float32Array, i: number) => ({ f: t[i * 3], r: t[i * 3 + 1], code: t[i * 3 + 2] });
const near = (a: number, b: number, eps = 1e-5) => Math.abs(a - b) < eps;

describe('muodostelmat', () => {
  test('jokaisella hahmolla oma paikka, painopiste keskellä', () => {
    for (const form of ['loose', 'shieldwall', 'legion', 'wedge'] as const) for (let n = 1; n <= 16; n++) {
      const t = formationSlots(form, n);
      assert.equal(t.length, n * 3);
      let mf = 0, mr = 0;
      for (let i = 0; i < n; i++) {
        mf += t[i * 3]; mr += t[i * 3 + 1];
        for (let j = 0; j < i; j++) assert.ok(Math.hypot(t[i * 3] - t[j * 3], t[i * 3 + 1] - t[j * 3 + 1]) > 0.2, `${form} ${n}: ${i} ja ${j} päällekkäin`);
      }
      assert.ok(near(mf / n, 0, 1e-4) && near(mr / n, 0, 1e-4), `${form} ${n} ei keskitetty`);
    }
  });

  test('järjestys edestä taakse, joten kaatuneet poistuvat takaa', () => {
    for (const form of ['loose', 'shieldwall', 'legion', 'wedge'] as const) {
      const t = formationSlots(form, 12);
      for (let i = 1; i < 12; i++) assert.ok(slot(t, i).f <= slot(t, i - 1).f + 0.4, `${form}: ${i} edellistä edempänä`);
    }
  });

  test('kilpimuuri: yksi tiivis etulinja, kilvet eteen', () => {
    const t = formationSlots('shieldwall', 8), loose = formationSlots('loose', 8);
    for (let i = 0; i < 8; i++) { assert.ok(near(slot(t, i).f, slot(t, 0).f)); assert.equal(slot(t, i).code, SH_FRONT); }
    const width = (x: Float32Array, n: number) => Math.max(...Array.from({ length: n }, (_, i) => x[i * 3 + 1])) - Math.min(...Array.from({ length: n }, (_, i) => x[i * 3 + 1]));
    // Tiivis: hahmoväli selvästi löysää pienempi.
    assert.ok(width(t, 8) / 7 < 0.6 * (width(loose, 4) / 3));
    // Isommassa joukossa takarivi nostaa kilvet katoksi.
    const big = formationSlots('shieldwall', 14);
    assert.equal(slot(big, 13).code, SH_ROOF);
    assert.ok(slot(big, 13).f < slot(big, 0).f);
  });

  test('legioona: neliö, kilvet ulospäin ja katoksena', () => {
    const t = formationSlots('legion', 9);
    const fs = new Set<string>(), rs = new Set<string>();
    for (let i = 0; i < 9; i++) { fs.add(slot(t, i).f.toFixed(3)); rs.add(slot(t, i).r.toFixed(3)); }
    assert.equal(fs.size, 3); assert.equal(rs.size, 3);
    const codes = Array.from({ length: 9 }, (_, i) => slot(t, i).code);
    assert.deepEqual(codes, [SH_FRONT, SH_FRONT, SH_FRONT, SH_LEFT, SH_ROOF, SH_RIGHT, SH_LEFT, SH_BACK, SH_RIGHT]);
    // Vasen on negatiivinen oikealle-akselilla.
    assert.ok(slot(t, 3).r < 0 && slot(t, 5).r > 0);
  });

  test('kiila: kärki edessä keskellä, rivit levenevät symmetrisesti', () => {
    const t = formationSlots('wedge', 6);
    assert.ok(near(slot(t, 0).r, 0));
    for (let i = 1; i < 6; i++) assert.ok(slot(t, i).f < slot(t, 0).f);
    assert.ok(near(slot(t, 1).r, -slot(t, 2).r));
    assert.ok(near(slot(t, 3).r, -slot(t, 5).r) && near(slot(t, 4).r, 0));
  });

  test('hahmojen määrä: katto lajin mukaan, kaatuneet vähentävät', () => {
    assert.equal(drawnCount('spear', 6, 6), 6);
    assert.equal(drawnCount('spear', 4, 6), 4);
    assert.equal(drawnCount('spear', 0, 6), 0);
    assert.equal(drawnCount('dragon', 1, 1), 1);
    assert.equal(drawnMax('ogre', 10), 3);
    // Iso joukko skaalataan, mutta viimeinen elossa oleva näkyy aina.
    assert.equal(drawnCount('spear', 24, 24), 12);
    assert.equal(drawnCount('spear', 12, 24), 6);
    assert.equal(drawnCount('spear', 1, 24), 1);
  });
});

describe('liukuma', () => {
  test('kulma kiertää lyhintä reittiä', () => {
    assert.ok(near(lerpAngle(0, Math.PI / 2, 0.5), Math.PI / 4));
    const a = lerpAngle(3, -3, 0.5); // ±π:n yli
    assert.ok(near(Math.cos(a), -1, 1e-3));
    assert.ok(near(lerpAngle(-0.1, 0.1, 0.5), 0));
  });

  test('paikka liukuu edellisestä uuteen askelen aikana', () => {
    const m = newMotion(0, 0, 0, 0);
    retargetMotion(m, 10, 0, 0, 0, 200);
    assert.equal(sampleMotion(m, 0), 0);
    assert.ok(near(m.ix, 0));
    assert.equal(sampleMotion(m, 100), 0.5);
    assert.ok(near(m.ix, 5));
    sampleMotion(m, 500);
    assert.ok(near(m.ix, 10));
  });

  test('uusi kohde kesken liukuman jatkuu ilman hyppyä', () => {
    const m = newMotion(0, 0, 0, 0);
    retargetMotion(m, 10, 0, 0, 0, 200);
    sampleMotion(m, 100);
    const x = m.ix, y = m.iy;
    retargetMotion(m, 10, 10, Math.PI / 2, 100, 200);
    sampleMotion(m, 100);
    assert.ok(near(m.ix, x) && near(m.iy, y));
    sampleMotion(m, 300);
    assert.ok(near(m.ix, 10) && near(m.iy, 10) && near(m.ih, Math.PI / 2));
  });

  test('pitkä hyppy siirtää suoraan', () => {
    const m = newMotion(0, 0, 0, 0);
    retargetMotion(m, 500, 0, 1, 0, 200);
    sampleMotion(m, 1);
    assert.ok(near(m.ix, 500) && near(m.ih, 1));
  });

  test('hahmon koko: vähintään 8 px ja kasvaa zoomatessa', () => {
    const ppm = (z: number) => (256 * 2 ** z) / (40075016.686 * Math.cos(Math.PI / 3));
    assert.equal(figureHeightPx(ppm(16)), 8);
    assert.ok(figureHeightPx(ppm(17)) >= 8.9);
    assert.ok(figureHeightPx(ppm(19)) > figureHeightPx(ppm(18)));
    assert.ok(figureHeightPx(ppm(19)) > 2 * figureHeightPx(ppm(17)) * 0.9 - 1);
  });
});

describe('kerros kartalla', () => {
  test('napautus osuu joukkoon, ohi menevä ei', () => {
    document.body.innerHTML = '<div id="map" style="width:400px;height:400px"></div>';
    const C = { lat: 60, lon: 25 }, area = new GameArea(C, 1000);
    const map = L.map('map', { zoomAnimation: false }).setView([C.lat, C.lon], 18);
    const toLL = (p: { x: number; y: number }) => { const g = area.toGeo(p); return L.latLng(g.lat, g.lon); };
    const layer = new SquadLayer(toLL).addTo(map);
    const sq = (id: number, x: number, y: number): SquadSprite => ({
      id, x, y, hd: 0, kind: 'spear', n: 6, max: 6, color: '#3366cc', icon: '🛡️', formation: 'loose', fighting: false, fly: false,
    });
    layer.setSquads([sq(1, 0, 0), sq(2, 60, 0)], 0.25);
    assert.equal(layer.hitTest(toLL({ x: 0, y: 0 })), 1);
    assert.equal(layer.hitTest(toLL({ x: 60, y: 1 })), 2);
    assert.equal(layer.hitTest(toLL({ x: 30, y: 40 })), null);
    // Kadonnut joukko ei ole enää napautettavissa.
    layer.setSquads([sq(2, 60, 0)], 0.25);
    assert.equal(layer.hitTest(toLL({ x: 0, y: 0 })), null);
    map.remove();
  });
});
