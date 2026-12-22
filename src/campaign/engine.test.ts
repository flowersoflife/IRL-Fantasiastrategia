// Moottorin testit: valtakunnat, rakentaminen, talous, taistelu, muodostelmat, taiat, botit.
import { assert, test } from 'vitest';
import { Bot } from './ai';
import { expectedDamage, swarmBonus } from './combat';
import { classifyRelief, RELIEF } from './relief';
import { BUILDINGS, Game, maxHp, newGame, roughOf, RULES, SPELLS, UNITS, type FactionSetup } from './rules';
import { inSight, lookAround } from './sight';
import { runMatch, seeded } from './sim';
import { Grid, T } from './terrain';

const C = { lat: 61.8638, lon: 28.901 };
const rnd = (s = 7) => () => (s = (s * 16807) % 2147483647) / 2147483647;
/** Soolopeli: ihminen (0) ja passiivinen örkkivaltakunta (1, bottia ei ajeta). */
const start = (cells = new Uint8Array(2500), relief?: Uint8Array, size = 500, setups?: FactionSetup[]) => new Game(newGame(C, size, cells, relief, 'mixed', setups), rnd());
const run = (g: Game, sec: number, each?: () => void) => { for (let t = 0; t < sec; t += 0.25) { if (each) each(); g.tick(0.25); } };
const rich = (g: Game, fid = 0) => Object.assign(g.f(fid), { gold: 9999, hammers: 9999, food: 9999, mana: 9999 });
const found = (g: Game, p = { x: 0, y: 0 }) => { g.moveCommander(0, p); assert.equal(g.build(0, 'castle', p), null); run(g, 9); };

test('rakentaminen vaatii linnan, kantaman ja vapaan paikan; botin linna asettuu kauas', () => {
  const g = start();
  assert.match(g.build(0, 'tower', { x: 0, y: 0 }) ?? '', /🏰/);
  assert.match(g.build(0, 'castle', { x: 200, y: 0 }) ?? '', /📏/);
  g.grid.cells[g.grid.index({ x: 30, y: 0 })] = T.WATER;
  assert.match(g.build(0, 'castle', { x: 30, y: 0 }) ?? '', /vesi/);
  found(g);
  assert.equal(g.s.phase, 'play');
  const enemy = g.castleOf(1)!;
  assert.ok(Math.hypot(enemy.x, enemy.y) > 150, 'vihollisen linna kaukana');
  rich(g);
  assert.match(g.build(0, 'tower', { x: 0, y: 90 }) ?? '', /📏/);
  assert.equal(g.upgradeRange(0), null);
  assert.equal(g.build(0, 'tower', { x: 0, y: 85 }), null);
  assert.match(g.build(0, 'workshop', { x: 40, y: 0 }) ?? '', /🔒🏰2/);
});

test('kylän voi perustaa vain komentaja paikan päällä, ja muut rakennukset vain alueelle', () => {
  const g = start(new Uint8Array(10000), undefined, 1000);
  found(g);
  rich(g);
  assert.ok((g.whyNotBuild(0, 'village', { x: 0, y: 50 }) ?? '').length > 0, 'liian lähellä linnaa');
  assert.match(g.whyNotBuild(0, 'village', { x: 0, y: 130 }) ?? '', /🚶/);
  g.upgradeRange(0); g.upgradeRange(0);
  assert.match(g.whyNotBuild(0, 'farm', { x: 0, y: 130 }) ?? '', /🏘️📏/);
  g.moveCommander(0, { x: 0, y: 125 });
  assert.equal(g.build(0, 'village', { x: 0, y: 130 }), null);
  run(g, 13);
  assert.equal(g.build(0, 'farm', { x: 0, y: 180 }), null, 'kylä laajentaa aluetta');
});

test('kylä nostaa joukkokattoa, kauppa vaihtaa kultaa hakuiksi', () => {
  const g = start(new Uint8Array(10000), undefined, 1000);
  found(g);
  rich(g);
  const cap = g.armyCap(0);
  assert.equal(cap, RULES.army.base);
  g.moveCommander(0, { x: 0, y: 125 });
  assert.equal(g.build(0, 'village', { x: 0, y: 130 }), null);
  assert.equal(g.armyCap(0), cap, 'keskeneräinen kylä ei vielä nosta');
  run(g, 13);
  assert.equal(g.armyCap(0), cap + RULES.army.village);
  const f = g.f(0), gold = f.gold, hammers = f.hammers;
  assert.equal(g.trade(0), null);
  assert.ok(f.gold < gold && f.hammers > hammers);
  f.gold = 10;
  assert.match(g.trade(0) ?? '', /💰/);
});

test('kävely kerryttää kokemusta, manaa ja intoa, GPS-värinä ei', () => {
  const g = start(new Uint8Array(10000), undefined, 1000);
  found(g);
  const f = g.f(0), into = f.into;
  for (let k = 0; k < 200; k++) g.moveCommander(0, { x: (k % 2) * 3, y: 0 });
  assert.equal(f.walked, 0, 'värinä');
  for (let k = 0; k <= 90; k++) g.moveCommander(0, { x: 0, y: k * 10 - 450 });
  assert.ok(f.walked > 500 && g.level(0) >= 2 && f.mana > RULES.start.mana + 20 && f.into > into);
  const idle = f.into;
  run(g, 120);
  assert.ok(f.into < idle, 'paikallaan into laskee');
});

test('into vaikuttaa tuloihin: kävelevä valtakunta tienaa enemmän kuin paikallaan istuva', () => {
  const g = start();
  found(g);
  g.f(0).into = 1;
  const hi = g.intoMult(0);
  g.f(0).into = 0;
  assert.ok(hi > g.intoMult(0) * 1.6);
});

test('talous: metsä ja vuoret antavat hakkuja, pellot ja vesi ruokaa', () => {
  const half = new Uint8Array(2500).map((_, i) => (i % 50 < 25 ? T.FOREST : T.FIELD));
  const g = start(half);
  found(g);
  const mixed = g.gathering(0);
  assert.ok(mixed.hammers > 0.5 && mixed.food > 0.5, JSON.stringify(mixed));
  const bare = start();
  found(bare);
  assert.ok(bare.gathering(0).hammers < mixed.hammers / 2);
  const peaks = start(new Uint8Array(2500), new Uint8Array(2500).fill(RELIEF.MOUNTAIN));
  found(peaks);
  assert.ok(peaks.gathering(0).hammers > mixed.hammers);
  rich(g);
  const before = g.gathering(0).hammers;
  assert.equal(g.build(0, 'lumber', { x: -40, y: 0 }), null);
  run(g, 11);
  assert.ok(g.gathering(0).hammers > before);
});

test('rakennukset tuottavat valittua joukkoa, kasarmin taso 2 avaa miekkamiehet ja taso 3 legioonalaiset, koulutus odottaa ruokaa', () => {
  const g = start();
  found(g);
  rich(g);
  assert.equal(g.build(0, 'barracks', { x: 40, y: 0 }), null);
  run(g, 13);
  const b = g.s.buildings.find((x) => x.type === 'barracks')!;
  assert.deepEqual(g.makes(b), ['infantry', 'spear']);
  assert.match(g.whyNotUpgradeBuilding(0, b) ?? '', /🔒🏰2/);
  assert.equal(g.castleUp(0), null);
  assert.equal(g.upgradeBuilding(0, b), null);
  assert.ok(g.makes(b).includes('sword'));
  assert.equal(g.setMake(0, b, 'legion'), '🔒');
  assert.match(g.whyNotUpgradeBuilding(0, b) ?? '', /🔒🏰3/);
  assert.equal(g.castleUp(0), null);
  assert.equal(g.upgradeBuilding(0, b), null);
  assert.equal(b.lvl, 3);
  assert.equal(g.whyNotUpgradeBuilding(0, b), '✅');
  assert.equal(g.setMake(0, b, 'legion'), null);
  g.f(0).food = 0;
  run(g, 30, () => { g.f(0).food = 0; });
  assert.equal(g.army(0).length, 0, 'ei ruokaa');
  g.f(0).food = 100;
  run(g, 1);
  assert.equal(g.army(0)[0]?.type, 'legion');
  assert.equal(figures(g.army(0)[0].hp, 'legion'), 6, 'kuusi miestä');
});
const figures = (hp: number, type: keyof typeof UNITS) => Math.ceil(hp / (UNITS[type].stats.hp ?? 1));

test('komentajan kaatuminen pudottaa valtakunnan, ja viimeinen jäljelle jäänyt voittaa', () => {
  const g = start();
  found(g);
  const c = g.f(0).commander;
  c.hp = 0.1;
  Object.assign(g.spawn('orc', 1, c), { x: c.x, y: c.y, hp: 1e6 });
  run(g, 4);
  assert.equal(g.s.phase, 'over');
  assert.equal(g.outcome, 'lost');
  assert.match(g.s.reason ?? '', /💀/);
});

test('linnan menetys pudottaa valtakunnan, ja sen joukot ja rakennukset katoavat', () => {
  const g = start(new Uint8Array(10000), undefined, 1000, [{ race: 'human', bot: false }, { race: 'orc', bot: true }, { race: 'elf', bot: true }]);
  found(g);
  const castle = g.castleOf(2)!;
  g.spawn('sword', 2, castle);
  castle.hp = 0.5;
  g.f(2).commander.x += 300;   // komentaja muualla
  Object.assign(g.spawn('catapult', 0, castle), { x: castle.x + 50, y: castle.y });
  run(g, 20, () => { g.f(0).commander.hp = 99; });
  assert.equal(g.f(2).alive, false);
  assert.equal(g.s.units.filter((u) => u.side === 2).length, 0);
  assert.equal(g.s.phase, 'play', 'kaksi jäljellä');
});

test('joukot kiertävät veden eivätkä koskaan mene siihen, lentäjät lentävät yli', () => {
  const g = start();
  for (let y = 0; y < 45; y++) g.grid.cells[y * 50 + 25] = T.WATER;
  found(g, { x: -30, y: 0 });
  g.s.units = [];
  const u = g.spawn('sword', 0, { x: -30, y: 0 }), w = g.spawn('wasp', 0, { x: -30, y: 0 });
  for (const b of g.s.buildings) if (b.side === 1) Object.assign(b, { x: -200, y: 200 });
  Object.assign(g.f(1).commander, { x: -200, y: 200 });
  g.command(0, { type: 'move', x: 150, y: -100 });
  let wet = false;
  run(g, 400, () => { g.f(0).commander.hp = 99; if (!g.grid.passable(g.grid.index(u))) assert.fail('jalkaväki vedessä'); if (!g.grid.passable(g.grid.index(w))) wet = true; });
  assert.ok(Math.hypot(u.x - 150, u.y + 100) < 45, 'pääsi perille ');
  assert.ok(wet || Math.hypot(w.x - 150, w.y + 100) < 45);
});

test('käsky koskee vain valittua ryhmää', () => {
  const g = start();
  found(g);
  const sword = g.spawn('sword', 0, { x: 0, y: 0 }), archer = g.spawn('archer', 0, { x: 0, y: 0 });
  const enemy = g.castleOf(1)!, away = { x: -Math.sign(enemy.x || 1) * 100, y: -Math.sign(enemy.y || 1) * 100 };
  g.command(0, { type: 'move', ...away }, 'inf');
  run(g, 120, () => { g.f(0).commander.hp = 99; });
  assert.ok(Math.hypot(sword.x - away.x, sword.y - away.y) < 40);
  assert.ok(Math.hypot(archer.x, archer.y) < 60);
});

test('muodostelmat: sotakoulu avaa, kilpimuuri suojaa nuolilta, legioona vahvistaa', () => {
  const g = start();
  found(g);
  rich(g);
  assert.match(g.setFormation(0, 'inf', 'shieldwall') ?? '', /🔒🎖️/);
  assert.equal(g.build(0, 'warschool', { x: 40, y: 0 }), null);
  run(g, 17);
  assert.equal(g.setFormation(0, 'inf', 'shieldwall'), null);
  assert.match(g.setFormation(0, 'cav', 'wedge') ?? '', /🔒🎖️2/);
  assert.match(g.setFormation(0, 'ranged', 'legion') ?? '', /🚫/);
  // Nuolisade kilpimuuria ja vapaata muodostelmaa vastaan.
  const volley = (form: 'shieldwall' | 'loose') => {
    const h = start(); found(h); rich(h); h.build(0, 'warschool', { x: 40, y: 0 }); run(h, 17);
    h.f(0).formation.inf = form;
    let lost = 0;
    for (let k = 0; k < 40; k++) {
      const t = Object.assign(h.spawn('spear', 0, { x: 0, y: -60 }), { x: 0, y: -60 });
      const a = Object.assign(h.spawn('archer', 1, { x: 0, y: -95 }), { x: 0, y: -95 });
      run(h, 3);
      lost += maxHp('spear') - Math.max(0, t.hp);
      t.hp = 0; a.hp = 0; run(h, 0.25);
    }
    return lost;
  };
  assert.ok(volley('shieldwall') < volley('loose') * 0.75, 'kilvet suojaavat');
});

test('katapultti tuhoaa rakennuksia ja roiske osuu viereisiin', () => {
  const g = start();
  found(g);
  const enemy = g.castleOf(1)!, hp = enemy.hp;
  Object.assign(g.spawn('catapult', 0, enemy), { x: enemy.x + 80, y: enemy.y });
  run(g, 30, () => { g.f(0).commander.hp = 99; });
  assert.ok(enemy.hp < hp - 6, `linna ${hp} → ${enemy.hp}`);
});

test('taiat: mana, lataus, kantama, taso ja kutsupiiri', () => {
  const g = start();
  found(g);
  const foes = [0, 1, 2].map(() => Object.assign(g.spawn('orc', 1, { x: 40, y: 0 }), { x: 40, y: 0 }));
  g.f(0).mana = 5;
  assert.match(g.whyNotCast(0, 'fireball', { x: 40, y: 0 }) ?? '', /🔮❌/);
  g.f(0).mana = 500;
  assert.match(g.cast(0, 'fireball', { x: 200, y: 0 }) ?? '', /📏/);
  assert.equal(g.cast(0, 'fireball', { x: 40, y: 0 }), null);
  assert.equal(g.f(0).mana, 500 - SPELLS.fireball.mana);
  assert.match(g.whyNotCast(0, 'fireball') ?? '', /⏳/);
  assert.ok(foes.some((u) => u.hp < maxHp('orc')));
  assert.match(g.whyNotCast(0, 'meteor') ?? '', /🔒⭐6/);
  g.f(0).xp = 1000;
  assert.match(g.whyNotCast(0, 'summon') ?? '', /🔒🗿/);
  assert.equal(g.cast(0, 'heal'), null);
  assert.equal(g.cast(0, 'chainLightning', { x: 40, y: 0 }), null);
});

test('kutsupiirin tasot avaavat vahvemmat kutsut, eivätkä kutsut vie joukkokattoa', () => {
  const g = start();
  found(g);
  rich(g);
  g.f(0).xp = 1000;
  assert.equal(g.build(0, 'circle', { x: 40, y: 0 }), null);
  run(g, 19);
  const b = g.s.buildings.find((x) => x.type === 'circle')!;
  rich(g);
  assert.equal(g.cast(0, 'spirit'), null);
  assert.deepEqual(g.army(0).map((u) => u.type), ['spirit', 'spirit']);
  assert.equal(g.troops(0), 0);
  assert.equal(g.whyNotCast(0, 'summon'), '🔒🗿2');
  assert.equal(g.whyNotCast(0, 'giant'), '🔒🗿3');
  for (const id of ['summon', 'giant'] as const) {
    rich(g);
    assert.equal(g.castleUp(0), null);
    assert.equal(g.upgradeBuilding(0, b), null);
    rich(g);
    assert.equal(g.cast(0, id), null);
  }
  rich(g);
  assert.equal(g.cast(0, 'drake'), null);
  assert.ok(g.army(0).some((u) => u.type === 'giant') && g.army(0).some((u) => u.type === 'drake'));
  g.s.time += 200;
  run(g, 0.5);
  assert.equal(g.army(0).length, 0, 'kutsutut katoavat ajan loputtua');
});

test('kohteen valtaus tuottaa, aarteen noutaa komentaja, vartijat puolustavat', () => {
  const g = start(new Uint8Array(10000), undefined, 1000);
  found(g);
  assert.ok(g.s.sites.length >= 3);
  const guarded = g.s.sites.find((s) => s.guards > 0)!;
  assert.equal(g.s.units.filter((u) => u.guard === guarded.id).length, guarded.guards);
  const mana = g.s.sites.find((s) => s.kind === 'mana')!;
  Object.assign(g.spawn('sword', 0, mana), { x: mana.x, y: mana.y });
  g.command(0, { type: 'move', x: mana.x, y: mana.y }, 'inf');
  run(g, 12, () => { g.f(0).commander.hp = 99; });
  assert.equal(mana.owner, 0);
  assert.ok(g.gathering(0).mana > 0.3);
  const free = g.s.sites.find((s) => s.kind === 'treasure' && s.guards === 0);
  if (free) {
    const gold = g.f(0).gold;
    g.moveCommander(0, free);
    run(g, 2);
    assert.ok(free.taken && g.f(0).gold > gold + 100);
  }
});

test('voimasuhteet kuten Kingdomsissa ja swarm-bonus', () => {
  assert.ok(expectedDamage(UNITS.ogre.stats, UNITS.orc.stats) > expectedDamage(UNITS.orc.stats, UNITS.ogre.stats) * 3);
  assert.ok(expectedDamage(UNITS.sword.stats, UNITS.archer.stats) > expectedDamage(UNITS.archer.stats, UNITS.sword.stats));
  assert.ok(expectedDamage(UNITS.spear.stats, UNITS.rider.stats) > expectedDamage({ ...UNITS.spear.stats, vsHorse: 0 }, UNITS.rider.stats), 'keihäs ratsuja vastaan');
  assert.deepEqual(swarmBonus(UNITS.sword.stats, 6), { atk: 2, def: 2, armor: 0 });
  assert.deepEqual(swarmBonus(UNITS.sword.stats, 2), { atk: 0, def: 0, armor: 0 });
});

test('korkeusmalli: kumpare on kukkula ja jyrkkä huippu vuori', () => {
  const n = 60, h = new Float32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) h[y * n + x] = 20 + 6 * Math.exp(-((x - 15) ** 2 + (y - 15) ** 2) / 40) + 30 * Math.exp(-((x - 45) ** 2 + (y - 45) ** 2) / 30);
  const r = classifyRelief(n, h);
  assert.equal(r[15 * n + 15], RELIEF.HILL);
  assert.equal(r[45 * n + 45], RELIEF.MOUNTAIN);
  assert.equal(r[5 * n + 55], RELIEF.FLAT);
});

test('tallennettua peliä voi jatkaa', () => {
  const g = start();
  found(g);
  rich(g);
  g.build(0, 'barracks', { x: 40, y: 0 });
  run(g, 60);
  const h = new Game(JSON.parse(JSON.stringify(g.s)), rnd());
  run(h, 10);
  assert.ok(h.s.time > g.s.time && h.s.units.length > 0);
});

test('botti rakentaa, kouluttaa ja kävelee', () => {
  const g = new Game(newGame(C, 1000, new Uint8Array(10000).map((_, i) => (i % 7 === 0 ? T.FOREST : i % 11 === 0 ? T.FIELD : T.OPEN)), undefined, 'mixed',
    [{ race: 'human', bot: true, style: 'mobile' }, { race: 'orc', bot: true, style: 'balanced' }], 'bots'), seeded(3));
  g.autoStart();
  const bots = g.s.factions.map((f) => new Bot(g, f.id, seeded(f.id + 9)));
  for (let t = 0; t < 400; t += 0.5) { for (const b of bots) b.tick(0.5); g.tick(0.5); }
  for (const f of g.s.factions) {
    assert.ok(g.s.buildings.filter((b) => b.side === f.id).length >= 4, `${f.style} rakensi`);
    assert.ok(g.army(f.id).length > 0 || !f.alive, `${f.style} koulutti`);
  }
  assert.ok(g.f(0).walked > 100, 'liikkuva botti kävelee');
});

test('kolmen botin ottelu päättyy ja tuottaa tuloksen', () => {
  const r = runMatch({ seed: 5, size: 800, maxTime: 900 });
  assert.equal(r.factions.length, 3);
  assert.ok(r.winner >= 0 && r.factions.some((f) => f.place === 1));
  assert.ok(r.time <= 901);
}, 60_000);

test('ruudukko: koko ja rakennusten määrät', () => {
  assert.equal(new Grid(1000).n, 100);
  assert.equal(BUILDINGS.mine.max, 3);
});

test('ratsut ja katapultit kulkevat metsässä suhteessa hitaammin kuin jalkaväki', () => {
  const g = start(new Uint8Array(2500).fill(T.FOREST));
  const walk = (type: 'spear' | 'rider' | 'catapult', forest: boolean) => {
    if (!forest) g.grid.cells.fill(T.OPEN); else g.grid.cells.fill(T.FOREST);
    const u = { x: 0, y: 0 };
    for (let k = 0; k < 20; k++) g.stepTowards(u, { x: 0, y: 200 }, UNITS[type].speed * 0.25, false, false, roughOf(type));
    return u.y;
  };
  const ratio = (t: 'spear' | 'rider' | 'catapult') => walk(t, true) / walk(t, false);
  assert.ok(ratio('rider') < ratio('spear') * 0.6, `ratsu ${ratio('rider')} vs jalka ${ratio('spear')}`);
  assert.ok(ratio('catapult') < ratio('spear') * 0.6);
  assert.equal(roughOf('wasp'), null);
});

test('metsän tiheys: tiheän metsän keskellä kuljetaan hitaammin kuin metsän reunassa', () => {
  // vasen puolisko metsää, oikea avointa: reunan metsäruutu on harvaa, keskellä tiheää
  const cells = new Uint8Array(2500).map((_, i) => (i % 50 < 25 ? T.FOREST : T.OPEN));
  const g = start(cells);
  const n = g.grid.n, edge = 10 * n + 24, deep = 10 * n + 5;
  assert.equal(g.grid.dense[deep], 3);
  assert.ok(g.grid.dense[edge] < 3);
  assert.ok(g.grid.speedAt(deep) < g.grid.speedAt(edge), `${g.grid.speedAt(deep)} vs ${g.grid.speedAt(edge)}`);
  assert.equal(g.grid.dense[10 * n + 30], 0);
});

test('mäet: ylämäki hidastaa ja alamäki nopeuttaa kaikkia joukkoja', () => {
  // rinne nousee pohjoiseen (y kasvaa) 1 m / 10 m ruutu = 10 %
  const ground = new Float32Array(2500).map((_, i) => Math.floor(i / 50));
  const flat = start(new Uint8Array(2500), undefined, 500);
  const hill = new Game(newGame(C, 500, new Uint8Array(2500), undefined, 'mixed', undefined, 'solo', ground), rnd());
  assert.ok(hill.grid.ground, 'korkeudet tallessa');
  // tallennus ja lataus säilyttää korkeudet
  assert.equal(new Game(JSON.parse(JSON.stringify(hill.s))).grid.heightAt({ x: 0, y: 100 }), hill.grid.heightAt({ x: 0, y: 100 }));
  const walk = (g: Game, dir: 1 | -1, type: 'spear' | 'rider') => {
    const u = { x: 0, y: -dir * 50 };
    for (let k = 0; k < 8; k++) g.stepTowards(u, { x: 0, y: dir * 200 }, UNITS[type].speed * 0.25, false, false, roughOf(type));
    return Math.abs(u.y + dir * 50);
  };
  for (const type of ['spear', 'rider'] as const) {
    const base = walk(flat, 1, type), up = walk(hill, 1, type), down = walk(hill, -1, type);
    assert.ok(up < base * 0.75, `${type} ylämäki ${up} vs ${base}`);
    assert.ok(down > base * 1.1, `${type} alamäki ${down} vs ${base}`);
    assert.ok(down <= base * 1.26);
  }
});

test('bottien aloitustavat: samasta paikasta lähelle, itse valitut paikat, arvotut erilleen', () => {
  const setups: FactionSetup[] = [{ race: 'human', bot: false }, { race: 'orc', bot: true }, { race: 'elf', bot: true }];
  const castles = (g: Game) => g.s.factions.map((f) => g.castleOf(f.id)!);
  const near = start(new Uint8Array(2500), undefined, 500, setups);
  near.botStarts = { mode: 'together' };
  found(near, { x: -150, y: -150 });
  const [me, a, b] = castles(near);
  for (const c of [a, b]) assert.ok(Math.hypot(c.x - me.x, c.y - me.y) < 280 && Math.hypot(c.x - me.x, c.y - me.y) >= 75);
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 75);

  const manual = start(new Uint8Array(2500), undefined, 500, setups);
  manual.botStarts = { mode: 'manual', spots: [{ x: 150, y: 0 }, { x: 0, y: 150 }] };
  found(manual);
  const [, m1, m2] = castles(manual);
  assert.ok(Math.hypot(m1.x - 150, m1.y) < 10 && Math.hypot(m2.x, m2.y - 150) < 10);

  const random = start(new Uint8Array(2500), undefined, 500, setups);
  random.botStarts = { mode: 'random' };
  found(random);
  const all = castles(random);
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) assert.ok(Math.hypot(all[i].x - all[j].x, all[i].y - all[j].y) >= 80);
  assert.equal(random.s.phase, 'play');
});

test('näkyvyys: sumussa vihollisen komentaja näkyy vain omien näkösäteellä', () => {
  const g = start();
  found(g);
  const enemy = g.f(1).commander, fog = { fid: 0, eyes: g.eyes(0) };
  const ids = (list: ReturnType<Game['sprites']>) => list.map((s) => s.id);
  assert.ok(ids(g.sprites()).includes(1_000_001));
  assert.ok(!Game.seen(fog.eyes, enemy));
  assert.ok(!ids(g.sprites(undefined, fog)).includes(1_000_001), 'kaukainen vihollinen piilossa');
  assert.ok(ids(g.sprites(undefined, fog)).includes(1_000_000), 'oma komentaja näkyy');
  g.moveCommander(1, { x: 40, y: 0 });
  assert.ok(ids(g.sprites(undefined, { fid: 0, eyes: g.eyes(0) })).includes(1_000_001), 'lähellä näkyy');
});

test('paljastus näyttää alueen hetkeksi, näkyorbi pysyvästi (enintään kaksi)', () => {
  const g = start();
  found(g);
  rich(g);
  const far = { x: 0, y: 220 };
  assert.ok(!Game.seen(g.eyes(0), far));
  assert.equal(g.cast(0, 'reveal', far), null);
  assert.ok(Game.seen(g.eyes(0), far));
  run(g, 31);
  assert.ok(!Game.seen(g.eyes(0), far), 'paljastus loppuu');
  g.f(0).xp = 9999;
  for (const y of [-150, 150, 0]) { g.f(0).spellCd.orb = 0; rich(g); assert.equal(g.cast(0, 'orb', { x: 120, y }), null); }
  run(g, 60);
  const orbs = g.s.zones.filter((z) => z.kind === 'orb');
  assert.equal(orbs.length, 2);
  assert.ok(!orbs.some((z) => z.y === -150), 'vanhin orbi katosi');
});

test('kylän oma rakennusalue: rakentaa ilman komentajaa, kaupungintalo ja pääkaupunki kasvattavat', () => {
  const g = start(new Uint8Array(40000), undefined, 2000);
  found(g);
  rich(g);
  g.moveCommander(0, { x: 0, y: 395 });
  assert.equal(g.build(0, 'village', { x: 0, y: 400 }), null);
  run(g, 13);
  rich(g);
  g.moveCommander(0, { x: 0, y: 0 });   // komentaja kotona linnalla, kylä 400 m päässä
  assert.equal(g.whyNotBuild(0, 'farm', { x: 40, y: 400 }), null, 'kylän alueelle voi rakentaa kaukaa');
  assert.match(g.whyNotBuild(0, 'farm', { x: 60, y: 400 }) ?? '', /📏/, 'perusalue 45 m');
  assert.match(g.whyNotBuild(0, 'capitol', { x: 0, y: 430 }) ?? '', /🔒/);
  assert.equal(g.build(0, 'hall', { x: 0, y: 430 }), null);
  assert.match(g.whyNotBuild(0, 'hall', { x: -30, y: 420 }) ?? '', /🏛️✅/, 'yksi kaupungintalo per kylä');
  run(g, 15);
  rich(g);
  assert.equal(g.whyNotBuild(0, 'farm', { x: 70, y: 400 }), null, 'kaupungintalo: 75 m');
  g.f(0).castleLevel = 2;
  assert.equal(g.build(0, 'capitol', { x: 30, y: 375 }), null);
  run(g, 21);
  rich(g);
  assert.equal(g.villageZone(g.s.buildings.find((b) => b.type === 'village')!), RULES.villageZone.capitol);
  assert.equal(g.whyNotBuild(0, 'farm', { x: -100, y: 400 }), null, 'pääkaupunki: 110 m');
  assert.match(g.whyNotBuild(0, 'capitol', { x: -30, y: 380 }) ?? '', /1\/1/, 'yksi pääkaupunki per pelaaja');
});

test('linnan oma rakennusalue: linnan viereen voi rakentaa komentajan ollessa kaukana, alue kasvaa linnan tasolla', () => {
  const g = start(new Uint8Array(10000), undefined, 1000);
  found(g);
  rich(g);
  g.moveCommander(0, { x: 0, y: -300 });
  assert.equal(g.whyNotBuild(0, 'farm', { x: 60, y: 0 }), null, 'linnan alue 70 m');
  assert.match(g.whyNotBuild(0, 'farm', { x: 85, y: 0 }) ?? '', /📏/);
  assert.match(g.whyNotBuild(0, 'village', { x: 0, y: 130 }) ?? '', /🚶/, 'kylä vaatii yhä komentajan');
  assert.equal(g.castleUp(0), null);
  assert.equal(g.whyNotBuild(0, 'farm', { x: 85, y: 0 }), null, 'linnoitus: 90 m');
});

// ---------- Käskyt kulkevat komentajalta 📯 ----------

/** Peli, jossa käskyt kulkevat komentajalta: linna vasemmalla, komentaja linnalla ja vihollinen kaukana. */
const relayGame = () => {
  const g = start(new Uint8Array(10000), undefined, 1000);
  found(g, { x: -400, y: 0 });
  g.s.units = [];
  g.s.relay = true;
  for (const b of g.s.buildings) if (b.side === 1) Object.assign(b, { x: 450, y: 450 });
  Object.assign(g.f(1).commander, { x: 450, y: 450 });
  return g;
};

test('käsky: lähellä olevat kuulevat heti, kaukaisille lähtee viestinviejä', () => {
  const g = relayGame();
  const near = g.spawn('sword', 0, { x: -380, y: 0 }), far = g.spawn('sword', 0, { x: 0, y: 0 });
  g.command(0, { type: 'move', x: 0, y: 0 });
  g.s.couriers = [];
  delete far.lag;
  const sent = g.command(0, { type: 'move', x: 0, y: -200 });
  assert.deepEqual([sent?.near, sent?.far], [1, 1]);
  assert.equal(near.lag, undefined);
  assert.equal(g.s.couriers!.length, 1);
  run(g, 20);
  assert.ok(far.lag, 'viesti on vielä matkalla');
  assert.ok(Math.hypot(far.x, far.y) < 40, 'noudattaa vanhaa käskyä');
  run(g, 80);
  assert.equal(far.lag, undefined, 'viesti perillä');
  assert.equal(g.s.couriers!.length, 0);
  run(g, 100);
  assert.ok(Math.hypot(far.x, far.y + 200) < 60, 'noudattaa uutta käskyä');
});

test('käsky: komentaja kävelee joukon luo ennen viestinviejää', () => {
  const g = relayGame(), far = g.spawn('sword', 0, { x: 0, y: 0 });
  g.command(0, { type: 'home' });
  assert.ok(far.lag);
  g.f(0).commander.x = -60;
  run(g, 0.5);
  assert.equal(far.lag, undefined);
  assert.equal(g.s.couriers!.length, 0);
});

test('käsky: vihollisen komentaja kaappaa viestinviejän, ja sama käsky lähettää uuden', () => {
  const g = relayGame(), far = g.spawn('sword', 0, { x: 0, y: 0 });
  g.command(0, { type: 'home' });
  Object.assign(g.f(1).commander, { x: -200, y: 0 });
  const xp = g.f(1).xp;
  run(g, 60, () => { g.f(1).commander.hp = 99; });
  assert.equal(g.s.couriers!.length, 0);
  assert.ok(far.lag, 'käsky ei tullut perille');
  assert.ok(g.f(1).xp > xp);
  assert.ok(g.events.some((e) => e.fid === 0 && e.text.includes('📯❌')));
  assert.equal(g.command(0, { type: 'home' })?.far, 1);
  assert.equal(g.s.couriers!.length, 1);
});

test('käsky: vartiotornien ketju välittää käskyn heti, jos komentaja on ketjun lähellä', () => {
  const g = relayGame(), far = g.spawn('sword', 0, { x: 200, y: 0 });
  const tower = (x: number) => g.s.buildings.push({ id: g.s.nextId++, type: 'tower', side: 0, hp: 15, left: 0, train: 0, lvl: 1, x, y: 0 });
  tower(150);
  assert.equal(g.command(0, { type: 'home' })?.far, 1, 'yksittäinen torni on liian kaukana linnasta');
  tower(-120);
  assert.equal(g.command(0, { type: 'guard' }), null, 'ketju linna - torni - torni');
  assert.equal(far.lag, undefined);
  g.f(0).commander.y = 400;
  assert.equal(g.command(0, { type: 'home' })?.far, 1, 'komentaja kaukana ketjusta');
});

test('käsky: ilman 📯-asetusta kaikki kuulevat heti', () => {
  const g = relayGame(), far = g.spawn('sword', 0, { x: 0, y: 0 });
  g.s.relay = false;
  assert.equal(g.command(0, { type: 'home' }), null);
  assert.equal(far.lag, undefined);
});

test('metsä piilottaa komentajan: vihollinen huomaa vasta läheltä, taika paljastaa', () => {
  const g = start(new Uint8Array(2500).fill(T.FOREST));
  found(g);
  rich(g);
  g.s.units.length = 0;
  const c = g.f(0).commander, foe = g.spawn('archer', 1, { x: 40, y: 0 });
  Object.assign(foe, { x: 40, y: 0 });
  g.moveCommander(0, { x: 0, y: 0 });
  const seen = () => g.sprites(undefined, { fid: 1, eyes: g.eyes(1) }).some((s) => s.id === 1_000_000);
  assert.equal(g.hideRange(c), RULES.hide.spot[3]);
  assert.notOk(g.notices(1, c));
  assert.notOk(seen(), 'piilossa, vaikka on näkösäteellä');
  foe.x = 15;
  assert.ok(g.notices(1, c) && seen(), 'läheltä huomaa');
  foe.x = 40;
  g.s.zones.push({ kind: 'eye', side: 1, x: 0, y: 0, r: 50, until: 1e9 });
  assert.ok(g.notices(1, c), '👁️ paljastaa');
  g.s.zones.length = 0;
  assert.equal(g.cast(0, 'heal'), null);
  assert.ok(g.notices(1, c) && seen(), 'taika paljastaa');
  c.shown = 0;
  g.grid.cells.fill(T.OPEN);
  g.grid.refreshDensity();
  assert.ok(g.notices(1, c), 'aukiolla ei piiloa');
});

test('vihollinen ei ammu metsään piiloutunutta komentajaa, aukiolla ampuu', () => {
  const hpAfter = (type: number) => {
    const g = start(new Uint8Array(2500).fill(type));
    found(g, { x: 0, y: -200 });
    g.s.units.length = 0;
    g.moveCommander(0, { x: 0, y: 0 });
    for (let k = 0; k < 4; k++) g.spawn('archer', 1, { x: 38, y: 0 });
    g.command(1, { type: 'move', x: 38, y: 0 });
    let hits = 0;
    run(g, 20, () => { hits += g.fx.splice(0).filter((e) => e.kind === 'shot' && Math.hypot(e.x, e.y) < 1).length; });
    return hits;
  };
  assert.equal(hpAfter(T.FOREST), 0);
  assert.ok(hpAfter(T.OPEN) > 0);
});

test('kukkulalta komentaja näkee ja taikoo kauemmas', () => {
  const at = (level: number) => {
    const g = start(new Uint8Array(2500), new Uint8Array(2500).fill(level));
    found(g);
    rich(g);
    return { sight: g.eyes(0)[0].r, range: g.spellRange(0, 'fireball'), why: g.whyNotCast(0, 'fireball', { x: 80, y: 0 }) };
  };
  const flat = at(0), hill = at(1), mountain = at(2);
  assert.equal(flat.sight, RULES.scout[0]);
  assert.equal(flat.range, SPELLS.fireball.range);
  assert.match(flat.why ?? '', /📏/);
  assert.equal(hill.why, null);
  assert.ok(mountain.sight > hill.sight && hill.sight > flat.sight && mountain.range > hill.range && hill.range > flat.range);
});

test('tähystys pidentää komentajan näköä tasoittain ja maksaa', () => {
  const g = start(new Uint8Array(10000), undefined, 1000);
  found(g);
  g.f(0).gold = 0;
  assert.match(g.upgradeScout(0) ?? '', /💰/);
  rich(g);
  const far = { x: RULES.scout[0] + 20, y: 0 };
  assert.ok(!inSight(g.sightFrom(0), far));
  const gold = g.f(0).gold;
  assert.equal(g.upgradeScout(0), null);
  assert.equal(g.f(0).gold, gold - RULES.scoutCost[0].gold!);
  assert.ok(inSight(g.sightFrom(0), far));
  while (!g.upgradeScout(0));
  assert.equal(g.commanderVision(0), RULES.scout[RULES.scout.length - 1]);
  assert.equal(g.upgradeScout(0), '✅');
});

test('metsä, talo ja mäki katkaisevat näön, kukkulalta näkee metsän yli', () => {
  const n = 100, me = { x: 5, y: 5 }, at = (x: number) => ({ x, y: 5 });
  const look = (cell: number, from: number, to: number, ground?: (x: number) => number) => {
    const cells = new Uint8Array(n * n), h = new Float32Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const m = (x + 0.5) * 10 - 500;
      if (m > from && m < to) cells[y * n + x] = cell;
      h[y * n + x] = ground?.(m) ?? 0;
    }
    return lookAround(new Grid(1000, cells, undefined, h), me, 300);
  };
  const open = look(T.OPEN, 0, 0);
  assert.ok(inSight(open, at(290)) && !inSight(open, at(310)), 'aukealla koko matka');
  const wood = look(T.FOREST, 60, 160);
  assert.ok(inSight(wood, at(50)) && inSight(wood, at(65)), 'metsän reuna näkyy');
  assert.ok(!inSight(wood, at(130)) && !inSight(wood, at(200)), 'ei metsän sisään eikä läpi');
  assert.ok(inSight(wood, { x: -200, y: 5 }), 'muualle näkyy');
  const house = look(T.HOUSE, 60, 80);
  assert.ok(inSight(house, at(50)) && !inSight(house, at(100)));
  const ridge = look(T.OPEN, 0, 0, (x) => (x > 80 && x < 120 ? 15 : 0));
  assert.ok(inSight(ridge, at(85)) && !inSight(ridge, at(160)), 'harjanteen taakse ei näe');
  const hill = look(T.FOREST, 60, 160, (x) => (x < 10 ? 40 : 0));
  assert.ok(!inSight(hill, at(130)) && inSight(hill, at(270)), 'kukkulalta metsän yli');
});

test('sumussa metsän takana oleva vihollinen on piilossa', () => {
  const n = 100, cells = new Uint8Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 54; x < 62; x++) cells[y * n + x] = T.FOREST;
  const g = start(cells, undefined, 1000);
  found(g);
  g.s.buildings = g.s.buildings.filter((b) => b.side !== 0);
  const eyes = g.eyes(0);
  assert.ok(Game.seen(eyes, { x: -140, y: 0 }) && !Game.seen(eyes, { x: 140, y: 0 }));
});

test('tie on nopein, sitten aukio, sitten metsä, myös legioonalle', () => {
  const time = (base: number, road: boolean, form: 'loose' | 'legion') => {
    const n = 100, cells = new Uint8Array(n * n).fill(base);
    if (road) for (let x = 0; x < n; x++) cells[50 * n + x] = T.ROAD;
    const g = start(cells, undefined, 1000);
    found(g, { x: -400, y: 5 });
    g.s.units.length = 0;
    g.s.sites.length = 0;
    g.s.buildings = g.s.buildings.filter((b) => b.side === 0);
    const troops = Array.from({ length: 8 }, () => g.spawn('sword', 0, { x: -380, y: 5 }));
    g.f(0).formation.inf = form;
    g.command(0, { type: 'move', x: 100, y: 5 });
    let t = 0;
    for (; t < 900 && troops.reduce((a, u) => a + u.x, 0) / 8 < 60; t += 0.25) g.tick(0.25);
    return t;
  };
  for (const form of ['loose', 'legion'] as const) {
    const road = time(T.OPEN, true, form), open = time(T.OPEN, false, form), forest = time(T.FOREST, false, form);
    assert.ok(road < open * 0.8 && open < forest * 0.8, `${form}: tie ${road} s, aukio ${open} s, metsä ${forest} s`);
  }
});

/** Pelaaja kulkee vauhdilla v (m/s) pisteestä toiseen, komentaja seuraa. */
const travel = (g: Game, from: { x: number; y: number }, to: { x: number; y: number }, v: number) => {
  const d = Math.hypot(to.x - from.x, to.y - from.y);
  for (let s = 0; s < d; s += v * 0.25) {
    const k = Math.min(1, (s + v * 0.25) / d);
    g.followPlayer(0, { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k });
    g.tick(0.25);
  }
};

test('enimmäisvauhti: kävellen komentaja pysyy mukana, juosten jää jälkeen ja saa kiinni omaa vauhtiaan', () => {
  const g = start();
  found(g);
  const c = g.f(0).commander, O = { x: 0, y: 0 };
  travel(g, O, { x: 0, y: 100 }, 1.5);
  assert.equal(g.lagging(0), null);
  assert.ok(Math.abs(c.y - 100) < 1, 'kävelijän mukana');
  const walked = g.f(0).walked;
  travel(g, { x: 0, y: 100 }, { x: 0, y: -100 }, 5);   // 200 m juosten = 40 s
  const lag = g.lagging(0);
  assert.ok(lag, 'jäi jälkeen');
  assert.ok(Math.abs(c.y - 20) < 2, `kulki 80 m, y = ${c.y}`);
  assert.ok(Math.abs(lag.left - 120) < 3);
  assert.ok(g.f(0).walked - walked < 82, 'juoksu ei tuota enempää kuin kävely');
  run(g, 61);
  assert.equal(g.lagging(0), null, 'sai kiinni');
  assert.ok(Math.abs(c.y + 100) < 1);
});

test('enimmäisvauhti: jälkeen jäänyt komentaja kiertää esteen lyhintä reittiä, saarelle suoraan', () => {
  const g = start();
  found(g);
  // Seinä x = 50, aukko vain kohdassa y > 60.
  for (let y = -250; y < 60; y += 5) g.grid.cells[g.grid.index({ x: 50, y })] = T.WATER;
  const c = g.f(0).commander;
  g.followPlayer(0, { x: 100, y: 0 });
  let top = 0;
  g.tick(0.25);
  const first = g.lagging(0)!.left;
  assert.ok(first > 155 && first < 180, `reitin pituus ${first}`);
  run(g, first / RULES.pace.max + 1, () => {
    assert.ok(g.grid.passable(g.grid.index(c)), 'ei kulje esteen läpi');
    top = Math.max(top, c.y);
  });
  assert.ok(top > 58, 'kiersi aukon kautta');
  assert.equal(g.lagging(0), null);

  const h = start();
  for (let y = -250; y < 250; y += 5) h.grid.cells[h.grid.index({ x: 50, y })] = T.WATER;
  h.castleAt(1, { x: -150, y: 0 });
  found(h);
  h.followPlayer(0, { x: 100, y: 0 });
  run(h, 52);
  assert.equal(h.lagging(0), null, 'ei jää jumiin, vaikka kartalta puuttuu silta');
});

test('enimmäisvauhti: taskussa kuljettu matka lasketaan hyväksi, mutta vain kävelyvauhtia', () => {
  const g = start();
  found(g);
  const c = g.f(0).commander;
  g.followPlayer(0, { x: 0, y: 0 });
  g.catchUp(0, 60);
  g.followPlayer(0, { x: 0, y: 100 });
  g.tick(0.25);
  assert.equal(g.lagging(0), null);
  assert.ok(Math.abs(c.y - 100) < 0.1, 'minuutissa ehtii 100 m');
  run(g, 40);
  g.catchUp(0, 20);
  g.followPlayer(0, { x: 0, y: -100 });
  g.tick(0.25);
  assert.ok(g.lagging(0));
  assert.ok(Math.abs(c.y - 59.5) < 1, `ehti 40 m, y = ${c.y}`);
  run(g, 40);
  g.followPlayer(0, { x: 0, y: 200 });
  g.tick(0.25);
  assert.ok(g.lagging(0), 'vanha hyvitys ei jää varastoon');
});

test('hevonen: heti alusta pyöräilijä pysyy mukana, mutta ei kerää enempää kuin kävelijä', () => {
  const g = start();
  g.s.horse = 'start';
  found(g);
  assert.ok(g.f(0).horse && !g.f(1).horse, 'vain pelaaja saa hevosen');
  const mana = g.f(0).mana, idle = start();
  found(idle);
  const before = idle.f(0).mana;
  travel(g, { x: 0, y: 0 }, { x: 0, y: 200 }, 5.5);
  assert.equal(g.lagging(0), null);
  assert.ok(g.f(0).commander.y > 198);
  run(idle, 200 / 5.5);
  const gain = g.f(0).mana - mana - (idle.f(0).mana - before);
  assert.ok(gain > 2.5 && gain < 4.5, `manaa kuin 73 m kävelystä: ${gain}`);
});

test('hevonen: talli avaa, hevonen haetaan omasta linnasta', () => {
  const g = start();
  g.s.horse = 'stable';
  found(g);
  rich(g);
  assert.notOk(g.f(0).horse);
  g.moveCommander(0, { x: 0, y: 55 });
  assert.equal(g.build(0, 'stable', { x: 0, y: 50 }), null);
  run(g, 20);
  assert.notOk(g.f(0).horse, 'ei vielä: komentaja ei ole linnalla');
  assert.ok(g.events.some((e) => /Hae hevonen/.test(e.text)));
  g.moveCommander(0, { x: 0, y: 10 });
  run(g, 1);
  assert.ok(g.f(0).horse);
  const none = start();
  found(none); rich(none);
  none.build(0, 'stable', { x: 40, y: 0 });
  run(none, 20);
  assert.notOk(none.f(0).horse, 'ei hevosta, jos sitä ei ole sovittu');
});

test('hevonen: laidun kartalla antaa hevosen eikä sitä voi vallata', () => {
  const g = start(new Uint8Array(10000), undefined, 1000);
  g.s.horse = 'map';
  found(g);
  const sites = g.s.sites.filter((s) => s.kind === 'horse');
  assert.equal(sites.length, 2);
  g.moveCommander(0, { x: sites[0].x + 20, y: sites[0].y });
  run(g, 12);
  assert.notOk(g.f(0).horse);
  g.moveCommander(0, sites[0]);
  run(g, 12);
  assert.ok(g.f(0).horse);
  assert.equal(sites[0].owner, -1);
});

test('pikamarssi: pitkä matka taittuu nopeammin, taistelun jälkeen ja muodostelmassa ei', () => {
  const walked = (prepare: (g: Game) => void) => {
    const g = start(new Uint8Array(10000), undefined, 1000);
    found(g);
    const u = g.spawn('sword', 0, { x: 0, y: 20 }), x = u.x, y = u.y;
    prepare(g);
    g.command(0, { type: 'move', x: 0, y: 350 }, 'inf');
    run(g, 10, () => { if (u.ft !== undefined) u.ft = g.s.time; });
    return Math.hypot(u.x - x, u.y - y);
  };
  const free = walked(() => {}), fought = walked((g) => { g.s.units[g.s.units.length - 1].ft = g.s.time; });
  assert.ok(Math.abs(free / fought - RULES.march.mult) < 0.15, `${free} / ${fought}`);
  const wall = walked((g) => { g.f(0).formation.inf = 'shieldwall'; });
  assert.ok(wall < fought, `kilpimuuri ${wall} hitaampi kuin ${fought}`);
});

test('hyökkäys: valittua vastustajaa vastaan mennään linnalle, muuten lähimmälle rakennukselle', () => {
  const g = start(new Uint8Array(10000), undefined, 1000);
  found(g);
  const c = g.castleOf(1)!, side = { x: -c.y / 3, y: c.x / 3 };
  rich(g, 1);
  g.s.buildings.push({ ...c, id: g.s.nextId++, type: 'farm', x: side.x, y: side.y, hp: 1e6 });
  const u = g.spawn('sword', 0, { x: 0, y: 0 });
  const closer = (to: { x: number; y: number }) => { const d = Math.hypot(u.x - to.x, u.y - to.y); run(g, 12); return d - Math.hypot(u.x - to.x, u.y - to.y); };
  g.command(0, { type: 'attack', fid: 1 }, 'inf');
  assert.ok(closer(c) > 20, 'kohti linnaa');
  Object.assign(u, { x: 0, y: 0 });
  g.command(0, { type: 'attack' }, 'inf');
  assert.ok(closer(side) > 20, 'kohti lähintä rakennusta');
});
