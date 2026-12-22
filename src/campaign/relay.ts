// Käskyt kulkevat komentajalta 📯: lähellä olevat joukot kuulevat käskyn heti, muille lähtee viestinviejä.
// Linna, pääkaupunki ja vartiotornit välittävät käskyn merkkitulilla, jos komentaja on jonkin niistä lähellä.
// Joukko, jolle käsky ei ole vielä perillä, jatkaa vanhaa käskyään (Unit.lag).
import type { Vec2 } from '../core/geo';
import type { Courier, Eye, Game, Order, Unit } from './rules';
import { RULES, UNITS, type Group } from './content';

const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
const inside = (circles: Eye[], p: Vec2) => circles.some((c) => dist(c, p) <= c.r);

/** Mitä käskystä seurasi: monta joukkoa kuuli heti, monelle lähti viesti ja arvio kauimmaisen viestin ajasta (s). */
export interface Dispatch { near: number; far: number; eta: number }

/** Sama käsky pelaajan kannalta: paikkakäsky saa siirtyä hieman ilman uutta viestinviejää. */
function same(a: Order, b: Order): boolean {
  if (a.type !== b.type) return false;
  if (a.type === 'move' && b.type === 'move') return dist(a, b) < RULES.relay.same;
  if (a.type === 'attack' && b.type === 'attack') return a.fid === b.fid;
  return true;
}

/** Joukon noudattama käsky: vanha, kunnes uusi on perillä. */
export function orderOf(g: Game, u: Unit): Order {
  return u.lag ?? g.f(u.side).orders[UNITS[u.type].group];
}

/** Käsky ei ole vielä perillä. */
export function waiting(g: Game, u: Unit): boolean {
  return !!u.lag && !same(u.lag, g.f(u.side).orders[UNITS[u.type].group]);
}

/**
 * Alueet, joilla käsky kuuluu heti: komentajan ääni ja, jos komentaja on merkkitulen lähellä, kaikki siihen
 * ketjuna yhteydessä olevat merkkitulet.
 */
export function voiceAreas(g: Game, fid: number): Eye[] {
  const f = g.f(fid), R = RULES.relay;
  if (!f.alive || f.commander.down) return [];
  const voice: Eye = { x: f.commander.x, y: f.commander.y, r: R.voice[f.rangeLevel] };
  const rest = g.s.buildings.filter((b) => b.side === fid && b.left <= 0 && (b.type === 'castle' || b.type === 'capitol' || b.type === 'tower'));
  const lit: Vec2[] = [];
  const light = (near: (b: Vec2) => boolean) => {
    for (let i = rest.length - 1; i >= 0; i--) if (near(rest[i])) lit.push(...rest.splice(i, 1));
  };
  light((b) => dist(b, voice) <= voice.r);
  for (let k = 0; k < lit.length; k++) light((b) => dist(b, lit[k]) <= R.link);
  return [voice, ...lit.map((b) => ({ x: b.x, y: b.y, r: R.post }))];
}

/** Käsky joukoille: heti kuuluvilla alueilla, muille viestinviejä. Kutsutaan ennen kuin ryhmän uusi käsky kirjataan. */
export function sendOrder(g: Game, fid: number, groups: Group[], order: Order): Dispatch {
  const s = g.s, R = RULES.relay, me = g.f(fid).commander, heard = voiceAreas(g, fid), out: Dispatch = { near: 0, far: 0, eta: 0 };
  const couriers = (s.couriers ??= []), todo: Unit[] = [];
  for (const u of s.units) {
    if (u.side !== fid || u.hp <= 0 || u.guard !== undefined || !groups.includes(UNITS[u.type].group)) continue;
    const mine = couriers.find((c) => c.units.includes(u.id));
    const drop = () => { if (mine) mine.units = mine.units.filter((id) => id !== u.id); };
    if (inside(heard, u)) { delete u.lag; drop(); out.near++; continue; }
    const now = orderOf(g, u);
    u.lag = { ...now };
    if (same(now, order)) { drop(); out.near++; continue; }
    out.far++;
    // Matkalla olevan viestin sisältö tarkentuu, jos käsky on käytännössä sama.
    if (mine && same(mine.order, order)) { mine.order = { ...order }; out.eta = Math.max(out.eta, dist(mine, u) / R.speed); continue; }
    drop();
    todo.push(u);
  }
  while (todo.length) {
    const first = todo[0], pack = todo.filter((u) => dist(u, first) < R.pack);
    for (const u of pack) todo.splice(todo.indexOf(u), 1);
    couriers.push({ id: s.nextId++, side: fid, x: me.x, y: me.y, hd: Math.atan2(first.y - me.y, first.x - me.x), order: { ...order }, units: pack.map((u) => u.id) });
    out.eta = Math.max(out.eta, dist(me, first) / R.speed);
  }
  s.couriers = couriers.filter((c) => c.units.length);
  return out;
}

/** Viestinviejät liikkuvat, toimittavat käskyt tai jäävät kiinni. */
export function relayTick(g: Game, dt: number): void {
  const s = g.s, R = RULES.relay;
  if (!s.relay) return;
  // Komentaja (tai merkkituli) tuli kuuluville: joukko saa uusimman käskyn suoraan.
  for (const f of s.factions) {
    if (!f.alive) continue;
    const lagging = s.units.filter((u) => u.side === f.id && u.lag);
    if (!lagging.length) continue;
    const heard = voiceAreas(g, f.id);
    for (const u of lagging) if (inside(heard, u)) delete u.lag;
    // Botti huomaa kadonneen viestin ja lähettää uuden.
    if (f.bot && Math.floor(s.time / R.retry) !== Math.floor((s.time - dt) / R.retry)) {
      const lost = lagging.filter((u) => waiting(g, u) && !s.couriers?.some((c) => c.units.includes(u.id)));
      for (const grp of new Set(lost.map((u) => UNITS[u.type].group))) sendOrder(g, f.id, [grp], f.orders[grp]);
    }
  }
  if (!s.couriers?.length) return;
  const units = new Map(s.units.filter((u) => u.hp > 0).map((u) => [u.id, u]));
  s.couriers = s.couriers.filter((c) => {
    if (!g.f(c.side).alive) return false;
    c.units = c.units.filter((id) => units.get(id)?.lag);
    const to = units.get(c.units[0]);
    if (!to) return false;
    c.fly = !g.reachable(c, to);
    g.stepTowards(c, to, R.speed * dt, c.fly);
    if (caught(g, c)) return false;
    if (dist(c, to) > R.arrive) return true;
    for (const id of c.units) {
      const u = units.get(id)!;
      if (dist(u, c) > R.pack * 1.3) continue;
      if (same(c.order, g.f(c.side).orders[UNITS[u.type].group])) delete u.lag;
      else u.lag = { ...c.order };
      c.units = c.units.filter((x) => x !== id);
    }
    return c.units.length > 0;
  });
}

/** Vihollinen kaappaa viestinviejän: joukko tulee aivan lähelle tai komentaja kävelee kohdalle. Lentävän tavoittaa vain lentäjä. */
function caught(g: Game, c: Courier): boolean {
  const R = RULES.relay, s = g.s;
  const boss = c.fly ? undefined : s.factions.find((f) => f.id !== c.side && f.alive && !f.commander.down && dist(f.commander, c) < R.bossCatch);
  if (!boss && !s.units.some((u) => u.side !== c.side && u.hp > 0 && (!c.fly || UNITS[u.type].fly) && dist(u, c) < R.catch)) return false;
  g.fx.push({ kind: 'die', x: c.x, y: c.y, side: c.side });
  g.events.push({ text: '📯❌ 🐎💥', fid: c.side });
  if (boss) {
    g.gainXp(boss.id, R.xp);
    g.events.push({ text: `📯✊ +${R.xp}⭐`, fid: boss.id });
  }
  return true;
}
