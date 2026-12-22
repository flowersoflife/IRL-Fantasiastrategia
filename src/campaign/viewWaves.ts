// Loputtomien aaltojen käyttöliittymä: ohut rivi yläreunassa (aalto, aika, tulijat, suunta ja ⏩), pomon saapumisen iso
// ilmoitus ja laitteelle muistettu ennätys.
import type { Vec2 } from '../core/geo';
import { h } from '../ui/dom';
import { iconEl, rich, setText } from '../ui/icons';
import { unitIcon } from './art';
import { RULES, UNITS } from './content';
import type { Game } from './rules';
import { bossesOf, bossName, callWave, fromWhere, nextPlan, rushGold, type WaveAlert, type WavePlan } from './waves';
import { clock, meter, type Tips } from './viewKit';

const ARROWS = ['➡️', '↗️', '⬆️', '↖️', '⬅️', '↙️', '⬇️', '↘️'];
const RECORD = 'irl-strategia.aallot';

/** Nuoli ja matka komentajalta pisteeseen: "↗️ 340 m". */
export function pointer(from: Vec2, to: Vec2): string {
  const dx = to.x - from.x, dy = to.y - from.y;
  return `${ARROWS[(Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8]} ${Math.round(Math.hypot(dx, dy) / 10) * 10} m`;
}

/** Aallon tulijat sanoina. */
export function planText(p: WavePlan): string {
  const list = [...p.bosses.map((b) => `👑 ${bossName(b)}`), ...p.units.map((u) => `${UNITS[u.type].icon} ${UNITS[u.type].name} × ${u.count}`)];
  return `Aalto ${p.n}\n${list.join('\n')}${p.tier ? `\n⭐ kokeneisuus +${p.tier}` : ''}`;
}

export interface WaveHost { tips: Tips; toast(text: string, ms?: number): void; look(at: () => Vec2 | null): void }

/** Rivi: napautus näyttää pomon tai portaalin, ⏩ kutsuu seuraavan aallon heti. */
export function waveStrip(g: Game, fid: number, host: WaveHost): { el: HTMLElement; update(): void } {
  const num = h('b'), time = h('small'), foes = h('span', { class: 'cv-wave-foes' }), where = h('small', { class: 'cv-wave-where' }), hp = meter('boss');
  const main = h('button', { class: 'cv-wave-main' }, num, time, foes, hp.el, where), call = h('button', { class: 'cv-wave-call' }, '⏩');
  main.dataset.k = 'wave';
  call.dataset.k = 'wave:call';
  const el = h('div', { class: 'cv-win cv-wave' }, main, call), w = () => g.s.waves!;
  const target = (): { p: Vec2; boss: boolean } | null => {
    const b = bossesOf(g)[0], q = w().gates[0];
    return b ? { p: b, boss: true } : q ? { p: q, boss: false } : null;
  };
  host.tips.attach(main, () => `Seuraavaksi ${clock(Math.max(0, Math.ceil(w().next)))}\n${planText(nextPlan(g))}`);
  host.tips.attach(call, () => `Kutsu seuraava aalto heti\n💰 +${rushGold(w())}`);
  main.addEventListener('click', (e) => {
    e.stopPropagation();
    if (host.tips.swallow(main)) return;
    const t = target();
    if (t) return host.look(() => target()?.p ?? null);
    host.tips.show(main, planText(nextPlan(g)));
    host.tips.hideSoon(7000);
  });
  call.addEventListener('click', (e) => {
    e.stopPropagation();
    if (host.tips.swallow(call)) return;
    const gold = rushGold(w()), why = callWave(g, fid);
    host.toast(why ?? `⏩ Aalto ${w().n + 1} · 💰 +${gold}`, 1800);
  });
  let shown = '';
  const update = () => {
    const s = w(), t = target(), boss = t?.boss ? bossesOf(g)[0] : null, plan = nextPlan(g), key = boss ? `b${boss.type}` : `n${plan.n}`;
    setText(num, `Aalto ${Math.max(1, s.n)}`);
    // Ensimmäisen aallon alla ja aaltojen välissä: aika seuraavaan.
    setText(time, `⏳ ${clock(Math.max(0, Math.ceil(s.next)))}`);
    if (key !== shown) {
      shown = key;
      const types = boss ? [boss.type] : [...plan.bosses, ...plan.units.map((u) => u.type).reverse()].slice(0, 4);
      foes.replaceChildren(...types.map((x, i) => { const ic = iconEl(unitIcon(x), UNITS[x].icon); if (boss || i < plan.bosses.length) ic.classList.add('boss'); return ic; }));
    }
    hp.el.style.display = boss ? '' : 'none';
    if (boss) hp.set(boss.hp / (boss.max ?? boss.hp), '#e63bd0');
    setText(where, t ? pointer(g.f(fid).commander, t.p) : '');
    el.classList.toggle('danger', !!boss);
    el.classList.toggle('soon', !boss && s.next <= RULES.waves.warn);
    call.disabled = s.queue.length > 0 || s.next <= RULES.waves.rush || g.over;
  };
  update();
  return { el, update };
}

/** Pomon saapuminen: iso ilmoitus kartan päälle muutamaksi sekunniksi. Napautus kääntää kameran pomoon. */
export class BossBanner {
  readonly el = h('button', { class: 'cv-boss hidden' });
  private timer = 0;
  private go: (() => void) | null = null;

  constructor() {
    this.el.dataset.k = 'boss';
    this.el.addEventListener('click', (e) => { e.stopPropagation(); this.hide(); this.go?.(); });
  }

  show(a: WaveAlert, from: Vec2, go: (() => void) | null): void {
    if (!a.type || !a.p) return;
    this.go = go;
    const m = Math.round(Math.hypot(a.p.x - from.x, a.p.y - from.y) / 10) * 10;
    this.el.replaceChildren(h('span', { class: 'cv-boss-ic' }, iconEl(unitIcon(a.type), UNITS[a.type].icon)),
      h('span', { class: 'cv-boss-t' }, h('b', {}, `${bossName(a.type)} saapuu`), h('small', {}, `${fromWhere(from, a.p)}, ${m} m${go ? ' · napauta ja katso' : ''}`)));
    // Animaatio alkaa alusta, vaikka edellinen olisi vielä näkyvissä.
    this.el.className = 'cv-boss';
    void this.el.offsetWidth;
    this.el.classList.add('in');
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.hide(), 6500);
  }

  hide(): void {
    clearTimeout(this.timer);
    this.el.className = 'cv-boss hidden';
  }
}

/** Ilmoitus tekstinä, tai null, kun sellaista ei ole (pomon saapuminen näytetään isona). */
export function alertText(g: Game, a: WaveAlert, from: Vec2): string | null {
  if (a.kind === 'gate') {
    const gates = g.s.waves!.gates.filter((q) => q.n === a.n), near = Math.min(...gates.map((q) => Math.hypot(q.x - from.x, q.y - from.y)));
    return gates.length ? `Aalto ${a.n} tulee ${[...new Set(gates.map((q) => fromWhere(from, q)))].join(' ja ')} · ${Math.round(near / 10) * 10} m` : null;
  }
  if (a.kind === 'fall') return `💀 ${bossName(a.type!)} kaatui!`;
  if (a.kind === 'beaten') return `🛡️ Aalto ${a.n} torjuttu · 💰 +${a.gold}`;
  return null;
}

export interface WaveRecord { wave: number; time: number }
export function loadRecord(): WaveRecord | null {
  try {
    const v = JSON.parse(localStorage.getItem(RECORD) ?? 'null') as WaveRecord | null;
    return v && v.wave > 0 && v.time > 0 ? v : null;
  } catch {
    return null;
  }
}
/** Tallentaa tuloksen, jos se on ennätys: pisin aalto, tasatilanteessa pisin aika. */
export function saveRecord(r: WaveRecord): boolean {
  const old = loadRecord();
  if (old && (old.wave > r.wave || (old.wave === r.wave && old.time >= r.time))) return false;
  try { localStorage.setItem(RECORD, JSON.stringify(r)); } catch { /* ei tallennusta */ }
  return true;
}

/** Tulos häviöruudulle. */
export function waveResult(g: Game, best: WaveRecord | null, isNew: boolean): HTMLElement {
  const f = g.s.factions[0], w = g.s.waves!, cell = (icon: string, v: string, tip: string) => h('span', { title: tip }, ...rich(icon), h('b', {}, v), h('small', {}, tip));
  return h('div', { class: 'cv-wave-end' },
    h('div', { class: 'cv-wave-big' }, `Aalto ${w.n}`),
    h('div', { class: 'cv-end-sub' }, isNew ? '⭐ Uusi ennätys!' : best ? `Ennätys: aalto ${best.wave}, ${clock(best.time)}` : ''),
    h('div', { class: 'cv-wave-stats' }, cell('⏳', clock(g.s.time), 'aikaa'), cell('🛡️', String(w.beaten), 'torjuttu'), cell('⚔️', String(f.kills), 'kaatoa'), cell('💀', String(f.lost), 'menetystä'), cell('🚶', `${Math.round(f.walked)} m`, 'kävelyä')));
}
