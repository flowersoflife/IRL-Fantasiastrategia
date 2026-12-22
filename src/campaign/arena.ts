// Areena: kaksi armeijaa vastakkain tyhjällä kentällä ilman linnoja, taikoja ja komentajia. Kertoo kunkin joukon arvon
// kahdella tavalla: samalla hinnalla (kannattaako kouluttaa) ja samalla määrällä (kannattaako, kun joukkokatto on täynnä).
// Ajetaan komennolla `npm run sim:arena`.
import { Game, maxHp, newGame, UNITS, type Cost, type UnitType } from './rules';
import { seeded } from './sim';
import { Grid, T } from './terrain';

/** Resurssien arvo kultana: hakut ja mana ovat pelissä niukempia kuin kulta, ruokaa on eniten. */
export const WORTH = { gold: 1, hammers: 1.5, food: 0.7, mana: 2.5 };
export const worth = (c: Cost) => (c.gold ?? 0) * WORTH.gold + (c.hammers ?? 0) * WORTH.hammers + (c.food ?? 0) * WORTH.food + (c.mana ?? 0) * WORTH.mana;

const SIZE = 600, GAP = 130, MAX_TIME = 240;
const open = () => new Uint8Array(new Grid(SIZE).cells.length).fill(T.OPEN);

/** Yksi taistelu: a kpl joukkoa A vastaan b kpl joukkoa B. Palauttaa, kuinka suuri osuus kummastakin jäi eloon. */
export function fight(a: [UnitType, number][], b: [UnitType, number][], seed: number): [number, number] {
  const rand = seeded(seed), cells = open();
  const s = newGame({ lat: 60, lon: 22 }, SIZE, cells, undefined, 'mixed', [{ race: 'human', bot: true }, { race: 'human', bot: true }], 'bots');
  const g = new Game(s, rand);
  s.phase = 'play';
  const sides = [a, b].map((army, side) => {
    const c = s.factions[side].commander, dir = side ? 1 : -1;
    c.x = dir * 290; c.y = 290;
    let k = 0, full = 0;
    const n = army.reduce((sum, x) => sum + x[1], 0);
    for (const [type, count] of army) for (let i = 0; i < count; i++, k++) {
      const u = g.spawn(type, side, { x: 0, y: 0 });
      // Ampujat ja koneet taakse, muut riviin.
      const back = UNITS[type].group === 'ranged' || UNITS[type].group === 'magic' || UNITS[type].group === 'siege' ? 18 : 0;
      u.x = dir * (GAP / 2 + back + Math.floor(k / 8) * 8); u.y = ((k % 8) - (Math.min(8, n) - 1) / 2) * 9;
      full += maxHp(type);
    }
    s.factions[side].gold = s.factions[side].food = 0;
    g.command(side, { type: 'move', x: -dir * (GAP / 2), y: 0 });
    return full;
  });
  const left = (side: number) => s.units.reduce((sum, u) => sum + (u.side === side ? Math.max(0, u.hp) : 0), 0) / sides[side];
  while (s.time < MAX_TIME) {
    g.tick(0.25);
    g.fx.length = g.events.length = 0;
    if (!s.units.some((u) => u.side === 0) || !s.units.some((u) => u.side === 1)) break;
  }
  return [left(0), left(1)];
}

/** A:n etumatka −1…1 (jäljelle jäänyt osuus miinus vastustajan) keskiarvona monesta taistelusta, puolet vaihtaen. */
export function duel(a: UnitType, b: UnitType, mode: 'cost' | 'count', rounds = 6, budget = 420, count = 8): number {
  const na = mode === 'count' ? count : budget / worth(UNITS[a].cost), nb = mode === 'count' ? count : budget / worth(UNITS[b].cost);
  let sum = 0;
  for (let k = 0; k < rounds; k++) {
    // Murto-osat arvotaan, jotta keskiarvo vastaa tarkkaa hintaa.
    const r = seeded(k * 97 + 5), int = (n: number) => Math.max(1, Math.floor(n + r()));
    const x = int(na), y = int(nb);
    const [l0, l1] = k % 2 ? fight([[b, y]], [[a, x]], k + 1).reverse() as [number, number] : fight([[a, x]], [[b, y]], k + 1);
    sum += l0 - l1;
  }
  return sum / rounds;
}

/** Taulukko: jokainen joukko jokaista vastaan. Viimeinen sarake on keskiarvo. */
export function matrix(types: UnitType[], mode: 'cost' | 'count', rounds = 6): string {
  const score = new Map<string, number>();
  types.forEach((a, i) => types.slice(i + 1).forEach((b) => { const v = duel(a, b, mode, rounds); score.set(`${a}|${b}`, v); score.set(`${b}|${a}`, -v); }));
  const cell = (v: number) => String(Math.round(v * 100)).padStart(6);
  const mean = (a: UnitType) => types.reduce((sum, b) => sum + (score.get(`${a}|${b}`) ?? 0), 0) / (types.length - 1);
  return [
    `${mode === 'cost' ? 'Sama hinta' : 'Sama määrä joukkoja'} (jäljelle jäänyt osuus, + = rivin joukko voittaa)`,
    ''.padEnd(10) + types.map((t) => t.slice(0, 5).padStart(6)).join('') + '    ka.  hinta',
    ...types.map((a) => a.padEnd(10) + types.map((b) => (a === b ? '     ·' : cell(score.get(`${a}|${b}`)!))).join('') + ` ${cell(mean(a))} ${String(Math.round(worth(UNITS[a].cost))).padStart(5)}`),
  ].join('\n');
}
