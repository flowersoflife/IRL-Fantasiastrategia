// Loputtomat aallot 🌊: yksinpeli ilman muita valtakuntia. Hirviöitä tulee aalloittain portaaleista, jotka aukeavat linnan
// ympärille, ja jokainen aalto on edellistä pahempi. Peliä ei voi voittaa: tulos on aalto, johon asti linna ja komentaja kestivät.
// Aallon kokoonpano riippuu vain sen numerosta, joten sama aalto on aina yhtä paha. Luvut: RULES.waves.
import type { Vec2 } from '../core/geo';
import { RULES, UNITS, type UnitType } from './content';
import type { Game, Unit } from './rules';

const W = RULES.waves;
/** Hirviöiden väri kartalla: sama violetti kuin portaaleissa. */
export const WAVE_COLOR = '#a21caf';

/** Pomon vaihe: mikä se on ja miltä se tuntuu ilmoituksessa. */
export const BOSS_NAMES: Partial<Record<UnitType, string>> = { ogre: 'Ogrepäällikkö', dragon: 'Lohikäärme', giant: 'Maajättiläinen', drake: 'Tulilohikäärme' };

export interface WavePlan { n: number; units: { type: UnitType; count: number }[]; bosses: UnitType[]; /** Kokeneisuus: lisää hyökkäystä, puolustusta ja kestävyyttä. */ tier: number }
/** Portaali: auki, kunnes aalto on tullut ulos. */
export interface Gate extends Vec2 { id: number; n: number }
interface Queued { type: UnitType; gate: number; tier: number; n: number; boss?: boolean }
/** Tallennettava tila. */
export interface Waves {
  /** Viimeksi lähtenyt aalto (0 = ei vielä yhtään). */
  n: number;
  /** Sekunteja seuraavan aallon lähtöön. */
  next: number;
  gates: Gate[]; queue: Queued[]; drip: number;
  /** Aallot, joista on vielä hirviöitä jäljellä. */
  open: number[];
  /** Torjuttuja aaltoja. */
  beaten: number;
}
/** Näyttävä ilmoitus näkymälle (ei tallenneta). gate = portaalit aukesivat, boss = pomo tuli, fall = pomo kaatui, beaten = aalto torjuttu. */
export interface WaveAlert { kind: 'gate' | 'boss' | 'fall' | 'beaten'; n: number; type?: UnitType; id?: number; p?: Vec2; gold?: number }

export const newWaves = (): Waves => ({ n: 0, next: W.first, gates: [], queue: [], drip: 0, open: [], beaten: 0 });

const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
const DIRECTIONS = ['idästä', 'koillisesta', 'pohjoisesta', 'luoteesta', 'lännestä', 'lounaasta', 'etelästä', 'kaakosta'];
/** Mistä päin piste p on paikasta from katsottuna: "koillisesta". */
export const fromWhere = (from: Vec2, p: Vec2) => DIRECTIONS[(Math.round(Math.atan2(p.y - from.y, p.x - from.x) / (Math.PI / 4)) + 8) % 8];

/** Aallon n kokoonpano. Uusi hirviö tulee mukaan omassa aallossaan, ja sitä on silloin varmasti. */
export function wavePlan(n: number): WavePlan {
  const bosses: UnitType[] = [...W.bosses[n] ?? []];
  // Viimeisen luetellun aallon jälkeen pomoja on joka aallossa ja yhä enemmän.
  if (n > W.lastListed) for (let k = 0; k < 1 + Math.floor((n - W.lastListed) / 2); k++) bosses.push(W.endless[(n + k) % W.endless.length]);
  let budget = W.budget * W.growth ** (n - 1);
  const units = new Map<UnitType, number>(), add = (t: UnitType, k: number) => { units.set(t, (units.get(t) ?? 0) + k); budget -= W.price[t]! * k; };
  const known = (Object.keys(W.from) as UnitType[]).filter((t) => W.from[t]! <= n);
  for (const t of known) if (W.from[t] === n) add(t, 2);
  // Loput tasan tuttujen kesken, kalleimmat ensin.
  known.sort((a, b) => W.price[b]! - W.price[a]!);
  const share = Math.max(0, budget) / known.length;
  for (const t of known) add(t, Math.floor(share / W.price[t]!));
  while (budget >= W.price.goblin!) add('goblin', 1);
  return { n, bosses, tier: Math.max(0, Math.floor((n - W.tierFrom) / W.tierEvery) + 1), units: [...units].filter(([, c]) => c > 0).map(([type, count]) => ({ type, count })) };
}

/** Montako portaalia aalto avaa. */
export const gateCount = (n: number) => (n >= 8 ? 3 : n >= 4 ? 2 : 1);

/** Seuraava tai juuri aukeava aalto. */
export const nextPlan = (g: Game) => wavePlan(g.s.waves!.n + 1);

/**
 * Portaalien paikat: eri suunnissa linnasta, W.far metrin päässä tai alueen reunalla, maitse yhteydessä linnaan.
 * Komentajan viereen portaali aukeaa vain, jos muuta paikkaa ei ole.
 */
function openGates(g: Game, castle: Vec2, n: number): void {
  const w = g.s.waves!, grid = g.grid, c = g.human?.commander ?? g.s.factions[0].commander, spots: Vec2[] = [];
  const at = (a: number, fair: boolean): Vec2 | null => {
    for (let r: number = W.far; r >= W.near; r -= 15) {
      const p = { x: castle.x + Math.cos(a) * r, y: castle.y + Math.sin(a) * r };
      if (!grid.inside(p) || !grid.passable(grid.index(p)) || !g.reachable(castle, p)) continue;
      if (fair && !c.down && dist(p, c) < W.clear) continue;
      return grid.center(grid.index(p));
    }
    return null;
  };
  const random = g.dice, base = random() * Math.PI * 2, want = gateCount(n);
  for (const fair of [true, false]) {
    // Kokeillaan 24 suuntaa ja valitaan kaukaisimmat paikat, jotka ovat eri puolilla.
    const tries = Array.from({ length: 24 }, (_, k) => at(base + (k / 24) * Math.PI * 2, fair)).filter((p): p is Vec2 => !!p);
    tries.sort((a, b) => dist(b, castle) + random() * 60 - dist(a, castle) - random() * 60);
    for (const p of tries) if (spots.length < want && spots.every((q) => dist(p, q) > W.apart)) spots.push(p);
    if (spots.length) break;
  }
  // Saarella tai ahtaalla alueella kelpaa mikä tahansa kuljettava paikka.
  if (!spots.length) { g.randomSpot(castle, spots); }
  for (const p of spots) w.gates.push({ id: g.s.nextId++, n, x: p.x, y: p.y });
  for (const p of spots) g.fx.push({ kind: 'gate', x: p.x, y: p.y, side: -1, color: WAVE_COLOR, r: 18 });
  g.alert({ kind: 'gate', n, p: spots[0] });
}

/** Aalto lähtee: hirviöt jonoon portaaleille, pomot viimeisinä. */
function launch(g: Game, castle: Vec2): void {
  const w = g.s.waves!, plan = nextPlan(g), n = plan.n;
  if (!w.gates.some((q) => q.n === n)) openGates(g, castle, n);
  const gates = w.gates.filter((q) => q.n === n);
  const list = plan.units.flatMap((u) => Array.from({ length: u.count }, () => u.type));
  // Sekaisin, jotta sudet eivät tule kaikki yhtenä ryppäänä.
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(g.dice() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  list.forEach((type, i) => w.queue.push({ type, gate: gates[i % gates.length].id, tier: plan.tier, n }));
  plan.bosses.forEach((type, i) => w.queue.push({ type, gate: gates[i % gates.length].id, tier: plan.tier, n, boss: true }));
  w.n = n;
  w.next = W.gap;
  w.open.push(n);
}

function emerge(g: Game, q: Queued): void {
  const w = g.s.waves!, gate = w.gates.find((x) => x.id === q.gate) ?? w.gates[0];
  if (!gate) return;
  const u = g.spawn(q.type, -1, gate), full = u.hp;
  u.wave = q.n;
  if (q.tier) u.tier = q.tier;
  u.max = q.boss ? W.bossHp * q.n + full : Math.round(full * (1 + W.tierHp * q.tier));
  u.hp = u.max;
  if (!q.boss) return;
  u.boss = true;
  g.fx.push({ kind: 'roar', x: u.x, y: u.y, side: -1, color: WAVE_COLOR, r: 40 });
  g.alert({ kind: 'boss', n: q.n, type: q.type, id: u.id, p: { x: u.x, y: u.y } });
}

/** Kutsuu seuraavan aallon heti. Palauttaa syyn, miksi ei voi, tai null. Jäljellä olevasta ajasta saa kultaa. */
export function callWave(g: Game, fid: number): string | null {
  const w = g.s.waves;
  if (!w || g.over || g.s.phase !== 'play') return '🏁';
  if (w.queue.length || w.next <= W.rush) return '⏳';
  g.f(fid).gold += rushGold(w);
  w.next = W.rush;
  return null;
}
export const rushGold = (w: Waves) => Math.max(0, Math.round((w.next - W.rush) * W.rushGold));

/** Aallot eteenpäin joka askeleella. */
export function wavesTick(g: Game, dt: number): void {
  const s = g.s, w = s.waves, f = s.factions[0], castle = g.castleOf(f.id);
  if (!w || !castle || g.over) return;
  w.next -= dt;
  if (w.next <= W.warn && !w.gates.some((q) => q.n === w.n + 1)) openGates(g, castle, w.n + 1);
  if (w.next <= 0) launch(g, castle);
  if (w.queue.length && (w.drip -= dt) <= 0) {
    w.drip = W.drip;
    let alive = 0;
    for (const u of s.units) if (u.wave) alive++;
    // Portaali tuottaa yhden joka portista kerralla; kentällä on enintään W.max hirviötä (puhelimen laskenta).
    const mouths = gateCount(w.queue[0].n);
    for (let k = 0; k < mouths && w.queue.length && alive < W.max; k++, alive++) {
      if (w.queue[0].boss && k) break;
      emerge(g, w.queue.shift()!);
      if (w.queue[0]?.boss) { w.drip = W.bossPause; break; }
    }
  }
  if (w.gates.length) w.gates = w.gates.filter((q) => q.n > w.n || w.queue.some((x) => x.n === q.n));
  for (const n of [...w.open]) {
    if (w.queue.some((q) => q.n === n) || s.units.some((u) => u.wave === n && u.hp > 0)) continue;
    w.open.splice(w.open.indexOf(n), 1);
    w.beaten++;
    const gold = W.prize.gold + W.prizePer.gold * n;
    f.gold += gold;
    f.hammers += W.prize.hammers + W.prizePer.hammers * n;
    g.gainXp(f.id, W.prize.xp + W.prizePer.xp * n);
    g.alert({ kind: 'beaten', n, gold });
  }
}

/** Susiratsastajat ja sateenkaariratsastajat jahtaavat komentajaa, jos huomaavat hänet; muut marssivat linnalle. */
export const hunts = (u: Unit) => u.type === 'wolf' || u.type === 'rainbow';

/** Elossa olevat pomot, isoin uhka (lähinnä linnaa) ensin. */
export function bossesOf(g: Game): Unit[] {
  const c = g.castleOf(0) ?? { x: 0, y: 0 };
  return g.s.units.filter((u) => u.boss && u.hp > 0).sort((a, b) => dist(a, c) - dist(b, c));
}
export const bossName = (type: UnitType) => BOSS_NAMES[type] ?? UNITS[type].name;
