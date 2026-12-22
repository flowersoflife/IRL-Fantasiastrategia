// Voittotavat: obeliskin paikka, kello, kruunajaiset, valtapisteet ja bottien pelaaminen.
import { assert, test } from 'vitest';
import { Game, newGame, RULES, type FactionSetup } from './rules';
import { MAP_KINDS, randomMap, runMatch, seeded } from './sim';
import { T } from './terrain';
import { goalShare, obeliskOf, pointRate, type GoalId } from './victory';

const G = RULES.goal;
const run = (g: Game, sec: number, each?: () => void) => { for (let t = 0; t < sec && !g.over; t += 0.5) { each?.(); g.tick(0.5); } };
const setups: FactionSetup[] = [{ race: 'human', bot: true }, { race: 'orc', bot: true }];
/** Kaksi valtakuntaa aukealla, obeliski hereillä, ei muita kohteita. */
const start = (goal: GoalId, awake = true) => {
  const s = newGame({ lat: 60, lon: 25 }, 1000, new Uint8Array(10000), undefined, 'mixed', setups, 'bots');
  s.goal = goal;
  s.goalLength = 'short';
  const g = new Game(s, seeded(5));
  g.castleAt(0, { x: -300, y: 0 });
  g.castleAt(1, { x: 300, y: 0 });
  g.autoStart();
  s.units = [];
  s.sites = s.sites.filter((x) => x.kind === 'obelisk');
  if (awake) s.time = G.wake;
  return g;
};
const at = (g: Game, fid: number, p: { x: number; y: number }) => Object.assign(g.f(fid).commander, { x: p.x, y: p.y });

test('obeliski on kuivalla maalla, erossa taloista ja kaikkien linnojen ulottuvilla', () => {
  for (let k = 0; k < 24; k++) {
    const rand = seeded(500 + k), { cells, relief } = randomMap(1000, rand, MAP_KINDS[k % MAP_KINDS.length]);
    const s = newGame({ lat: 60, lon: 25 }, 1000, cells, relief, 'manawell', [...setups, { race: 'elf', bot: true }], 'bots');
    s.goal = k % 2 ? 'crown' : 'obelisk';
    const g = new Game(s, rand);
    g.autoStart();
    const o = obeliskOf(g)!, castles = s.buildings.filter((b) => b.type === 'castle');
    assert.ok(o, `kartta ${k}`);
    for (let dy = -10; dy <= 10; dy += 10) for (let dx = -10; dx <= 10; dx += 10) assert.notInclude([T.WATER, T.HOUSE, T.OUT], g.grid.type({ x: o.x + dx, y: o.y + dy }), `kartta ${k}`);
    for (const c of castles) assert.ok(g.reachable(c, o) && Math.hypot(c.x - o.x, c.y - o.y) >= G.gap);
  }
});

test('valloituksessa ei ole obeliskia, ja vanha tallennus on valloitusta', () => {
  const g = start('conquest');
  assert.isNull(obeliskOf(g));
  delete g.s.goal;
  run(g, 5);
  assert.isFalse(g.over);
});

test('obeliskin herruus: joukko kerryttää aikaa vasta heräämisen jälkeen, vihollinen pysäyttää kellon ja aika säilyy', () => {
  const g = start('obelisk', false), o = obeliskOf(g)!, u = g.spawn('sword', 0, o);
  const stay = () => { u.x = o.x; u.y = o.y; };
  run(g, 10, stay);
  assert.equal(g.f(0).goal ?? 0, 0, 'obeliski nukkuu');
  g.s.time = G.wake;
  run(g, 20, stay);
  assert.closeTo(g.f(0).goal!, 20, 2);
  assert.equal(o.owner, 0);
  const foe = g.spawn('sword', 1, o), before = g.f(0).goal!;
  run(g, 5, () => { stay(); foe.x = o.x + 12; foe.y = o.y; foe.hp = u.hp = 6; });
  assert.ok(o.contested);
  assert.closeTo(g.f(0).goal!, before, 1.1);
  g.s.units = [];
  run(g, 5);
  assert.equal(o.owner, -1);
  assert.isAtLeast(g.f(0).goal!, before, 'aika ei nollaudu');
  g.f(0).goal = G.obelisk.short - 3;
  const w = g.spawn('sword', 0, o);
  run(g, 10, () => { w.x = o.x; w.y = o.y; });
  assert.ok(g.over);
  assert.equal(g.s.winner, 0);
  assert.match(g.s.reason!, /Obeliskin herruus/);
  assert.deepEqual(g.s.factions.map((f) => f.place), [1, 2]);
});

test('kruunajaiset: joukot eivät riitä, komentajan on oltava paikalla', () => {
  const g = start('crown'), o = obeliskOf(g)!, u = g.spawn('sword', 0, o);
  run(g, 10, () => { u.x = o.x; u.y = o.y; });
  assert.equal(g.f(0).goal ?? 0, 0);
  run(g, 10, () => at(g, 0, o));
  assert.closeTo(g.f(0).goal!, 10, 2);
  // Vihollisen joukko estää komentajan kellon.
  g.s.units = [];
  const foe = g.spawn('sword', 1, o), before = g.f(0).goal!;
  run(g, 3, () => { at(g, 0, o); g.f(0).commander.hp = 20; foe.x = o.x + 25; foe.y = o.y; });
  assert.closeTo(g.f(0).goal!, before, 1.1);
});

test('valtapisteet: kylät ja kohteet tuottavat pisteitä, vastustajan kaataminen lopettaa pelin heti', () => {
  const g = start('points'), castle = g.castleOf(0)!;
  g.s.buildings.push({ ...castle, id: 9001, type: 'village', x: -150, y: 0, hp: 20, left: 0 });
  assert.equal(pointRate(g, 0), G.village);
  run(g, 60);
  assert.closeTo(g.f(0).goal!, G.village, 0.1);
  g.f(0).goal = G.points.short - 0.2;
  assert.isAbove(goalShare(g, 0), 0.9);
  g.damage(g.castleOf(1)!, 999, 0);
  run(g, 1);
  assert.equal(g.s.winner, 0);
  assert.match(g.s.reason!, /🏰💥/);
  assert.isAtLeast(g.f(0).goal!, G.points.short, 'kaadetusta valtakunnasta pisteitä');
});

test('komentajan kaatuminen on häviö myös voittotavoissa', () => {
  const g = start('crown');
  g.f(0).goal = G.crown.short - 1;
  g.damage(g.f(0).commander, 99, 1);
  assert.equal(g.s.winner, 1);
});

test('botit pelaavat jokaisen voittotavan loppuun ennen aikarajaa', () => {
  for (const goal of ['obelisk', 'crown', 'points'] as const) {
    const r = runMatch({ seed: 71, goal, length: 'short', size: 800, maxTime: 2400, factions: [{ race: 'human', style: 'balanced' }, { race: 'orc', style: 'mobile' }] });
    assert.notEqual(r.reason, '⏰', goal);
    assert.isAtLeast(r.winner, 0);
  }
}, 60_000);
