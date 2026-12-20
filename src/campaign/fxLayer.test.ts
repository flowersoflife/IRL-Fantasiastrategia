// @vitest-environment jsdom
import L from 'leaflet';
import { assert, test } from 'vitest';
import { arcLift, cosmeticScale, damageFontPx, damageLabel, findMerge, flightTime, FxLayer, hash01, RingPool, type DmgNum } from './fxLayer';

test('koristeyksikkö kasvaa zoomin mukana maltillisesti ja pysyy rajoissa', () => {
  // ppm ≈ 0.43 (zoom 15) … 6.9 (zoom 19) leveysasteella 61
  const zs = [0.43, 0.86, 1.73, 3.43, 6.85].map(cosmeticScale);
  for (let i = 1; i < zs.length; i++) assert.ok(zs[i] >= zs[i - 1]);
  assert.equal(zs[0], 2, 'zoom 15: vähimmäiskoko');
  assert.ok(zs[4] <= 6);
  assert.ok(damageFontPx(2) >= 12 && damageFontPx(6) <= 18);
  assert.ok(damageFontPx(3, true) > damageFontPx(3));
});

test('kaari, lentoaika ja vahinkonumerot', () => {
  assert.equal(arcLift(0), 0);
  assert.equal(arcLift(1), 0);
  assert.equal(arcLift(0.5), 1);
  assert.ok(flightTime('boulder', 100) > flightTime('arrow', 100));
  assert.ok(flightTime('arrow', 10) >= 0.25 && flightTime('arrow', 1000) <= 0.75);
  assert.equal(flightTime('melee', 5), 0);
  assert.equal(damageLabel(2), '-2');
  assert.equal(damageLabel(150), '-150');
  for (let i = 0; i < 50; i++) { const h = hash01(i * 3.7, i); assert.ok(h >= 0 && h < 1); }
  assert.equal(hash01(5, 3), hash01(5, 3), 'deterministinen');
});

test('rengaspuskuri: täynnä korvaa vanhimman, trim poistaa kuolleet alusta', () => {
  let id = 0;
  const pool = new RingPool(4, () => ({ id: id++, dead: false }));
  const a = pool.alloc(), b = pool.alloc(), c = pool.alloc(), d = pool.alloc();
  assert.equal(pool.count, 4);
  const e = pool.alloc();
  assert.equal(e, a, 'vanhin kierrätettiin');
  assert.equal(pool.count, 4);
  assert.equal(pool.dropped, 1);
  assert.equal(pool.at(0), b);
  b.dead = true; c.dead = true;
  pool.trim((x) => x.dead);
  assert.equal(pool.count, 2);
  assert.equal(pool.at(0), d);
  assert.equal(pool.at(1), e);
  assert.equal(id, 4, 'ei uusia olioita');
});

test('lähekkäiset osumat yhdistetään yhdeksi numeroksi', () => {
  const mk = (x: number, y: number, t0: number, alive = true): DmgNum => ({ x, y, n: 1, t0, life: 1, bump: t0, big: false, label: '-1', alive });
  const nums = [mk(0, 0, 10), mk(50, 0, 10), mk(1, 1, 10, false), mk(2, 0, 9)];
  assert.equal(findMerge(nums, 1, 0, 10.1, 5, 0.35), 0, 'lähin elävä ja nuori');
  assert.equal(findMerge(nums, 30, 0, 10.1, 5, 0.35), -1, 'liian kaukana');
  assert.equal(findMerge(nums, 2, 0, 10.5, 5, 0.35), -1, 'liian vanhoja');
  assert.equal(findMerge(nums, 0, 0, 9.5, 5, 0.35), -1, 'tulevaisuuteen viivästetty ei yhdisty nykyiseen');
});

test('kerros lisätään kartalle ja push ei heitä ilman canvasta (jsdom)', () => {
  const proto = HTMLCanvasElement.prototype as unknown as { getContext: () => null };
  const orig = proto.getContext;
  proto.getContext = () => null;
  try {
    const div = document.createElement('div');
    document.body.append(div);
    const map = L.map(div).setView([61, 24], 17);
    const fx = new FxLayer((p) => L.latLng(61 + p.y / 111000, 24 + p.x / 54000)).addTo(map);
    fx.push([{ kind: 'hit', x: 0, y: 0, side: 0, n: 2 }, { kind: 'shot', weapon: 'arrow', from: { x: -20, y: 0 }, x: 0, y: 0, side: 0 }]);
    assert.equal(fx.alive, 0);
    assert.ok(map.getPane('fxPane'));
    fx.remove();
    map.remove();
  } finally {
    proto.getContext = orig;
  }
});
