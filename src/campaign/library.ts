// 📖 Kirjasto: rakennuspolut (taso 1 → 2 → 3), yksiköt, taiat ja päivitykset yhdessä selattavassa näkymässä.
// Avautuu ☰-valikosta ja rakennusvalikon 📖-napista. Jos peli on käynnissä, näyttää myös oman tilanteen
// (✅ rakennettu, 🔒 lukittu) ja oman rodun yksikkönimet.
import { h } from '../ui/dom';
import { rich, type IconName } from '../ui/icons';
import { BUILDING_ICON, FORMATION_ICON, SPELL_ICON, unitIcon, UPGRADE_ICON } from './art';
import {
  BUILDINGS, CASTLE_LEVELS, castleUnits, costText, FORMATION_IDS, FORMATIONS, GROUPS, RACES, RULES, SPELL_IDS, SPELLS, UNITS, UPGRADE_IDS, UPGRADES, XP_LEVELS, maxLevel, MONSTERS,
  type BuildingType, type Cost, type Game, type RaceId, type UnitType,
} from './rules';
import { PLACES } from './places';
import { GOAL_IDS, GOALS, goalText, LENGTH_IDS } from './victory';
import { FOREST_SPEED, T, TERRAIN } from './terrain';

type Tab = 'goals' | 'build' | 'units' | 'spells' | 'upgrades' | 'terrain';
const TABS: [Tab, string, string][] = [['goals', '🏆', 'Voitto'], ['build', '🏗️', 'Rakennukset'], ['units', '⚔️', 'Yksiköt'], ['spells', '✨', 'Taiat'], ['upgrades', '⚒️', 'Päivitykset'], ['terrain', '🌲', 'Maasto']];

export interface LibraryCtx { game: Game | null; fid: number; race: RaceId }

let open: HTMLElement | null = null;
let lastTab: Tab = 'build';

/** Avaa kirjaston (tai sulkee, jos se on jo auki). */
export function openLibrary(ctx: LibraryCtx, tab?: Tab): void {
  if (open) { open.remove(); open = null; if (!tab) return; }
  const body = h('div', { class: 'lib-body' });
  const tabs = h('div', { class: 'lib-tabs' });
  const show = (t: Tab) => {
    lastTab = t;
    for (const b of tabs.children) b.classList.toggle('on', (b as HTMLElement).dataset.t === t);
    body.replaceChildren(...render(t, ctx));
    body.scrollTop = 0;
  };
  for (const [t, icon, name] of TABS) {
    const b = h('button', { class: 'lib-tab', onclick: () => show(t) }, h('span', {}, ...rich(icon)), h('small', {}, name));
    b.dataset.t = t;
    tabs.append(b);
  }
  const close = () => { el.remove(); open = null; document.removeEventListener('keydown', esc); };
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
  const el = h('div', { class: 'lib' },
    h('div', { class: 'lib-head' }, h('b', {}, ...rich('📖 Kirjasto')), tabs, h('button', { class: 'lib-x', title: 'Sulje', onclick: close }, '✕')),
    body,
  );
  el.addEventListener('click', (e) => e.stopPropagation());
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  el.addEventListener('wheel', (e) => e.stopPropagation());
  document.addEventListener('keydown', esc);
  document.body.append(el);
  open = el;
  show(tab ?? lastTab);
}

function render(t: Tab, ctx: LibraryCtx): HTMLElement[] {
  switch (t) {
    case 'goals': return goals(ctx);
    case 'build': return buildings(ctx);
    case 'units': return units(ctx);
    case 'spells': return spells(ctx);
    case 'upgrades': return upgrades(ctx);
    case 'terrain': return terrain();
  }
}

// ---------- Apurit ----------

const cost = (c: Cost) => (costText(c) ? h('span', { class: 'lib-cost' }, ...rich(costText(c))) : h('span', { class: 'lib-cost free' }, 'ilmainen'));
const badge = (text: string, cls = '') => h('span', { class: `lib-badge ${cls}` }, ...rich(text));
const arrow = () => h('div', { class: 'lib-arrow' }, '➜');
const section = (title: string, ...children: HTMLElement[]) => h('section', { class: 'lib-sec' }, h('h3', {}, ...rich(title)), ...children);
const path = (...steps: HTMLElement[]) => {
  const row = h('div', { class: 'lib-path' });
  steps.forEach((s, i) => { if (i) row.append(arrow()); row.append(s); });
  return row;
};

function step(icon: string, title: string, lines: (string | HTMLElement)[], opts: { level?: string; cls?: string; art?: IconName } = {}): HTMLElement {
  return h('div', { class: `lib-step ${opts.cls ?? ''}` },
    h('div', { class: 'lib-step-top' }, h('span', { class: 'lib-ic' }, ...rich(icon, opts.art)), h('div', { class: 'lib-t' }, h('b', {}, title), ...(opts.level ? [badge(opts.level, 'lvl')] : []))),
    ...lines.map((l) => (typeof l === 'string' ? h('div', { class: 'lib-l' }, ...rich(l)) : l)));
}

function unitLook(ctx: LibraryCtx, type: UnitType): { icon: string; name: string } {
  const d = UNITS[type], look = RACES[ctx.race].look[type];
  return { icon: look?.icon ?? d.icon, name: look?.name ?? d.name };
}

const unitChip = (ctx: LibraryCtx, type: UnitType) => {
  const u = unitLook(ctx, type);
  return h('span', { class: 'lib-chip', title: u.name }, ...rich(u.icon, unitIcon(type, ctx.race)), ` ${u.name}`);
};

/** Oma tilanne: montako rakennettu, ja mikä taso. */
function status(ctx: LibraryCtx, type: BuildingType): HTMLElement | null {
  const g = ctx.game;
  if (!g || ctx.fid < 0) return null;
  const mine = g.s.buildings.filter((b) => b.side === ctx.fid && b.type === type);
  if (!mine.length) {
    const d = BUILDINGS[type], f = g.f(ctx.fid);
    return d.castle && f.castleLevel < d.castle ? badge(`🔒🏰${d.castle}`, 'lock') : null;
  }
  const top = Math.max(...mine.map((b) => b.lvl));
  return badge(`✅ ${mine.length}${top > 1 ? ` · ⬆️${top}` : ''}`, 'ok');
}

// ---------- Voittotavat ----------

function goals(ctx: LibraryCtx): HTMLElement[] {
  const now = ctx.game && ctx.game.s.phase !== 'setup' ? ctx.game.s.goal ?? 'conquest' : null, G = RULES.goal;
  return [
    section('🏆 Voittotavat (valitaan ennen peliä)', h('div', { class: 'lib-grid' }, ...GOAL_IDS.map((id) => step(GOALS[id].icon, GOALS[id].name, [
      GOALS[id].info,
      ...(id === 'conquest' ? [] : [h('div', { class: 'lib-l dim' }, LENGTH_IDS.map((l) => goalText(id, l)).join(' · '))]),
      ...(now === id ? [badge('📍 nyt', 'ok')] : []),
    ])))),
    section('📜 Aina voimassa', h('div', { class: 'lib-grid' },
      step('💀', 'Häviö', ['Komentajan kaatuminen tai linnan menetys pudottaa pelistä.']),
      step('⚔️', 'Viimeinen pystyssä', ['Muiden kaataminen voittaa jokaisessa voittotavassa.']))),
    section('🗼 Obeliski', h('div', { class: 'lib-grid' },
      step('🗼', 'Paikka', ['Linnojen puolivälissä, kuivalla maalla talojen ulkopuolella, mieluiten polun varrella.']),
      step('💤', 'Herää', [`${G.wake / 60} minuutin kohdalla. Sen jälkeen kaikki näkevät sen ympäristön, eikä komentaja ole siellä piilossa.`]),
      step('⏱️', 'Kello', ['Aika kertyy eikä nollaudu, vaikka paikan menettäisi. Kahden valtakunnan ollessa paikalla kello seisoo.']))),
  ];
}

// ---------- Rakennukset ----------

function buildingCard(ctx: LibraryCtx, type: BuildingType): HTMLElement {
  const d = BUILDINGS[type];
  const lines: (string | HTMLElement)[] = [cost(d.cost), d.info];
  const req: string[] = [];
  if (d.castle) req.push(`🏰${d.castle}`);
  if (d.max) req.push(`max ${d.max}`);
  if (req.length) lines.push(h('div', { class: 'lib-l dim' }, ...rich(req.join(' · '))));
  if (type === 'circle') lines.push(summonChips(1));
  if (d.units?.[0]) lines.push(h('div', { class: 'lib-chips' }, ...d.units[0].map((u) => unitChip(ctx, u))));
  const st = status(ctx, type);
  if (st) lines.push(st);
  return step(d.icon, d.name, lines, { level: d.ups ? '1' : undefined, art: BUILDING_ICON[type] });
}

/** Kutsupiirin tason avaamat kutsut. */
const summonChips = (lvl: number) => h('div', { class: 'lib-chips' }, ...SPELL_IDS.filter((id) => SPELLS[id].circle === lvl).map((id) => h('span', { class: 'lib-chip' }, ...rich(SPELLS[id].icon, SPELL_ICON[id]), ` ${SPELLS[id].name}`)));

/** Rakennuksen tasot 2 ja 3: hinta, linnan taso ja mitä uutta aukeaa. */
function levelCard(ctx: LibraryCtx, type: BuildingType, lvl: number): HTMLElement {
  const d = BUILDINGS[type], up = d.ups![lvl - 2];
  const lines: (string | HTMLElement)[] = [cost(up.cost), h('div', { class: 'lib-l dim' }, ...rich(`vaatii 🏰${up.castle}`))];
  if (type === 'circle') lines.push(summonChips(lvl));
  const extra = d.units?.[lvl - 1];
  if (extra) lines.push(h('div', { class: 'lib-chips' }, ...extra.map((u) => unitChip(ctx, u))));
  if (type === 'warschool') lines.push(h('div', { class: 'lib-chips' }, ...FORMATION_IDS.filter((f) => FORMATIONS[f].school === 2).map((f) => h('span', { class: 'lib-chip' }, ...rich(FORMATIONS[f].icon, FORMATION_ICON[f]), ` ${FORMATIONS[f].name}`))));
  return step(d.icon, `${d.name} ${lvl}`, lines, { level: String(lvl), cls: 'up', art: BUILDING_ICON[type] });
}

function buildings(ctx: LibraryCtx): HTMLElement[] {
  const castle = CASTLE_LEVELS.map((l, i) => step('🏰', l.name, [
    cost(l.cost),
    `rakennusalue ${RULES.castleZone[i]} m · kestävyys ×${l.hp}${l.income ? ` · +${l.income} 💰/s` : ''}${l.radius ? ` · keruu +${l.radius} m` : ''}`,
    h('div', { class: 'lib-chips' }, ...castleUnits(i + 1).map((u) => unitChip(ctx, u))),
    ...(ctx.game && ctx.fid >= 0 && ctx.game.f(ctx.fid).castleLevel === i + 1 ? [badge('📍 nyt', 'ok')] : []),
  ], { level: String(i + 1), cls: i ? 'up' : '' }));
  const range = RULES.buildRange.map((r, i) => step('📏', `Kantama ${r} m`, [i ? cost(RULES.rangeCost[i - 1]) : 'alussa'], { level: String(i + 1), cls: i ? 'up' : '' }));
  const scout = RULES.scout.map((r, i) => step('👁️', `Näkee ${r} m`, [i ? cost(RULES.scoutCost[i - 1]) : 'alussa'], { level: String(i + 1), cls: i ? 'up' : '' }));
  const Z = RULES.villageZone;
  const town = [
    step(BUILDINGS.village.icon, BUILDINGS.village.name, [cost(BUILDINGS.village.cost), `komentaja paikan päällä · rakennusalue ${Z.base} m`, ...[status(ctx, 'village')].filter((x): x is HTMLElement => !!x)]),
    step(BUILDINGS.hall.icon, BUILDINGS.hall.name, [cost(BUILDINGS.hall.cost), `alue ${Z.hall} m · 1 per kylä`, ...[status(ctx, 'hall')].filter((x): x is HTMLElement => !!x)], { cls: 'up' }),
    step(BUILDINGS.capitol.icon, BUILDINGS.capitol.name, [cost(BUILDINGS.capitol.cost), `alue ${Z.capitol} m · 1 per pelaaja · 🏰${BUILDINGS.capitol.castle}`, ...[status(ctx, 'capitol')].filter((x): x is HTMLElement => !!x)], { cls: 'up' }),
  ];
  const upgradable = (Object.keys(BUILDINGS) as BuildingType[]).filter((t) => BUILDINGS[t].ups);
  const producers = (Object.keys(BUILDINGS) as BuildingType[]).filter((t) => BUILDINGS[t].units && !BUILDINGS[t].ups);
  const others: BuildingType[] = ['farm', 'lumber', 'mine', 'smithy', 'tower'];
  return [
    section('🏰 Kehityspolku: linnan taso avaa parempia joukkoja', path(...castle)),
    section('📏 Käskyn kantama (linnasta)', path(...range)),
    section('👁️ Tähystys: kuinka kauas komentaja näkee sumussa (linnasta)', path(...scout)),
    section('🏘️ Kylästä pääkaupungiksi', path(...town)),
    section('⬆️ Kehitettävät rakennukset', ...upgradable.map((t) => path(buildingCard(ctx, t), ...Array.from({ length: maxLevel(t) - 1 }, (_, i) => levelCard(ctx, t, i + 2))))),
    section('⚔️ Muut joukkojen rakennukset', h('div', { class: 'lib-grid' }, ...producers.map((t) => buildingCard(ctx, t)))),
    section('🏛️ Oikeiden talojen fantasiarakennukset (komentaja viereen)', h('div', { class: 'lib-grid' }, ...Object.values(PLACES).map((p) => step(p.icon, p.name, [p.take ? '🚩 vallattava' : `🚶 käynti, uudestaan ${RULES.places.again / 60} min päästä`, p.info])))),
    section('🌾 Talous ja tuki', h('div', { class: 'lib-grid' }, ...others.map((t) => buildingCard(ctx, t)))),
  ];
}

// ---------- Yksiköt ----------

function unitCard(ctx: LibraryCtx, type: UnitType, from?: { b: BuildingType; lvl: number }): HTMLElement {
  const d = UNITS[type], s = d.stats, u = unitLook(ctx, type);
  const stat = (icon: string, v: number | undefined, title: string) => (v ? h('span', { class: 'lib-stat', title }, ...rich(`${icon}${v}`)) : null);
  const stats = [
    stat('⚔️', s.atk, 'hyökkäys'), stat('🛡️', s.def, 'puolustus'), stat('🪖', s.armor, 'panssari'), stat('🏹', s.ranged, 'kaukoisku'),
    stat('✨', s.sp, 'taikavoima'), stat('🌀', s.resist, 'taikasuoja'), stat('❤️', s.hp, 'kestävyys / hahmo'), stat('💥', s.hits && s.hits > 1 ? s.hits : 0, 'iskuja'),
  ].filter((x): x is HTMLElement => !!x);
  const notes: string[] = [];
  if (d.shield) notes.push('🛡️ kilpi');
  if (d.fly) notes.push('🪽 lentää');
  if (d.venom) notes.push('☠️ myrkky');
  if (d.firstStrike) notes.push('⚡ iskee ensin');
  if (s.vsHorse) notes.push(`🐴 +${s.vsHorse} ratsuja vastaan`);
  if (d.siege ?? d.smash) notes.push(`🏚️ ×${d.siege ?? d.smash} rakennuksiin`);
  if (s.dmg && s.dmg > 1) notes.push(`🩸 ${s.dmg} vahinkoa osumasta`);
  if (d.splash) notes.push(`💥 roiske ${d.splash} m`);
  if (s.sb) notes.push(`👥 ${s.sb.per}+ yhdessä: ${[s.sb.atk && `+${s.sb.atk}⚔️`, s.sb.def && `+${s.sb.def}🛡️`, s.sb.armor && `+${s.sb.armor}🪖`].filter(Boolean).join(' ')}`);
  const lines: (string | HTMLElement)[] = [
    cost(d.cost),
    h('div', { class: 'lib-stats' }, ...stats, h('span', { class: 'lib-stat', title: 'hahmoja' }, ...rich(`👥${d.figs}`))),
    `🏃 ${d.speed} m/s · 📏 ${d.range} m${d.every ? ` · ⏱️ ${d.every} s · max ${d.cap}` : ''}`,
    ...(notes.length ? [h('div', { class: 'lib-l dim' }, ...rich(notes.join(' · ')))] : []),
  ];
  if (from) lines.unshift(h('div', { class: 'lib-l dim' }, ...rich(`${BUILDINGS[from.b].icon} ${BUILDINGS[from.b].name}${from.lvl > 1 ? ` ⬆️${from.lvl}` : ''}`)));
  return step(u.icon, u.name, lines, { level: GROUPS[d.group].icon, cls: from && from.lvl > 1 ? 'up' : '', art: unitIcon(type, ctx.race) });
}

function units(ctx: LibraryCtx): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const t of Object.keys(BUILDINGS) as BuildingType[]) {
    const d = BUILDINGS[t];
    if (!d.units) continue;
    const levels = d.units.map((list, i) => h('div', { class: 'lib-col' }, ...list.map((u) => unitCard(ctx, u, { b: t, lvl: i + 1 }))));
    out.push(section(`${d.icon} ${d.name}${levels.length > 1 ? ` (tasot 1–${levels.length})` : ''}`, path(...levels)));
  }
  out.push(section(`${BUILDINGS.circle.icon} Kutsuttavat (tasot 1–3)`, path(...[1, 2, 3].map((l) => h('div', { class: 'lib-col' },
    ...SPELL_IDS.filter((id) => SPELLS[id].circle === l).map((id) => unitCard(ctx, SPELLS[id].calls!.unit, { b: 'circle', lvl: l })))))));
  out.push(section('👹 Hirviöt (vartioivat kohteita)', h('div', { class: 'lib-grid' }, ...MONSTERS.map((u) => unitCard({ ...ctx, race: 'human' }, u)))));
  return out;
}

// ---------- Taiat ----------

function spells(ctx: LibraryCtx): HTMLElement[] {
  const lvl = ctx.game && ctx.fid >= 0 ? ctx.game.level(ctx.fid) : 0;
  const out: HTMLElement[] = [];
  for (let l = 1; l <= XP_LEVELS.length; l++) {
    const list = SPELL_IDS.filter((id) => SPELLS[id].level === l);
    if (!list.length) continue;
    out.push(section(`⭐${l} komentajan taso${l > 1 ? ` (${XP_LEVELS[l - 1]} kokemusta)` : ''}${lvl && lvl < l ? ' 🔒' : ''}`, h('div', { class: 'lib-grid' }, ...list.map((id) => {
      const s = SPELLS[id];
      return step(s.icon, s.name, [
        h('span', { class: 'lib-cost' }, ...rich(`${s.mana}🔮`)),
        s.info,
        h('div', { class: 'lib-l dim' }, ...rich([s.school, `⏳ ${s.cooldown} s`, s.range ? `📏 ${s.range} m` : '🧍 ympärillä', s.radius ? `⭕ ${s.radius} m` : '', s.time ? `⏱️ ${s.time} s` : '', s.circle ? `🔒 kutsupiiri${s.circle > 1 ? ` ⬆️${s.circle}` : ''}` : ''].filter(Boolean).join(' · '))),
      ], { cls: lvl && lvl < l ? 'locked' : '', art: SPELL_ICON[id] });
    }))));
  }
  return out;
}

// ---------- Maasto ----------

function terrain(): HTMLElement[] {
  const x = (v: number) => `×${String(v).replace('.', ',')}`, V = RULES.vantage, H = RULES.hide.spot, see = (l: number) => Math.round(RULES.scout[0] * V.vision[l]);
  const speed = (icon: string, name: string, v: string) => step(icon, name, [`nopeus ${v}`]);
  return [
    section('👑 Komentajan paikka', h('div', { class: 'lib-grid' },
      step('🌲', 'Metsä: piilossa', [`vihollinen huomaa vasta läheltä: harva ${H[1]} m, tavallinen ${H[2]} m, tiheä ${H[3]} m`, h('div', { class: 'lib-l dim' }, ...rich(`taika tai isku paljastaa ${RULES.hide.reveal} s, samoin vihollisen 👁️`))]),
      step('🌾', 'Pelto ja aukio: hyvä näköala', [`näet ${see(0)} m, tähystyksellä enemmän`, h('div', { class: 'lib-l dim' }, 'metsä, talot, kalliot ja mäet peittävät, mitä niiden takana on')]),
      step('⛰️', 'Kukkula', [`näet ${see(1)} m metsän yli (tasaisella ${see(0)} m)`, `taiat kantavat ${x(V.spell[1])}`]),
      step('🏔️', 'Vuori', [`näet ${see(2)} m`, `taiat kantavat ${x(V.spell[2])}`]))),
    section('⚔️ Joukkojen nopeus', h('div', { class: 'lib-grid' },
      speed('🛣️', 'Tie', x(TERRAIN[T.ROAD].speed)), speed('🥾', 'Polku', x(TERRAIN[T.PATH].speed)), speed('🟩', 'Aukio', x(TERRAIN[T.OPEN].speed)),
      speed('🌾', 'Pelto', x(TERRAIN[T.FIELD].speed)), speed('🌲', 'Metsä', `${x(FOREST_SPEED[1])} harva, ${x(FOREST_SPEED[2])} tavallinen, ${x(FOREST_SPEED[3])} tiheä`),
      speed('🟫', 'Suo', x(TERRAIN[T.WETLAND].speed)), speed('〰️', 'Oja', x(TERRAIN[T.DITCH].speed)))),
  ];
}

// ---------- Päivitykset ----------

function upgrades(ctx: LibraryCtx): HTMLElement[] {
  const f = ctx.game && ctx.fid >= 0 ? ctx.game.f(ctx.fid) : null;
  const forms = FORMATION_IDS.filter((id) => FORMATIONS[id].school > 0).map((id) => {
    const d = FORMATIONS[id];
    return step(d.icon, d.name, [d.info, h('div', { class: 'lib-l dim' }, ...rich(`${BUILDINGS.warschool.icon} Sotakoulu${d.school > 1 ? ' ⬆️2' : ''} · ${d.groups.map((g) => GROUPS[g].icon).join(' ')} · nopeus ×${d.speed}`))], { cls: d.school > 1 ? 'up' : '', art: FORMATION_ICON[id] });
  });
  const R = RULES.relay;
  return [
    section('📯 Käskyjen kulku', h('div', { class: 'lib-grid' },
      step('👑', 'Komentajan ääni', [`Joukot ${R.voice[0]}–${R.voice[R.voice.length - 1]} metrin sisällä kuulevat käskyn heti. Matka kasvaa käskyn kantaman mukana.`]),
      step('🐎', 'Viestinviejä', ['Kaukaisille joukoille lähtee ratsastaja. Ne jatkavat vanhaa käskyä, kunnes hän on perillä. Vihollinen voi kaapata hänet, myös komentaja kävelemällä kohdalle.']),
      step('🔥', 'Merkkitulet', [`Linna, pääkaupunki ja vartiotornit välittävät käskyn toisilleen ${R.link} metriin asti, kun komentaja on jonkin niistä lähellä. Tulen ympärillä käsky kuuluu ${R.post} metriin.`]))),
    section(`${BUILDINGS.smithy.icon} Paja`, h('div', { class: 'lib-grid' }, ...UPGRADE_IDS.map((id) => {
      const u = UPGRADES[id];
      return step(u.icon, u.name, [cost(u.cost), u.info, ...(f?.upgrades[id] ? [badge('✅', 'ok')] : [])], { art: UPGRADE_ICON[id] });
    }))),
    section(`${BUILDINGS.warschool.icon} Sotakoulun muodostelmat`, path(h('div', { class: 'lib-col' }, ...forms.slice(0, 2)), h('div', { class: 'lib-col' }, ...forms.slice(2)))),
  ];
}
