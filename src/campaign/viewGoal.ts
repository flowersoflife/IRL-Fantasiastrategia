// Voittotavan edistyminen yläreunassa: ohut rivi, jossa on tavoite, matka obeliskille ja jokaisen valtakunnan palkki.
import { h } from '../ui/dom';
import { rich, setText } from '../ui/icons';
import type { Game } from './rules';
import { GOALS, goalOf, goalShare, goalTarget, obeliskOf, obeliskSleep, pointRate } from './victory';
import { clock, meter, type Tips } from './viewKit';

const ARROWS = ['➡️', '↗️', '⬆️', '↖️', '⬅️', '↙️', '⬇️', '↘️'];

/** Eteneminen tekstinä: aika tai pisteet tavoitteesta. */
export function goalCount(g: Game, fid: number): string {
  const v = g.f(fid).goal ?? 0, target = goalTarget(g);
  return goalOf(g) === 'points' ? `${Math.floor(v)}/${target}` : `${clock(Math.floor(v))}/${clock(target)}`;
}

/** Rivi ja sen päivitys, tai null, kun pelataan valloitusta. fid = oma valtakunta (null = bottiottelu). */
export function goalStrip(g: Game, fid: number | null, tips: Tips): { el: HTMLElement; update(): void } | null {
  const id = goalOf(g), d = GOALS[id];
  if (id === 'conquest') return null;
  const state = h('small'), lead = h('span', { class: 'cv-win-lead' }, h('span', { class: 'i' }, ...rich(d.icon)), state);
  const el = h('button', { class: `cv-win${g.s.factions.length > 2 ? ' many' : ''}` }, lead);
  el.dataset.k = 'goal';
  // Oma valtakunta ensin, muut pelin järjestyksessä.
  const list = [...g.s.factions].sort((a, b) => Number(b.id === fid) - Number(a.id === fid));
  const parts = list.map((f) => {
    const bar = meter('goal'), n = h('b'), who = h('span', { class: `cv-win-who${f.id === fid ? ' me' : ''}` }, h('span', { class: 'i' }, ...rich(f.icon)), bar.el, n);
    who.style.setProperty('--c', f.color);
    el.append(who);
    return { f, bar, n, who };
  });
  const tip = () => [d.name, d.info, ...list.filter((f) => f.alive).map((f) => `${f.icon} ${goalCount(g, f.id)}${id === 'points' ? ` · +${pointRate(g, f.id)} / min` : ''}`)].join('\n');
  tips.attach(el, tip);
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    if (tips.swallow(el)) return;
    tips.show(el, tip());
    tips.hideSoon(7000);
  });
  const update = () => {
    const site = obeliskOf(g), sleep = obeliskSleep(g);
    let text = '';
    if (site) {
      if (sleep) text = `💤${clock(sleep)}`;
      else if (site.contested) text = '⚔️';
      const c = fid !== null ? g.f(fid).commander : null;
      if (c && !c.down) {
        const dx = site.x - c.x, dy = site.y - c.y, away = Math.hypot(dx, dy);
        text += away > 30 ? ` ${ARROWS[(Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8]}${Math.round(away)} m` : ' 📍';
      }
    }
    setText(state, text.trim());
    for (const p of parts) {
      p.bar.set(goalShare(g, p.f.id), p.f.color);
      setText(p.n, id === 'points' ? String(Math.floor(p.f.goal ?? 0)) : clock(Math.floor(p.f.goal ?? 0)));
      p.who.classList.toggle('out', !p.f.alive);
      p.who.classList.toggle('holds', site?.owner === p.f.id);
      p.who.classList.toggle('near', p.f.id !== fid && p.f.alive && goalShare(g, p.f.id) > 0.7);
    }
  };
  update();
  return { el, update };
}
