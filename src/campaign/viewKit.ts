// Käyttöliittymän pienet palikat: kuvakenapit, hinnat symboleina, vihjeet pitkällä painalluksella ja ilmoituspino.
// Periaate (Veikon toive): napeissa symbolit, ei tekstiä. Suomenkielinen nimi ja selitys näkyvät vihjeenä,
// kun nappia painaa pitkään (puhelin) tai hiiri on sen päällä (tietokone).
import { h } from '../ui/dom';
import { iconEl, rich, setText, type IconName } from '../ui/icons';
import type { Mark } from './art';
import { costText, RESOURCE_IDS, RESOURCES, type Cost, type Resource } from './content';

/** Päivitettävät osat: avoimen paneelin luvut päivitetään paikallaan noin 4 kertaa sekunnissa. */
export class Live {
  private fns: (() => void)[] = [];
  add(fn: () => void): void { this.fns.push(fn); fn(); }
  run(): void { for (const f of this.fns) f(); }
  clear(): void { this.fns = []; }
}

/** Vihje napin yläpuolella. Pitkä painallus tai hiiri päällä näyttää, lyhyt napautus toimii tavallisesti. */
export class Tips {
  readonly el = h('div', { class: 'cv-tip hidden' });
  private hideTimer = 0;
  /** Info-tila (ℹ️-nappi): napautus näyttää selityksen eikä tee toimintoa, ja napeissa näkyy nimi. */
  info = false;

  constructor(root: HTMLElement) {
    root.append(this.el);
  }

  attach(target: HTMLElement, text: () => string): void {
    let timer = 0;
    const cancel = () => clearTimeout(timer);
    target.addEventListener('pointerdown', (e) => {
      cancel();
      if (e.pointerType === 'mouse') { this.hide(); return; }
      timer = window.setTimeout(() => { target.dataset.lp = '1'; this.show(target, text()); }, 420);
    });
    target.addEventListener('pointerup', () => { cancel(); if (target.dataset.lp) this.hideSoon(1800); });
    target.addEventListener('pointercancel', cancel);
    target.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'mouse') return;
      cancel();
      timer = window.setTimeout(() => this.show(target, text()), 350);
    });
    target.addEventListener('pointerleave', (e) => { cancel(); if (e.pointerType === 'mouse') this.hide(); });
    target.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** Napin painalluksen alussa: oliko tämä pitkä painallus (vihje), jolloin napautusta ei tehdä. */
  swallow(target: HTMLElement): boolean {
    if (!target.dataset.lp) return false;
    delete target.dataset.lp;
    return true;
  }

  show(target: HTMLElement, text: string): void {
    clearTimeout(this.hideTimer);
    this.el.replaceChildren(...rich(text));
    this.el.classList.remove('hidden');
    const r = target.getBoundingClientRect(), w = this.el.offsetWidth || 200, vw = window.innerWidth || 400;
    const left = Math.max(6, Math.min(vw - w - 6, r.left + r.width / 2 - w / 2));
    this.el.style.left = `${left}px`;
    const above = r.top > 90;
    this.el.style.top = above ? '' : `${r.bottom + 8}px`;
    this.el.style.bottom = above ? `${(window.innerHeight || 800) - r.top + 8}px` : '';
  }

  hideSoon(ms: number): void {
    clearTimeout(this.hideTimer);
    this.hideTimer = window.setTimeout(() => this.hide(), ms);
  }

  hide(): void {
    clearTimeout(this.hideTimer);
    this.el.classList.add('hidden');
  }
}

/** Ilmoitukset pinona: moottorin lyhyet symbolitekstit. Sama teksti peräkkäin näytetään laskurina (×3). */
export class Toasts {
  readonly el = h('div', { class: 'cv-toasts' });

  push(text: string, ms = 2800): void {
    const last = this.el.lastElementChild as HTMLElement | null;
    if (last && last.dataset.t === text && !last.classList.contains('out')) {
      const n = Number(last.dataset.n ?? 1) + 1;
      last.dataset.n = String(n);
      last.replaceChildren(...rich(`${text} ×${n}`));
      this.expire(last, ms);
      return;
    }
    const t = h('div', { class: 'cv-toast' }, ...rich(text));
    t.dataset.t = text;
    this.el.append(t);
    while (this.el.children.length > 3) this.el.firstElementChild!.remove();
    this.expire(t, ms);
  }

  private expire(t: HTMLElement, ms: number): void {
    clearTimeout(Number(t.dataset.timer ?? 0));
    t.dataset.timer = String(window.setTimeout(() => {
      t.classList.add('out');
      setTimeout(() => t.remove(), 300);
    }, ms));
  }

  clear(): void { this.el.replaceChildren(); }
}

/** Hinta symboleina: puuttuvat resurssit punaisella. update(varat) päivittää värit. */
export function costEl(cost: Cost): { el: HTMLElement; update(have: Record<Resource, number>): void } {
  const el = h('span', { class: 'cv-cost' });
  const parts: [Resource, HTMLElement][] = [];
  for (const k of RESOURCE_IDS) {
    if (!cost[k]) continue;
    const b = h('b', {}, ...rich(`${Math.round(cost[k]!)}${RESOURCES[k].icon}`));
    parts.push([k, b]);
    el.append(b);
  }
  return {
    el,
    update(have) { for (const [k, b] of parts) b.classList.toggle('miss', have[k] < (cost[k] ?? 0)); },
  };
}

/** Lyhyen syyn ('🔒⭐3', '📏 80/60 m', '💰❌ …') selitys suomeksi vihjettä varten. */
export function explain(why: string | null): string {
  if (!why) return '';
  const lvl = why.match(/^🔒⭐(\d)/);
  if (lvl) return `Aukeaa komentajan tasolla ${lvl[1]}`;
  const castle = why.match(/^🔒🏰(\d)/);
  if (castle) return `Vaatii linnan tason ${castle[1]}`;
  if (why.startsWith('🔒🎖️')) return `Vaatii sotakoulun${why.endsWith('2') ? ' tason 2' : ''}`;
  if (why.startsWith('🔒⚒️')) return 'Vaatii pajan';
  if (why.startsWith('🔒🗿')) return 'Vaatii kutsupiirin';
  if (why.startsWith('🔒⬆️')) return 'Vaatii rakennuksen tason 2';
  if (why.startsWith('🔒')) return 'Lukittu';
  if (why.includes('❌') && /[💰🔨🌾🔮]❌/u.test(why)) return 'Ei varaa';
  if (why.startsWith('⏳')) return 'Latautuu';
  if (why.startsWith('📏')) return 'Liian kaukana komentajasta';
  if (why.startsWith('🚶')) return 'Komentajan pitää seistä paikan päällä';
  if (why.startsWith('🏘️📏')) return 'Vain linnan tai kylän lähelle';
  if (why.startsWith('↔️❌')) return 'Liian lähellä toista rakennusta';
  if (why.includes('↔️')) return 'Liian lähellä omaa linnaa tai kylää';
  if (why.startsWith('⛔')) return 'Tähän ei voi rakentaa';
  if (why.startsWith('💀')) return 'Komentaja on kaatunut';
  if (why.startsWith('🏰❓')) return 'Perusta ensin linna';
  if (why.startsWith('🏁')) return 'Peli on päättynyt';
  if (why.startsWith('✅')) return 'Valmis';
  if (why.startsWith('🚧')) return 'Rakenteilla';
  if (why.startsWith('📡')) return 'Odotetaan tarkkaa sijaintia';
  if (why.startsWith('⚔️0')) return 'Ei joukkoja';
  return '';
}

export interface TileOpts {
  icon: string | (() => string);
  /** 3D-kuvake symbolin tilalle (muuten symbolin yleinen kuvake). */
  art?: IconName;
  tip: () => string;
  on: () => void;
  /** Syy, miksi ei käytettävissä (null = käytettävissä). Lukko näkyy napin päällä, hinta punaisena. */
  why?: () => string | null;
  cost?: Cost | (() => Cost | null);
  have?: () => Record<Resource, number>;
  active?: () => boolean;
  /** Latauksen osuus 0–1 (taikojen latausrengas). */
  ring?: () => number;
  /** Pienet kuvakkeet ison kuvakkeen vieressä: mitä rakennus tuottaa. */
  makes?: Mark[];
  /** Pieni merkintä kulmassa (taso, määrä). */
  badge?: () => string;
  /** Edistymispalkki alareunassa 0–1 (koulutus). */
  bar?: () => number | null;
  cls?: string;
  key?: string;
  /** Himmennetty, mutta painettavissa (esim. tyhjä joukkoryhmä). */
  dim?: () => boolean;
  /** Syytä ei näytetä napissa (vain himmennys), esim. kun joukkoja ei ole. */
  quiet?: boolean;
  /** Valtakunnan tai rodun väri reunassa. */
  color?: () => string;
}

/**
 * Kuvakenappi. Hinta näkyy alla, lukko päällä. Napautus käytöstä poistetussa napissa näyttää syyn
 * ilmoituksena, ettei pelaajan tarvitse arvata.
 */
export function tile(o: TileOpts, tips: Tips, live: Live, toast: (t: string) => void): HTMLElement {
  const ic = h('span', { class: 'ic' });
  const btn = h('button', { class: `cv-tile${o.cls ? ` ${o.cls}` : ''}${o.color ? ' tinted' : ''}` },
    o.makes?.length ? h('span', { class: 'cv-duo' }, ic, h('span', { class: 'cv-makes' }, ...o.makes.map((m) => iconEl(m.art, m.icon)))) : ic);
  if (o.key) btn.dataset.k = o.key;
  let costPart: ReturnType<typeof costEl> | null = null, costKey = '';
  const costBox = h('span', { class: 'cv-sub' });
  btn.append(costBox);
  const lock = h('span', { class: 'lock' });
  const badge = h('span', { class: 'badge' });
  const bar = h('i', { class: 'cv-bar' }, h('b'));
  const nm = h('span', { class: 'nm' });
  btn.append(lock, badge, bar, nm);
  let lastWhy: string | null = null;
  const tipText = () => {
    const why = o.why?.() ?? null, ex = explain(why);
    const cost = typeof o.cost === 'function' ? o.cost() : o.cost ?? null;
    const price = cost && Object.keys(cost).length ? `\n${costText(cost)}` : '';
    return o.tip() + price + (ex ? `\n${why} ${ex}` : '');
  };
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (tips.swallow(btn)) return;
    if (tips.info) { tips.show(btn, tipText()); tips.hideSoon(6000); return; }
    tips.hide();
    if (lastWhy && !btn.classList.contains('soft')) return toast(lastWhy);
    o.on();
  });
  tips.attach(btn, tipText);
  live.add(() => {
    const name = o.tip().split('\n')[0].replace(/ \(.*\)$/, '');
    if (nm.textContent !== name) nm.textContent = name;
    const icon = typeof o.icon === 'function' ? o.icon() : o.icon;
    setText(ic, icon, o.art);
    const why = o.why?.() ?? null;
    lastWhy = why;
    const locked = !!why && why.startsWith('🔒');
    btn.classList.toggle('off', !!why);
    btn.classList.toggle('locked', locked);
    btn.classList.toggle('done', why === '✅');
    setText(lock, locked ? why! : '');
    const cost = typeof o.cost === 'function' ? o.cost() : o.cost ?? null;
    const ck = cost ? JSON.stringify(cost) : '';
    if (ck !== costKey) {
      costKey = ck;
      costPart = cost && ck !== '{}' ? costEl(cost) : null;
      costBox.replaceChildren(...(costPart ? [costPart.el] : []));
    }
    // Muu syy kuin hinta tai lukko (etäisyys, lataus, valmis) näytetään hinnan paikalla.
    const other = why && !locked && !o.quiet && !/[💰🔨🌾🔮]❌/u.test(why) ? why : '';
    costBox.classList.toggle('why', !!other);
    if (other) { if (costBox.textContent !== other) costBox.replaceChildren(...rich(other)); costKey = '#'; }
    else if (costPart && o.have) costPart.update(o.have());
    btn.classList.toggle('on', !!o.active?.());
    btn.classList.toggle('dim', !!o.dim?.());
    if (o.color) btn.style.setProperty('--rc', o.color());
    const p = o.ring?.() ?? 0;
    btn.style.setProperty('--ring', `${Math.round(p * 360)}deg`);
    btn.classList.toggle('cooling', p > 0);
    setText(badge, o.badge?.() ?? '');
    const b = o.bar?.() ?? null;
    bar.style.display = b === null ? 'none' : '';
    if (b !== null) (bar.firstChild as HTMLElement).style.width = `${Math.round(Math.max(0, Math.min(1, b)) * 100)}%`;
  });
  return btn;
}

/** Rivi: symboli vasemmalla (vihjeellä), napit oikealla. */
export function row(label: string, tip: string | null, tips: Tips, ...items: HTMLElement[]): HTMLElement {
  const l = h('span', { class: 'cv-label' }, ...rich(label));
  if (tip) tips.attach(l, () => tip);
  return h('div', { class: 'cv-row' }, l, h('div', { class: 'cv-tiles' }, ...items));
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Pieni palkki (0–1). */
export function meter(cls: string): { el: HTMLElement; set(v: number, color?: string): void } {
  const fill = h('b');
  const el = h('i', { class: `cv-meter ${cls}` }, fill);
  return {
    el,
    set(v, color) {
      fill.style.width = `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`;
      if (color) fill.style.background = color;
    },
  };
}
