import { describe, expect, test } from 'vitest';
import { Bot } from './ai';
import { RULES, UNITS } from './content';
import { figuresAlive, Game, newGame } from './rules';
import { seeded } from './sim';
import { T } from './terrain';
import { bossesOf, callWave, fromWhere, newWaves, rushGold, wavePlan } from './waves';

const W = RULES.waves;
function world(seed = 1, bot = false) {
  const n = 1000 / 10;
  const s = newGame({ lat: 60, lon: 22 }, 1000, new Uint8Array(n * n).fill(T.FIELD), new Uint8Array(n * n), 'mixed', [{ race: 'human', bot, style: 'balanced' }], bot ? 'bots' : 'solo');
  s.waves = newWaves();
  s.relay = false;
  const g = new Game(s, seeded(seed));
  g.castleAt(0, { x: 0, y: 0 });
  if (s.phase === 'setup') g.autoStart();
  return g;
}
const run = (g: Game, sec: number, dt = 0.5) => { for (let t = 0; t < sec && !g.over; t += dt) g.tick(dt); };
const threat = (n: number) => {
  const p = wavePlan(n), k = 1 + W.tierHp * p.tier;
  return p.units.reduce((a, u) => a + u.count * UNITS[u.type].figs * (UNITS[u.type].stats.hp ?? 1) * k, 0) + p.bosses.length * W.bossHp * n;
};

describe('aaltojen kokoonpano', () => {
  test('jokainen aalto on edellistä pahempi', () => {
    for (let n = 2; n <= 25; n++) {
      const size = (k: number) => wavePlan(k).units.reduce((a, u) => a + u.count * W.price[u.type]!, 0);
      expect(size(n), `aalto ${n}`).toBeGreaterThan(size(n - 1));
      expect(wavePlan(n).tier).toBeGreaterThanOrEqual(wavePlan(n - 1).tier);
    }
    expect(threat(10)).toBeGreaterThan(threat(1) * 10);
  });
  test('lohikäärme tulee aallossa 5, aallossa 10 kaksi lohikäärmettä, sen jälkeen pomoja aina', () => {
    expect(wavePlan(5).bosses).toEqual(['dragon']);
    expect(wavePlan(10).bosses).toEqual(['dragon', 'drake']);
    for (let n = 11; n < 30; n++) expect(wavePlan(n).bosses.length).toBeGreaterThan(0);
    expect(wavePlan(20).bosses.length).toBeGreaterThan(wavePlan(11).bosses.length);
  });
  test('uusi laji on mukana heti omassa aallossaan', () => {
    for (const [type, n] of Object.entries(W.from)) expect(wavePlan(n).units.some((u) => u.type === type), type).toBe(true);
  });
});

test('ilmansuunnat', () => {
  expect(fromWhere({ x: 0, y: 0 }, { x: 0, y: 100 })).toBe('pohjoisesta');
  expect(fromWhere({ x: 0, y: 0 }, { x: -70, y: -70 })).toBe('lounaasta');
  expect(fromWhere({ x: 0, y: 0 }, { x: 100, y: -3 })).toBe('idästä');
});

describe('aallot pelissä', () => {
  test('peli alkaa ilman vastustajia, portaali aukeaa ennen aaltoa kaukana linnasta', () => {
    const g = world();
    expect(g.over).toBe(false);
    run(g, W.first - W.warn - 1);
    expect(g.s.waves!.gates).toHaveLength(0);
    run(g, 2);
    const [q] = g.s.waves!.gates, c = g.castleOf(0)!;
    expect(Math.hypot(q.x - c.x, q.y - c.y)).toBeGreaterThanOrEqual(W.near - 5);
    expect(g.alerts.some((a) => a.kind === 'gate' && a.n === 1)).toBe(true);
    expect(g.s.units.some((u) => u.wave)).toBe(false);
    run(g, W.warn + 8);
    expect(g.s.waves!.n).toBe(1);
    expect(g.s.units.some((u) => u.wave === 1)).toBe(true);
  });
  test('ilman puolustusta linna kaatuu ja peli päättyy häviöön', () => {
    const g = world(3);
    g.s.units = [];
    run(g, 1500);
    expect(g.over).toBe(true);
    expect(g.s.winner).toBe(-1);
    expect(g.s.waves!.n).toBeLessThanOrEqual(8);
  });
  test('torjutusta aallosta saa palkkion', () => {
    const g = world();
    run(g, W.first + 6);
    while (g.s.waves!.queue.length) g.tick(0.5);
    const gold = g.f(0).gold;
    for (const u of g.s.units) if (u.wave) u.hp = 0;
    g.tick(0.25);
    g.tick(0.25);
    expect(g.s.waves!.beaten).toBe(1);
    expect(g.f(0).gold).toBeGreaterThanOrEqual(gold + W.prize.gold + W.prizePer.gold);
    expect(g.alerts.some((a) => a.kind === 'beaten')).toBe(true);
  });
  test('seuraavan aallon voi kutsua heti ja saa kultaa', () => {
    const g = world(), w = g.s.waves!, gold = g.f(0).gold, bonus = rushGold(w);
    expect(bonus).toBeGreaterThan(0);
    expect(callWave(g, 0)).toBeNull();
    expect(g.f(0).gold).toBe(gold + bonus);
    expect(callWave(g, 0)).not.toBeNull();
    run(g, W.rush + 3);
    expect(w.n).toBe(1);
  });
  test('lohikäärme saapuu: ilmoitus, ääni ja iso kunto, eikä sumu peitä sitä', () => {
    const g = world(), w = g.s.waves!;
    w.n = 4;
    w.next = 1;
    g.s.fog = true;
    for (let t = 0; t < 60 && !bossesOf(g).length; t += 0.5) g.tick(0.5);
    const [d] = bossesOf(g);
    expect(d.type).toBe('dragon');
    expect(d.max).toBeGreaterThan(UNITS.dragon.stats.hp! * 3);
    expect(figuresAlive(d)).toBe(UNITS.dragon.figs);
    expect(g.alerts.some((a) => a.kind === 'boss' && a.id === d.id)).toBe(true);
    expect(g.fx.some((e) => e.kind === 'roar')).toBe(true);
    expect(g.sprites(undefined, { fid: 0, eyes: [] }).find((x) => x.id === d.id)?.boss).toBeCloseTo(1, 1);
  });
  test('tila kestää tallennuksen', () => {
    const g = world();
    run(g, W.first + 3);
    const h = new Game(structuredClone(g.s), seeded(2));
    run(h, 30);
    expect(h.s.waves!.n).toBe(1);
  });
  test('tavallisessa pelissä ei ole aaltoja', () => {
    const g = world();
    delete g.s.waves;
    run(g, 300);
    expect(g.s.units.some((u) => u.wave)).toBe(false);
  });
  test('ylivoimaisella taloudellakin häviää lopulta', () => {
    const g = world(5, true), bot = new Bot(g, 0, seeded(9));
    g.s.maxTime = undefined;
    for (let t = 0; t < 4000 && !g.over; t += 0.5) {
      const f = g.f(0);
      if (t % 10 === 0) { f.gold += 60; f.hammers += 60; }
      bot.tick(0.5);
      g.tick(0.5);
      g.fx.length = 0;
    }
    expect(g.over).toBe(true);
    expect(g.s.waves!.n).toBeGreaterThan(8);
    expect(g.s.waves!.n).toBeLessThan(25);
  });
});
