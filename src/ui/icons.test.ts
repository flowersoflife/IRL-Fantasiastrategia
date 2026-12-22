// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { RESOURCES } from '../campaign/content';
import { h } from './dom';
import { iconHtml, rich, setText } from './icons';

describe('kuvakkeet', () => {
  it('rich vaihtaa emojit kuvakkeiksi ja säilyttää tekstin', () => {
    const el = h('div', {}, ...rich('💰❌ 60💰 🧝‍♀️ ⚔️3'));
    expect(el.textContent).toBe('💰❌ 60💰 🧝‍♀️ ⚔️3');
    expect([...el.querySelectorAll('.ico')].map((x) => x.textContent)).toEqual(['💰', '💰', '🧝‍♀️', '⚔️']);
  });
  it('setText rakentaa sisällön vain muutoksesta', () => {
    const el = h('span', {});
    setText(el, '⭐2');
    const first = el.firstChild;
    setText(el, '⭐2');
    expect(el.firstChild).toBe(first);
    setText(el, '');
    expect(el.childNodes.length).toBe(0);
  });
  it('resursseilla on kuvake, tuntematon merkki jää tekstiksi', () => {
    for (const r of Object.values(RESOURCES)) expect(iconHtml(null, r.icon)).toContain('class="ico"');
    expect(iconHtml(null, '🤖')).toBe('🤖');
  });
});
