// Paneelit kartan alareunassa: rakennusvalikko, joukot, taiat, valtakunta, rakennuksen paneeli,
// pelin asetukset (yksinpeli ja bottiottelu) sekä loppuruutu. Kaikki napit ovat kuvakkeita;
// suomenkielinen nimi ja selitys tulevat vihjeenä pitkällä painalluksella.
import { h } from '../ui/dom';
import { iconEl, rich, setText } from '../ui/icons';
import { BUILDING_ICON, FORMATION_ICON, GROUP_ICON, makesOf, SPELL_ICON, unitIcon, UPGRADE_ICON } from './art';
import type { AreaShape } from '../core/gameArea';
import { BOT_STYLE_IDS, BOT_STYLES, type BotStyle } from './ai';
import {
  BUILD_MENU, BUILDINGS, CASTLE_LEVELS, FORMATION_IDS, FORMATIONS, GROUP_IDS, GROUPS, HORSE_MODES, HORSES, RACE_IDS, RACES, RULES, SPELL_IDS, SPELLS,
  UNITS, UPGRADE_IDS, UPGRADES, castleUnits, maxLevel, unitLevel, unlocks,
  type BotStartMode, type Building, type BuildingType, type Game, type Group, type Order, type RaceId, type Resource, type SpellId, type UnitType, type HorseMode,
} from './rules';
import { waiting } from './relay';
import { held, PLACES, waitFor, type Place } from './places';
import { SCENARIOS, SITES, type ScenarioId, type Site } from './scenario';
import { GOAL_IDS, GOALS, goalShare, goalText, LENGTH_IDS, LENGTHS, obeliskSleep, type GoalId, type GoalLength } from './victory';
import { goalCount } from './viewGoal';
import type { FormationId } from './visualTypes';
import type { Vec2 } from '../core/geo';
import { loadRecord, saveRecord, waveResult } from './viewWaves';
import { clock, Live, meter, row, tile, type TileOpts, type Tips } from './viewKit';

export type StylePick = BotStyle | 'random';
export interface Rival { race: RaceId; style: StylePick }
/** Oma linnan paikka: tähän missä seisot, kartalta tai arvottu (arvonta vain tietokonetilassa). */
export type OwnStart = 'here' | 'map' | 'random';
/** Voittotapa ja sen pituus. */
export interface GoalSetup { goal: GoalId; length: GoalLength }
/** Pelimuoto: valtakunnat vastakkain tai yksin loputtomia hirviöaaltoja vastaan. */
export type PlayMode = 'war' | 'waves';
export interface SoloSetup extends GoalSetup { play: PlayMode; scenario: ScenarioId; race: RaceId; rivals: Rival[]; own: OwnStart; bots: BotStartMode; fog: boolean; relay: boolean; horse: HorseMode }
export interface BotSetup extends GoalSetup { scenario: ScenarioId; bots: Rival[] }
export type Pick =
  | { kind: 'build'; type: BuildingType }
  | { kind: 'spell'; id: SpellId }
  | { kind: 'move'; group: Group | 'all' }
  | { kind: 'castle'; cfg: SoloSetup }
  | { kind: 'botspot'; cfg: SoloSetup; own: Vec2; spots: Vec2[] };

export const SCENARIO_ICONS: Record<ScenarioId, string> = { mixed: '🗺️', goldrush: '💰', manawell: '🔮', treasure: '💎' };
const SCENARIO_IDS = Object.keys(SCENARIOS) as ScenarioId[];

const MEDALS = ['', '🥇', '🥈', '🥉', '4️⃣', '5️⃣'];
const ORDER_INFO: Record<'guard' | 'home' | 'attack' | 'move', [string, string]> = {
  guard: ['🚩', 'Seuratkaa minua: joukot suojaavat komentajaa'],
  home: ['🏰', 'Puolustakaa linnaa'],
  attack: ['⚔️', 'Hyökätkää lähimmän vihollisen rakennuksiin'],
  move: ['📍', 'Pitäkää paikka: napauta karttaa'],
};

/** Mitä paneelit tarvitsevat näkymältä. */
export interface Host {
  readonly game: Game | null;
  readonly fid: number;
  readonly tips: Tips;
  /** Tietokonetila: aloituspaikan valinta kartalta. */
  readonly desktop: { chooseStart(): void } | null;
  /** Tietokonetilassa komentaja kävelee paikkaan. GPS:llä pelaaja kävelee itse (null). */
  readonly walkTo: ((p: Vec2) => void) | null;
  selected: Group | 'all';
  toast(text: string, ms?: number): void;
  gpsProblem(): string | null;
  pick(p: Pick): void;
  placeHere(type: BuildingType): void;
  cast(id: SpellId): void;
  order(order: Order, who: Group | 'all'): void;
  found(cfg: SoloSetup, here: boolean, at?: Vec2): void;
  /** Aloitusasetuksissa kartalta valittu oma linnan paikka. */
  ownSpot(): Vec2 | null;
  /** 📖 Kirjasto. */
  library(): void;
  saveSetup(): void;
  startBots(cfg: BotSetup): void;
  botAgain(): void;
  restart(): void;
  /** Kaveripeli: isäntä vai kaveri (null = yksinpeli), kutsun jakaminen ja kaveripelin avaaminen. */
  readonly friend: 'host' | 'guest' | null;
  share(): void;
  playFriend(): void;
  /** Kaveripeliin ilman GPS:ää (null = ei tarpeen). */
  readonly goDesktop: (() => void) | null;
  retry(): void;
  playFlat(): void;
  peakVillages(fid: number): number;
  panelChanged(): void;
}

/** Uuden alueen valinnat. */
export interface AreaCfg { size: number; shape: AreaShape }
export const AREA_SIZES = [600, 1000, 1500, 2000];

export type PanelId = 'none' | 'msg' | 'area' | 'setup' | 'bots' | 'build' | 'army' | 'spells' | 'kingdom' | 'building' | 'info' | 'pick' | 'end';

export class Panels {
  readonly sheet = h('div', { class: 'cv-sheet hidden' });
  readonly live = new Live();
  id: PanelId = 'none';
  /** Avoimen rakennuspaneelin rakennus. */
  building: Building | null = null;

  constructor(private readonly host: Host, root: HTMLElement) {
    root.append(this.sheet);
    // Paneelin napautus ei saa valua kartalle.
    this.sheet.addEventListener('click', (e) => e.stopPropagation());
  }

  private get g(): Game { return this.host.game!; }
  private get fid(): number { return this.host.fid; }
  private have = (): Record<Resource, number> => this.g.f(this.fid);

  private tile(o: TileOpts): HTMLElement {
    return tile(o, this.host.tips, this.live, (t) => this.host.toast(t, 2200));
  }

  /** Jokainen paneeli alkaa tästä: edellisen paneelin päivitykset pois ennen uusien nappien luontia. */
  private start(): void {
    this.live.clear();
  }

  private open(id: PanelId, ...children: HTMLElement[]): void {
    // Sama paneeli uudelleen (esim. ryhmän vaihto): sivusuunnassa vieritetyt rivit pysyvät paikallaan.
    const scrolled = this.id === id ? [...this.sheet.querySelectorAll('.cv-tiles')].map((r) => r.scrollLeft) : [];
    this.id = id;
    this.building = null;
    this.sheet.className = `cv-sheet cv-${id}`;
    const x = h('button', { class: 'cv-x', title: 'Sulje', onclick: () => this.close() }, '✕');
    x.dataset.k = 'close';
    const closable = id !== 'setup' && id !== 'bots' && id !== 'msg' && id !== 'end';
    // ℹ️: info-tila näyttää nappien nimet ja napautus selityksen (ei tee toimintoa).
    const tips = this.host.tips;
    tips.info = false;
    const info = h('button', { class: 'cv-i', title: 'Mitä napit tarkoittavat?' }, 'ℹ️');
    info.dataset.k = 'info';
    info.addEventListener('click', (e) => {
      e.stopPropagation();
      tips.info = !tips.info;
      tips.hide();
      this.sheet.classList.toggle('cv-names', tips.info);
      info.classList.toggle('on', tips.info);
    });
    const hasTiles = id !== 'msg' && id !== 'end';
    // Sisältö vierii, alarivi (cv-foot) pysyy näkyvissä, ja ℹ️ ja ✕ ovat paneelin yläpuolella, etteivät ne vie rivejä.
    const foot = children.filter((c) => c.classList.contains('cv-foot')), body = children.filter((c) => !foot.includes(c));
    this.sheet.replaceChildren(
      h('div', { class: 'cv-tools' }, ...(hasTiles ? [info] : []), ...(closable ? [x] : [])),
      ...(body.length ? [h('div', { class: 'cv-body' }, ...body)] : []), ...foot);
    this.live.run();
    this.sheet.querySelectorAll('.cv-tiles').forEach((r, k) => {
      if (scrolled[k]) r.scrollLeft = scrolled[k];
      r.addEventListener('scroll', () => this.fade(r), { passive: true });
    });
    this.fades();
    this.host.panelChanged();
  }

  /** Rivin reuna häivytetään, kun sivulla on lisää nappeja. */
  private fade(r: Element): void {
    r.classList.toggle('more-r', r.scrollLeft + r.clientWidth < r.scrollWidth - 4);
    r.classList.toggle('more-l', r.scrollLeft > 4);
  }

  private fades(): void {
    this.sheet.querySelectorAll('.cv-tiles').forEach((r) => this.fade(r));
  }

  close(): void {
    if (this.id === 'none') return;
    this.host.tips.info = false;
    this.live.clear();
    this.id = 'none';
    this.building = null;
    this.sheet.className = 'cv-sheet hidden';
    this.sheet.replaceChildren();
    this.host.tips.hide();
    this.host.panelChanged();
  }

  refresh(): void {
    if (this.id === 'none') return;
    // Valtakuntapaneelin päivitettävien rakennusten lista muuttuu pelin aikana: piirretään uudelleen.
    if (this.id === 'kingdom' && this.kingdomKey() !== this.shownKingdom) { this.kingdom(); return; }
    this.live.run();
  }

  private shownKingdom = '';
  private kingdomKey(): string {
    return this.g.s.buildings.filter((b) => b.side === this.fid && b.lvl < maxLevel(b.type)).map((b) => `${b.id}:${b.lvl}`).join(',');
  }

  // ---------- Viestit ----------

  message(icon: string, ...buttons: HTMLElement[]): void {
    this.open('msg', h('div', { class: 'cv-msg' }, ...rich(icon)), ...(buttons.length ? [h('div', { class: 'cv-tiles wide' }, ...buttons)] : []));
  }

  loading(): void {
    this.start();
    this.message('⏳🗺️');
  }

  /** Odotusruutu ennen kaveripeliä. text päivittyy itsestään. */
  wait(icon: string, text: () => string, ...buttons: HTMLElement[]): void {
    this.start();
    const info = h('div', { class: 'cv-win-info cv-wait' });
    this.live.add(() => setText(info, text()));
    this.open('msg', h('div', { class: 'cv-msg' }, ...rich(icon)), info, ...(buttons.length ? [h('div', { class: 'cv-tiles wide' }, ...buttons)] : []));
  }

  /** Isännän linna on valmis: kutsu kaverille. */
  invite(text: () => string): void {
    const share = this.tile({ key: 'friend:share', icon: '🔗 Lähetä kutsu', cls: 'big txt', tip: () => 'Lähetä pelilinkki kaverille', on: () => this.host.share() });
    this.wait('🏰✅', () => `Linnasi on paikallaan. Lähetä kutsu: peli alkaa, kun kaveri on perustanut oman linnansa. ${text()}`, share);
  }

  terrainError(): void {
    this.start();
    const retry = this.tile({ key: 'retry', icon: '🔁', tip: () => 'Yritä hakea maasto uudelleen', on: () => this.host.retry() });
    const flat = this.tile({ key: 'flat', icon: '🌾▶️', tip: () => 'Pelaa ilman maastoa (tasainen kenttä)', on: () => this.host.playFlat() });
    this.message('📡❌🗺️', retry, flat);
  }

  /** Tietokonetila: sijainti ohjataan hiirellä (oikea painike kävelee) ja W/A/S/D-näppäimillä. */
  desktop(why: string, go: () => void, pick: () => void): void {
    this.start();
    const tip = '\nNapsauta karttaa: komentaja kävelee siihen\nShift: juokse · W A S D: liiku\nShift + oikea painike: siirry heti';
    const pc = this.tile({ key: 'desktop', icon: '🖥️▶️', tip: () => `Pelaa tietokoneella tästä${tip}`, on: go, cls: 'big' });
    const map = this.tile({ key: 'desktop:map', icon: '🖥️🗺️👆', tip: () => `Pelaa tietokoneella: valitse aloituspaikka kartalta${tip}`, on: pick, cls: 'big' });
    this.message(why, pc, map);
  }

  // ---------- Rakentaminen ----------

  /** Rakennusvalikon syy ilman paikkaa: lukko, enimmäismäärä tai hinta. */
  private menuWhy(type: BuildingType): string | null {
    const g = this.g, f = g.f(this.fid), d = BUILDINGS[type];
    if (g.over || !f.alive) return '🏁';
    if (f.commander.down) return '💀';
    if (!g.castleOf(this.fid)) return '🏰❓';
    if (d.castle && f.castleLevel < d.castle) return `🔒🏰${d.castle}`;
    if (d.max && this.count(type) >= d.max) return `${d.max}/${d.max}`;
    return g.missing(this.fid, d.cost);
  }

  private count(type: BuildingType): number {
    return this.g.s.buildings.reduce((n, b) => n + (b.side === this.fid && b.type === type ? 1 : 0), 0);
  }

  build(): void {
    this.start();
    const tiles = BUILD_MENU.map((type) => {
      const d = BUILDINGS[type];
      return this.tile({
        key: `b:${type}`, icon: d.icon, art: BUILDING_ICON[type], makes: makesOf(type, this.g.f(this.fid).race), cost: d.cost, have: this.have,
        tip: () => `${d.name}\n${d.info}${type === 'village' ? `\n🚶 ${RULES.villageAt} m` : ''}`,
        why: () => this.menuWhy(type),
        badge: () => { const n = this.count(type); return n ? String(n) : ''; },
        on: () => (type === 'village' ? this.host.placeHere('village') : this.host.pick({ kind: 'build', type })),
      });
    });
    const lib = this.tile({ key: 'lib', icon: '📖', tip: () => 'Kirjasto: rakennuspolut (taso 1 ➜ 2), yksiköt ja taiat', on: () => this.host.library() });
    this.open('build', h('div', { class: 'cv-tiles strip' }, ...tiles, lib));
  }

  pickBar(p: Pick): void {
    this.start();
    const icon = p.kind === 'build' ? BUILDINGS[p.type].icon : p.kind === 'spell' ? SPELLS[p.id].icon : p.kind === 'move' ? '📍'
      : p.kind === 'botspot' ? `🤖${p.spots.length + 1}/${p.cfg.rivals.length}` : '🏰';
    const art = p.kind === 'build' ? BUILDING_ICON[p.type] : p.kind === 'spell' ? SPELL_ICON[p.id] : null;
    const items: HTMLElement[] = [h('span', { class: 'cv-pick-ic' }, ...rich(icon, art)), h('span', { class: 'cv-pick-hint' }, ...rich('👆🗺️'))];
    if (p.kind === 'build') {
      items.push(this.tile({ key: 'here', icon: '🧍📍', tip: () => 'Rakenna tähän, missä seisot', why: () => this.host.gpsProblem(), on: () => this.host.placeHere(p.type) }));
    }
    this.open('pick', h('div', { class: 'cv-pick-row' }, ...items));
  }

  // ---------- Joukot ----------

  private groupCount(group: Group | 'all'): number {
    return this.g.army(this.fid, group === 'all' ? undefined : group).length;
  }

  /** Joukot, joille uusi käsky ei ole vielä perillä. */
  private late(group: Group | 'all'): number {
    return this.g.army(this.fid, group === 'all' ? undefined : group).filter((u) => waiting(this.g, u)).length;
  }

  /** Valitun ryhmän nykyinen käsky (kaikilla: yhteinen käsky, jos kaikilla joukoilla sama). */
  private currentOrder(): Order | null {
    const f = this.g.f(this.fid), sel = this.host.selected;
    if (sel !== 'all') return f.orders[sel];
    const used = GROUP_IDS.filter((g) => this.groupCount(g) > 0);
    if (!used.length) return f.orders.inf;
    const first = f.orders[used[0]];
    return used.every((g) => f.orders[g].type === first.type && (f.orders[g] as { fid?: number }).fid === (first as { fid?: number }).fid) ? first : null;
  }

  army(group?: Group | 'all'): void {
    this.start();
    if (group) this.host.selected = group;
    const g = this.g;
    // Vain ryhmät, joissa on joukkoja (ja valittu). Paneeli rakennetaan uudelleen, kun ryhmät muuttuvat.
    const present = () => GROUP_IDS.filter((x) => this.groupCount(x) > 0 || this.host.selected === x).join(',');
    const shown = present();
    const groups = (['all', ...GROUP_IDS.filter((x) => shown.split(',').includes(x))] as const).map((gid) => this.tile({
      key: `g:${gid}`, icon: gid === 'all' ? '👥' : GROUPS[gid].icon, art: gid === 'all' ? 'army' : GROUP_ICON[gid], cls: 'small',
      tip: () => `${gid === 'all' ? 'Kaikki joukot' : GROUPS[gid].name}: ${this.groupCount(gid)}${this.late(gid) ? `\n📯 ${this.late(gid)} ei ole vielä saanut uutta käskyä` : ''}`,
      badge: () => `${this.groupCount(gid)}${this.late(gid) ? ` 📯${this.late(gid)}` : ''}`,
      active: () => this.host.selected === gid,
      dim: () => this.groupCount(gid) === 0,
      on: () => this.army(gid),
    }));
    const none = () => (this.groupCount(this.host.selected) ? null : '⚔️0');
    const orders = (['guard', 'home', 'attack', 'move'] as const).map((type) => this.tile({
      key: `o:${type}`, icon: ORDER_INFO[type][0], tip: () => (type === 'attack' && g.s.waves ? 'Hyökätkää lähimmän hirviön kimppuun' : ORDER_INFO[type][1]), why: none, quiet: true,
      active: () => { const o = this.currentOrder(); return !!o && o.type === type && (o.type !== 'attack' || o.fid === undefined); },
      on: () => (type === 'move' ? this.host.pick({ kind: 'move', group: this.host.selected }) : this.host.order({ type } as Order, this.host.selected)),
    }));
    const enemies = g.s.factions.filter((f) => f.id !== this.fid);
    if (enemies.length > 1) {
      const targets = enemies.map((e) => this.tile({
        key: `t:${e.id}`, icon: e.icon, color: () => e.color, cls: 'small', quiet: true,
        tip: () => `Hyökkää: ${e.name} (${RACES[e.race].name})`,
        why: () => (!g.f(e.id).alive ? '💀' : none()),
        active: () => { const o = this.currentOrder(); return !!o && o.type === 'attack' && o.fid === e.id; },
        on: () => this.host.order({ type: 'attack', fid: e.id }, this.host.selected),
      }));
      orders.push(h('span', { class: 'cv-gap' }), ...targets);
    }
    const children: HTMLElement[] = [
      row('👥', 'Kenelle käsky annetaan', this.host.tips, ...groups),
      row('📯', 'Käsky valitulle ryhmälle; oikealla hyökkäyksen kohde', this.host.tips, ...orders),
    ];
    const sel = this.host.selected;
    const forms = FORMATION_IDS.filter((id) => sel === 'all' || FORMATIONS[id].groups.includes(sel)).map((id) => {
      const d = FORMATIONS[id];
      return this.tile({
        key: `f:${id}`, icon: d.icon, art: FORMATION_ICON[id],
        tip: () => `${d.name}\n${d.info}\n💨 ×${d.speed}`,
        why: () => this.formationWhy(id),
        active: () => this.formationActive(id),
        on: () => {
          const why = g.setFormation(this.fid, this.host.selected, id);
          this.host.toast(why ?? `${this.host.selected === 'all' ? '👥' : GROUPS[this.host.selected].icon} ${d.icon}`, 1800);
          this.live.run();
        },
      });
    });
    children.push(row(BUILDINGS.warschool.icon, 'Muodostelma (Sotakoulu)', this.host.tips, ...forms));
    this.open('army', ...children);
    this.live.add(() => { if (present() !== shown) this.army(); });
  }

  private formationWhy(id: FormationId): string | null {
    const sel = this.host.selected, d = FORMATIONS[id];
    const groups = sel === 'all' ? GROUP_IDS.filter((g) => d.groups.includes(g)) : [sel];
    for (const g of groups) { const why = this.g.whyNotFormation(this.fid, g, id); if (why) return why; }
    return null;
  }

  private formationActive(id: FormationId): boolean {
    const f = this.g.f(this.fid), sel = this.host.selected;
    if (sel !== 'all') return f.formation[sel] === id;
    const groups = GROUP_IDS.filter((g) => FORMATIONS[id].groups.includes(g) && this.groupCount(g) > 0);
    return groups.length > 0 && groups.every((g) => f.formation[g] === id);
  }

  // ---------- Taiat ----------

  spells(): void {
    this.start();
    const g = this.g;
    const tiles = SPELL_IDS.map((id) => {
      const d = SPELLS[id];
      const full = () => d.cooldown * (g.has(this.fid, 'circle') ? 0.75 : 1);
      return this.tile({
        key: `s:${id}`, icon: d.icon, art: SPELL_ICON[id], cost: { mana: d.mana }, have: this.have,
        tip: () => `${d.name} (${d.school})\n${d.info}\n⏳${d.cooldown} s${d.range ? ` · 📏${g.spellRange(this.fid, id)} m` : ''}${d.radius ? ` · ⭕${d.radius} m` : ''}`,
        why: () => g.whyNotCast(this.fid, id),
        ring: () => Math.min(1, (g.f(this.fid).spellCd[id] ?? 0) / full()),
        on: () => (d.range ? this.host.pick({ kind: 'spell', id }) : this.host.cast(id)),
      });
    });
    this.open('spells', h('div', { class: 'cv-tiles strip' }, ...tiles));
  }

  // ---------- Valtakunta ----------

  private castleTiles(): HTMLElement[] {
    const g = this.g, f = () => g.f(this.fid);
    return [
      this.tile({
        key: 'castleUp', icon: '🏰', have: this.have,
        cost: () => CASTLE_LEVELS[f().castleLevel]?.cost ?? null,
        badge: () => (CASTLE_LEVELS[f().castleLevel] ? `${f().castleLevel}→${f().castleLevel + 1}` : String(f().castleLevel)),
        tip: () => { const n = CASTLE_LEVELS[f().castleLevel]; return n ? `${n.name}\nKestävyys ×${n.hp}, tulo +${n.income}💰, keruu +${n.radius} m${castleUnits(f().castleLevel + 1).length ? `\nAvaa: ${castleUnits(f().castleLevel + 1).map((u) => g.look(u, this.fid).name).join(', ')}` : ''}` : CASTLE_LEVELS[f().castleLevel - 1].name; },
        why: () => g.whyNotCastleUp(this.fid),
        on: () => this.report(g.castleUp(this.fid)),
      }),
      this.tile({
        key: 'rangeUp', icon: '📯', have: this.have,
        cost: () => RULES.rangeCost[f().rangeLevel] ?? null,
        badge: () => `${g.buildRange(this.fid)}`,
        tip: () => { const next = RULES.buildRange[f().rangeLevel + 1]; return `Käskyn kantama ${g.buildRange(this.fid)} m${next ? ` → ${next} m` : ''}`; },
        why: () => g.whyNotUpgradeRange(this.fid),
        on: () => this.report(g.upgradeRange(this.fid)),
      }),
      // Ilman sumua kaikki näkyy jo, eikä tähystyksestä ole hyötyä.
      ...(g.s.fog ? [this.tile({
        key: 'scoutUp', icon: '👁️', have: this.have,
        cost: () => RULES.scoutCost[f().scoutLevel ?? 0] ?? null,
        badge: () => `${RULES.scout[f().scoutLevel ?? 0]}`,
        tip: () => {
          const lvl = f().scoutLevel ?? 0, next = RULES.scout[lvl + 1], [, hill, mountain] = RULES.vantage.vision;
          return `Tähystys: komentaja näkee sumussa ${RULES.scout[lvl]} m${next ? ` → ${next} m` : ''}\nKukkulalta ⛰️ ${Math.round((next ?? RULES.scout[lvl]) * hill)} m, vuorelta 🏔️ ${Math.round((next ?? RULES.scout[lvl]) * mountain)} m`;
        },
        why: () => g.whyNotUpgradeScout(this.fid),
        on: () => this.report(g.upgradeScout(this.fid)),
      })] : []),
      this.tile({
        key: 'trade', icon: '🏪', have: this.have,
        cost: () => ({ gold: RULES.trade.gold }),
        badge: () => `+${RULES.trade.hammers}🔨`,
        tip: () => `Kauppa\n${RULES.trade.gold}💰 → ${RULES.trade.hammers}🔨`,
        why: () => g.whyNotTrade(this.fid),
        on: () => this.report(g.trade(this.fid)),
      }),
    ];
  }

  kingdom(): void {
    this.start();
    const g = this.g;
    const ups = UPGRADE_IDS.map((id) => {
      const d = UPGRADES[id];
      return this.tile({
        key: `u:${id}`, icon: d.icon, art: UPGRADE_ICON[id], cost: d.cost, have: this.have, tip: () => `${d.name}\n${d.info}`,
        why: () => g.whyNotUpgradeTroops(this.fid, id), on: () => this.report(g.upgradeTroops(this.fid, id)),
      });
    });
    const children = [row('🏰', g.s.fog ? 'Linna, käskyn kantama ja tähystys' : 'Linna ja käskyn kantama', this.host.tips, ...this.castleTiles()), row('⚒️', 'Pajan päivitykset joukoille', this.host.tips, ...ups)];
    const upgradable = g.s.buildings.filter((b) => b.side === this.fid && b.lvl < maxLevel(b.type));
    if (upgradable.length) children.push(row('⬆️', 'Rakennusten seuraava taso', this.host.tips, ...upgradable.map((b) => this.upgradeTile(b))));
    this.shownKingdom = this.kingdomKey();
    this.open('kingdom', ...children);
  }

  private upgradeTile(b: Building): HTMLElement {
    const d = BUILDINGS[b.type];
    return this.tile({
      key: `up:${b.id}`, icon: d.icon, art: BUILDING_ICON[b.type], cost: () => d.ups?.[b.lvl - 1]?.cost ?? null, have: this.have, badge: () => (b.lvl < maxLevel(b.type) ? `${b.lvl}→${b.lvl + 1}` : String(b.lvl)),
      tip: () => `${d.name}: taso ${Math.min(maxLevel(b.type), b.lvl + 1)}\n${unlocks(b.type, b.lvl + 1, (u) => this.g.look(u, this.fid).name) || d.info}`,
      why: () => this.g.whyNotUpgradeBuilding(this.fid, b),
      on: () => this.report(this.g.upgradeBuilding(this.fid, b)),
    });
  }

  private report(why: string | null): void {
    if (why) this.host.toast(why, 2200);
    this.live.run();
  }

  // ---------- Rakennus ----------

  /** Oman rakennuksen paneeli: kunto, tuotanto, taso. */
  ownBuilding(b: Building): void {
    this.start();
    const g = this.g, d = BUILDINGS[b.type];
    const hp = meter('hp'), info = h('span', { class: 'cv-head-info' });
    const head = h('div', { class: 'cv-head' }, h('span', { class: 'cv-head-ic' }, iconEl(BUILDING_ICON[b.type], d.icon)), h('div', { class: 'cv-head-mid' }, hp.el, info));
    this.host.tips.attach(head, () => `${d.name}\n${d.info}`);
    const children: HTMLElement[] = [head];
    const all = (d.units ?? []).flat();
    if (all.length) {
      const race = RACES[g.f(this.fid).race];
      const units = all.map((type: UnitType) => {
        const u = UNITS[type], look = g.look(type, this.fid);
        return this.tile({
          key: `m:${type}`, icon: look.icon, art: unitIcon(type, g.f(this.fid).race), cost: u.cost, have: this.have,
          tip: () => `${look.name}\n⚔️${u.stats.atk}${u.stats.ranged ? ` 🏹${u.stats.ranged}` : ''}${u.stats.sp ? ` ✨${u.stats.sp}` : ''} 🛡️${u.stats.def}${u.stats.armor ? ` 🦺${u.stats.armor}` : ''} ❤️${(u.stats.hp ?? 1) * u.figs} 👥${u.figs}\n📏${u.range} m 💨${u.speed} m/s ⏳${Math.round(u.every * race.train)} s · enintään ${u.cap}`,
          why: () => (g.makes(b).includes(type) ? null : `🔒⬆️${unitLevel(b.type, type)}`),
          active: () => b.make === type,
          badge: () => (b.make === type ? `${g.producedBy(b)}/${u.cap}` : ''),
          bar: () => (b.make === type && b.left <= 0 ? b.train / (u.every * race.train) : null),
          on: () => { const why = g.setMake(this.fid, b, type); if (why) this.host.toast(why); this.live.run(); },
        });
      });
      children.push(row('🎖️', 'Mitä rakennus kouluttaa', this.host.tips, ...units));
    }
    if (b.type === 'castle') children.push(row('⬆️', 'Linnan taso ja käskyn kantama', this.host.tips, ...this.castleTiles()));
    else if (d.ups) children.push(row('⬆️', 'Rakennuksen seuraava taso', this.host.tips, this.upgradeTile(b)));
    this.open('building', ...children);
    this.building = b;
    this.live.add(() => {
      if (!g.s.buildings.includes(b)) { this.close(); return; }
      const max = g.maxHpOf(b), lvl = b.type === 'castle' ? g.f(b.side).castleLevel : b.lvl;
      hp.set(b.hp / max, b.left > 0 ? '#ffd166' : undefined);
      setText(info, `${b.left > 0 ? `🚧 ${clock(b.left)} · ` : ''}❤️ ${Math.ceil(b.hp)}/${max}${lvl > 1 ? ` · ⭐${lvl}` : ''}`);
    });
  }

  /** Vieraan rakennuksen tai kohteen tiedot ja käsky joukoille sinne. */
  foreign(b: Building | null, site: Site | null): void {
    this.start();
    const g = this.g, p = (b ?? site)!;
    const icon = b ? BUILDINGS[b.type].icon : SITES[site!.kind].icon;
    const owner = () => { const s = b ? b.side : site!.owner; return s >= 0 ? g.f(s) : null; };
    const hp = meter('hp'), info = h('span', { class: 'cv-head-info' }), who = h('span', { class: 'cv-head-who' });
    const head = h('div', { class: 'cv-head' }, h('span', { class: 'cv-head-ic' }, ...rich(icon, b && BUILDING_ICON[b.type])), who, h('div', { class: 'cv-head-mid' }, hp.el, info));
    this.host.tips.attach(head, () => (b ? `${BUILDINGS[b.type].name}${owner() ? ` · ${owner()!.name}` : ''}` : `${SITES[site!.kind].name}\n${SITES[site!.kind].info}`));
    const go = this.tile({
      key: 'goThere', icon: owner() && owner()!.id !== this.fid ? '⚔️📍' : '📍',
      tip: () => 'Kaikki joukot tänne', why: () => (this.groupCount('all') ? null : '⚔️0'),
      on: () => this.host.order({ type: 'move', x: p.x, y: p.y }, 'all'),
    });
    head.append(go);
    this.open('info', head);
    this.live.add(() => {
      const o = owner();
      setText(who, o ? o.icon : '⚪');
      who.style.setProperty('--c', o?.color ?? '#999');
      if (b) {
        if (!g.s.buildings.includes(b)) { this.close(); return; }
        hp.set(b.hp / g.maxHpOf(b));
        setText(info, `${b.left > 0 ? '🚧 ' : ''}❤️ ${Math.ceil(b.hp)}/${g.maxHpOf(b)}`);
      } else {
        if (site!.kind === 'obelisk') {
          const own = site!.owner >= 0 ? site!.owner : this.fid, sleep = obeliskSleep(g);
          hp.set(goalShare(g, own));
          setText(info, sleep ? `💤 ${clock(sleep)}` : site!.contested ? '⚔️' : `⏱ ${goalCount(g, own)}`);
          return;
        }
        const guards = g.s.units.filter((u) => u.guard === site!.id).length;
        hp.set(site!.kind === 'treasure' || site!.kind === 'horse' ? (site!.taken ? 0 : 1) : site!.hold / RULES.captureTime);
        setText(info, site!.taken ? '✅' : guards ? `⚔️ ${guards}` : site!.kind === 'treasure' || site!.kind === 'horse' ? `🚶 ${RULES.treasureRange} m` : `🚩 ${RULES.captureTime} s`);
      }
    });
  }

  /** Fantasiarakennus: mitä se antaa, tauko tai omistaja, ja kävely sinne (tietokoneella). */
  place(p: Place): void {
    this.start();
    const g = this.g, d = PLACES[p.kind], R = RULES.places;
    const bar = meter('hp'), info = h('span', { class: 'cv-head-info' }), who = h('span', { class: 'cv-head-who' });
    const head = h('div', { class: 'cv-head' }, h('span', { class: 'cv-head-ic' }, ...rich(d.icon, p.kind === 'tower' ? 'witch' : null)), who, h('div', { class: 'cv-head-mid' }, h('b', {}, d.name), bar.el, info));
    this.host.tips.attach(head, () => `${d.name}\n${d.info}`);
    if (this.host.walkTo) head.append(this.tile({ key: 'walkThere', icon: '👑🚶', tip: () => 'Komentaja tänne', on: () => { this.host.walkTo!(p.door); this.close(); } }));
    this.open('info', head, h('div', { class: 'cv-place-info' }, ...rich(d.info)));
    this.live.add(() => {
      const o = p.owner >= 0 ? g.f(p.owner) : null, v = g.f(this.fid)?.visit, wait = waitFor(g, this.fid, p);
      setText(who, o ? o.icon : d.take ? '⚪' : '');
      who.style.setProperty('--c', o?.color ?? '#999');
      bar.set(v?.id === p.id ? v.t / R.time : 0);
      setText(info, (d.take ? `🚩 ${held(g, this.fid, p.kind)}/${R.max} · ` : '')
        + (p.owner === this.fid ? '✅' : wait === null ? '🈵' : wait > 0 ? `⏳ ${clock(wait)}` : `🚶 ${R.reach} m · ${R.time} s`));
    });
  }

  // ---------- Asetukset ----------

  private raceTile(get: () => RaceId, set: (r: RaceId) => void, key: string): HTMLElement {
    return this.tile({
      key, icon: () => RACES[get()].leaderIcon, color: () => RACES[get()].color,
      tip: () => { const r = RACES[get()]; return `${r.name} · ${r.leader}\n${r.info}`; },
      on: () => { set(RACE_IDS[(RACE_IDS.indexOf(get()) + 1) % RACE_IDS.length]); this.host.saveSetup(); this.live.run(); },
    });
  }

  private styleTile(get: () => StylePick, set: (s: StylePick) => void, key: string): HTMLElement {
    const all: StylePick[] = [...BOT_STYLE_IDS, 'random'];
    return this.tile({
      key, icon: () => (get() === 'random' ? '🎲' : BOT_STYLES[get() as BotStyle].icon),
      tip: () => { const s = get(); return s === 'random' ? 'Satunnainen tyyli' : `${BOT_STYLES[s].name}\n${BOT_STYLES[s].info}`; },
      on: () => { set(all[(all.indexOf(get()) + 1) % all.length]); this.host.saveSetup(); this.live.run(); },
    });
  }

  private scenarioRow(cfg: { scenario: ScenarioId }): HTMLElement {
    const tiles = SCENARIO_IDS.map((id) => this.tile({
      key: `sc:${id}`, icon: SCENARIO_ICONS[id], cls: 'small', tip: () => `${SCENARIOS[id].name}\n${SCENARIOS[id].info}`,
      active: () => cfg.scenario === id, on: () => { cfg.scenario = id; this.host.saveSetup(); this.live.run(); },
    }));
    return row('🗺️', 'Skenaario: kohteet, joista kilpaillaan', this.host.tips, ...tiles);
  }

  /** Voittotapa ja, kun sillä on pituus, kuinka kauan tai kuinka monta pistettä. */
  private goalPage(cfg: GoalSetup): { id: string; icon: () => string; tip: string; rows: HTMLElement[] } {
    const goals = GOAL_IDS.map((id) => this.tile({
      key: `goal:${id}`, icon: GOALS[id].icon, cls: 'small', tip: () => `${GOALS[id].name}\n${GOALS[id].info}`,
      active: () => cfg.goal === id, on: () => { cfg.goal = id; this.host.saveSetup(); this.live.run(); this.fades(); },
    }));
    const lengths = LENGTH_IDS.map((len) => this.tile({
      key: `len:${len}`, icon: () => goalText(cfg.goal, len), cls: 'small txt', tip: () => `${LENGTHS[len]}: ${goalText(cfg.goal, len)}`,
      active: () => cfg.length === len, on: () => { cfg.length = len; this.host.saveSetup(); this.live.run(); },
    }));
    const long = h('span', { class: 'cv-win-len' }, h('span', { class: 'cv-gap' }), ...lengths), info = h('div', { class: 'cv-win-info' });
    this.live.add(() => {
      long.classList.toggle('hidden', cfg.goal === 'conquest');
      info.replaceChildren(h('b', {}, GOALS[cfg.goal].name), `: ${GOALS[cfg.goal].info}${cfg.goal === 'conquest' ? '' : '. Myös muiden kaataminen voittaa'}. Komentajan tai linnan menetys on häviö.`);
    });
    return { id: 'goal', icon: () => (cfg.goal === 'conquest' ? '🏆' : GOALS[cfg.goal].icon), tip: 'Voittotapa: miten peli voitetaan', rows: [row('🏆', 'Voittotapa', this.host.tips, ...goals, long), info] };
  }

  private countTiles(n: number, min: number, max: number, set: (n: number) => void): HTMLElement[] {
    const tiles: HTMLElement[] = [];
    for (let k = min; k <= max; k++) {
      tiles.push(this.tile({ key: `n:${k}`, icon: String(k), cls: 'small num', tip: () => `${k} ${k === 1 ? 'vastustaja' : 'valtakuntaa'}`, active: () => n === k, on: () => set(k) }));
    }
    return tiles;
  }

  /** Vastustajat samalla rivillä: valtakunta ja tyyli pareittain. */
  private rivalRow(list: Rival[]): HTMLElement {
    return row('🤖', 'Vastustajat: valtakunta ja pelityyli (napauta vaihtaaksesi)', this.host.tips, ...list.map((r, i) => h('span', { class: 'cv-pair' },
      this.raceTile(() => r.race, (x) => { r.race = x; }, `rr:${i}`),
      this.styleTile(() => r.style, (x) => { r.style = x; }, `rs:${i}`))));
  }

  /** Aloitusasetusten avoin välilehti (null = vain välilehdet näkyvissä, kartta vapaana). */
  private tab: string | null = 'who';

  /** Välilehdet alarivinä: valinta avaa sivun, avoimen napautus piilottaa sen. go = aloitusnapit oikealla. */
  private tabs(pages: { id: string; icon: () => string; tip: string; rows: HTMLElement[] }[], ...go: HTMLElement[]): HTMLElement[] {
    const show = () => {
      for (const p of pages) for (const r of p.rows) r.classList.toggle('hidden', this.tab !== p.id);
      this.sheet.classList.toggle('cv-folded', !pages.some((p) => p.id === this.tab));
    };
    const tiles = pages.map((p) => this.tile({
      key: `tab:${p.id}`, icon: p.icon, cls: 'small', tip: () => p.tip, active: () => this.tab === p.id,
      on: () => { this.tab = this.tab === p.id ? null : p.id; this.live.run(); this.fades(); },
    }));
    this.live.add(show);
    return [...pages.flatMap((p) => p.rows), h('div', { class: 'cv-foot' }, h('div', { class: 'cv-tiles' }, ...tiles), ...go)];
  }

  /** Yksinpelin asetukset ennen linnan perustamista. */
  setup(cfg: SoloSetup): void {
    this.start();
    const setCount = (n: number) => {
      while (cfg.rivals.length < n) cfg.rivals.push({ race: RACE_IDS[(cfg.rivals.length + 1) % RACE_IDS.length], style: 'random' });
      cfg.rivals.length = n;
      this.host.saveSetup();
      this.setup(cfg);
    };
    const desk = !!this.host.desktop, waves = cfg.play === 'waves', friend = this.host.friend, guest = friend === 'guest';
    if (friend && cfg.bots === 'manual') cfg.bots = 'far';
    const set = (f: () => void) => () => { f(); this.host.saveSetup(); this.setup(cfg); };
    const own = (v: OwnStart, icon: string, tip: string, why?: () => string | null) =>
      this.tile({ key: `own:${v}`, icon, tip: () => tip, cls: 'small', active: () => cfg.own === v, why, on: set(() => { cfg.own = v; if (v === 'map') this.host.toast('👆🗺️ 🏰', 2500); }) });
    const bot = (v: BotStartMode, icon: string, tip: string) =>
      this.tile({ key: `botstart:${v}`, icon, cls: 'small', tip: () => tip, active: () => cfg.bots === v, on: set(() => { cfg.bots = v; }) });
    if (!desk && cfg.own === 'random') cfg.own = 'here';
    const goIcon = { here: '🏰📍', map: '🏰👆', random: '🏰🎲' }[cfg.own] + (cfg.bots === 'manual' && !waves ? '🤖👆' : '');
    const found = this.tile({
      key: 'found:here', icon: goIcon, cls: 'go', tip: () => (friend ? 'Perusta linnasi valittuun paikkaan' : 'Aloita: perusta linnat valituilla paikoilla'), why: () => this.host.gpsProblem(),
      on: () => {
        if (cfg.own !== 'map') return this.host.found(cfg, cfg.own === 'here');
        const at = this.host.ownSpot();
        return at ? this.host.found(cfg, false, at) : this.host.pick({ kind: 'castle', cfg });
      },
    });
    const tips = this.host.tips;
    const pc = this.host.goDesktop;
    const maps = pc ? [this.tile({ key: 'friend:desktop', icon: '🖥️', cls: 'small', tip: () => 'Pelaa ilman GPS:ää: komentaja kävelee karttaa napauttamalla', on: pc })] : desk && !friend ? [this.tile({ key: 'start:map', icon: '🗺️👆', cls: 'small', tip: () => 'Uusi peli uudella alueella', on: () => this.host.desktop!.chooseStart() })] : [];
    const play = (v: PlayMode, icon: string, tip: string) => this.tile({ key: `play:${v}`, icon, cls: 'small', tip: () => tip, active: () => cfg.play === v, on: set(() => { cfg.play = v; }) });
    const best = loadRecord();
    const place = [
      row('🧍', 'Sinun linnasi paikka', tips,
        own('here', '📍', 'Tähän, missä komentaja seisoo'),
        own('map', '👆', desk ? 'Napauta karttaa: linnan paikka mistä tahansa alueelta' : 'Napauta karttaa: linnan paikka käskyn kantaman sisältä'),
        own('random', '🎲', 'Arvottu paikka alueelta (tietokonetila)', () => (desk ? null : '🖥️'))),
    ];
    const me = this.raceTile(() => cfg.race, (x) => { cfg.race = x; }, 'me');
    if (guest) {
      const s = this.g.s, bots = s.factions.filter((f) => f.bot).length, goal = GOALS[s.goal ?? 'conquest'];
      return this.open('setup', ...this.tabs([
        {
          id: 'who', icon: () => '👥', tip: 'Valtakuntasi', rows: [
            row('👑', 'Sinun valtakuntasi (napauta vaihtaaksesi)', tips, me),
            h('div', { class: 'cv-win-info' }, h('b', {}, 'Kaveripeli'), `: ${goal.name}${bots ? `, mukana ${bots} ${bots === 1 ? 'botti' : 'bottia'}` : ''}. Valitse valtakunta ja linnan paikka, vähintään ${RULES.castleGap} m kaverin linnasta. Peli alkaa heti, kun linnasi on perustettu.`),
          ],
        },
        { id: 'spots', icon: () => '📍', tip: 'Linnan paikka', rows: place },
      ], ...maps, found));
    }
    this.open('setup', ...this.tabs([
      {
        id: 'who', icon: () => (friend ? '👥' : waves ? '🐉' : '⚔️'), tip: 'Pelimuoto ja valtakunnat', rows: [
          ...(friend ? [
            row('👑', 'Sinun valtakuntasi ja bottien määrä', tips, me, h('span', { class: 'cv-gap' }), ...this.countTiles(cfg.rivals.length, 0, 2, setCount), h('span', { class: 'cv-gap' }),
              this.tile({ key: 'friend:share', icon: '🔗', cls: 'small', tip: () => 'Lähetä pelilinkki kaverille', on: () => this.host.share() })),
            h('div', { class: 'cv-win-info' }, h('b', {}, 'Kaveripeli'), ': valitse asetukset ja perusta linnasi. Kaveri liittyy linkillä ja valitsee oman valtakuntansa. Halutessasi mukaan tulee botteja.'),
            ...(cfg.rivals.length ? [this.rivalRow(cfg.rivals)] : []),
          ] : [
          row('👑', 'Sinun valtakuntasi, pelimuoto ja vastustajien määrä', tips, me,
            h('span', { class: 'cv-gap' }),
            play('war', '⚔️', 'Valtakuntien sota: voita vastustajat'),
            play('waves', '🐉', 'Loputtomat aallot: yksin yhä pahempia hirviöitä vastaan. Kuinka pitkälle pääset?'),
            this.tile({ key: 'play:friend', icon: '👥', cls: 'small', tip: () => 'Kaverin kanssa: toinen ihminen omalla puhelimellaan samalla alueella', on: () => this.host.playFriend() }),
            ...(waves ? [] : [h('span', { class: 'cv-gap' }), ...this.countTiles(cfg.rivals.length, 1, 3, setCount)])),
          waves ? h('div', { class: 'cv-win-info' }, h('b', {}, 'Loputtomat aallot'), `: hirviöitä tulee portaaleista yhä enemmän, ja mukana on lohikäärmeitä. Peli päättyy, kun linna tai komentaja kaatuu.${best ? ` Ennätys: aalto ${best.wave}.` : ''}`)
            : this.rivalRow(cfg.rivals),
          ]),
        ],
      },
      { id: 'scenario', icon: () => SCENARIO_ICONS[cfg.scenario], tip: 'Skenaario: kohteet, joista kilpaillaan', rows: [this.scenarioRow(cfg)] },
      ...(waves ? [] : [this.goalPage(cfg)]),
      {
        id: 'rules', icon: () => '⚙️', tip: 'Säännöt: näkyvyys, käskyt ja hevonen', rows: [
          row('🌫️', 'Näkyvyys: viholliset näkyvät vain omien joukkojen, rakennusten ja komentajan lähellä', tips,
            this.tile({ key: 'fog:on', icon: '🌫️', cls: 'small', tip: () => 'Sumu päällä: et näe vihollisia kaukana', active: () => cfg.fog, on: set(() => { cfg.fog = true; }) }),
            this.tile({ key: 'fog:off', icon: '👁️', cls: 'small', tip: () => 'Kaikki näkyy', active: () => !cfg.fog, on: set(() => { cfg.fog = false; }) })),
          row('📯', 'Käskyt: kulkevatko ne komentajalta vai kuuluvatko heti kaikkialle', tips,
            this.tile({ key: 'relay:on', icon: '🐎', cls: 'small', tip: () => 'Lähellä olevat joukot kuulevat käskyn heti, kaukaisille lähtee viestinviejä. Linna ja vartiotornit välittävät käskyjä, kun olet niiden lähellä', active: () => cfg.relay, on: set(() => { cfg.relay = true; }) }),
            this.tile({ key: 'relay:off', icon: '⚡', cls: 'small', tip: () => 'Kaikki joukot kuulevat käskyn heti', active: () => !cfg.relay, on: set(() => { cfg.relay = false; }) })),
          row('🐎', 'Komentajan hevonen: sillä pyöräilijä pysyy pelissä mukana', tips,
            ...HORSE_MODES.map((m) => this.tile({ key: `horse:${m}`, icon: HORSES[m].icon, cls: 'small', tip: () => HORSES[m].info, active: () => cfg.horse === m, on: set(() => { cfg.horse = m; }) }))),
        ],
      },
      {
        id: 'spots', icon: () => '📍', tip: 'Linnojen paikat', rows: [
          ...place,
          ...(waves || friend && !cfg.rivals.length ? [] : [row('🤖', 'Bottien linnat', tips,
            bot('far', '⚖️', 'Kauas, tasaisesti alueen reunoille'),
            bot('random', '🎲', 'Arvotut paikat'),
            bot('together', '🤝', 'Samasta paikasta: lähelle sinun linnaasi'),
            ...(friend ? [] : [bot('manual', '👆', 'Valitse itse kartalta jokaiselle botille')]))]),
        ],
      },
    ], ...maps, found));
  }

  /** Paikkahaun kenttä auki alueen valinnassa. */
  private searching = false;

  /** Uuden alueen asetukset kahdella rivillä: napautus kartalle asettaa alueen, koko ja muoto täältä, ✏️ = oma muoto kulmista. */
  area(search: HTMLElement, cfg: AreaCfg, placed: number, change: () => void, undo: () => void, go: () => void, here?: () => void): void {
    if (this.id !== 'area') this.searching = false;
    this.start();
    const custom = cfg.shape === 'custom';
    const pick = <T>(key: string, icon: string, tip: string, cls: string, get: () => T, val: T, set: (v: T) => void) =>
      this.tile({ key, icon, cls, tip: () => tip, active: () => get() === val, on: () => { set(val); change(); } });
    const sizes = AREA_SIZES.map((s) => pick(`area:size:${s}`, `${String(s / 1000).replace('.', ',')} km`, `Alue ${s} m × ${s} m (isompi = enemmän kävelyä, raskaampi puhelimelle)`, 'small txt', () => cfg.size, s, (v) => { cfg.size = v; }));
    const shapes = ([['square', '■', 'Neliö'], ['wide', '▬', 'Leveä (2:1)'], ['tall', '▮', 'Korkea (1:2)'], ['round', '●', 'Pyöreä'], ['custom', '✏️', 'Oma muoto: napauta kulmat kartalle, raahaa kulmia (enintään 2 km)']] as [AreaShape, string, string][])
      .map(([s, icon, tip]) => pick(`area:shape:${s}`, icon, tip, 'small', () => cfg.shape, s, (v) => { cfg.shape = v; }));
    const find = this.tile({
      key: 'area:search', icon: '🔍', cls: 'small', tip: () => 'Hae paikka nimellä', active: () => this.searching,
      on: () => {
        this.searching = !this.searching;
        this.area(search, cfg, placed, change, undo, go, here);
        if (this.searching) search.querySelector('input')?.focus();
      },
    });
    const me = here ? [this.tile({ key: 'area:here', icon: '📍 Minä', cls: 'small txt', tip: () => 'Alue siihen, missä olet nyt (GPS)', on: here })] : [];
    const undoTile = this.tile({ key: 'area:undo', icon: '↩️', cls: 'small', tip: () => 'Poista viimeisin kulma', badge: () => `📍${placed}`, why: () => (placed ? null : '📍0'), quiet: true, on: undo });
    const goTile = this.tile({ key: 'area:go', icon: '▶\uFE0E', cls: 'go', tip: () => 'Alue valmis: seuraavaksi aloituspaikat', why: () => (custom ? (placed >= 3 ? null : `📍${placed}/3`) : placed ? null : '👆🗺️'), on: go });
    this.open('area',
      h('div', { class: 'cv-row' }, find, ...(this.searching ? [] : me), this.searching ? search : h('div', { class: 'cv-tiles' }, ...(custom ? [undoTile] : sizes))),
      h('div', { class: 'cv-row cv-foot' }, h('div', { class: 'cv-tiles' }, ...shapes), goTile),
    );
  }

  /** Paikka löytyi: hakukenttä pois, koot takaisin. */
  searchDone(): void {
    this.searching = false;
  }

  /** Bottiottelun asetukset. */
  botSetup(cfg: BotSetup): void {
    this.start();
    const setCount = (n: number) => {
      while (cfg.bots.length < n) cfg.bots.push({ race: RACE_IDS[cfg.bots.length % RACE_IDS.length], style: 'random' });
      cfg.bots.length = n;
      this.host.saveSetup();
      this.botSetup(cfg);
    };
    const start = this.tile({ key: 'bots:start', icon: '▶\uFE0E', cls: 'go', tip: () => 'Aloita bottiottelu', on: () => this.host.startBots(cfg) });
    const reroll = this.tile({
      key: 'bots:dice', icon: '🎲', cls: 'small', tip: () => 'Satunnaiset tyylit',
      on: () => { for (const b of cfg.bots) b.style = 'random'; this.host.saveSetup(); this.live.run(); },
    });
    this.open('bots', ...this.tabs([
      {
        id: 'who', icon: () => '⚔️', tip: 'Valtakunnat', rows: [
          row('⚔️', 'Montako valtakuntaa', this.host.tips, ...this.countTiles(cfg.bots.length, 2, 4, setCount), h('span', { class: 'cv-gap' }), reroll),
          this.rivalRow(cfg.bots),
        ],
      },
      { id: 'scenario', icon: () => SCENARIO_ICONS[cfg.scenario], tip: 'Skenaario: kohteet, joista kilpaillaan', rows: [this.scenarioRow(cfg)] },
      this.goalPage(cfg),
    ], start));
  }

  // ---------- Loppu ----------

  /** Loppuruutu: sijoitukset ja tilastot. bots = bottiottelu (🔁 uusi ottelu), muuten uusi peli samalla alueella. */
  end(bots: boolean): void {
    this.start();
    const g = this.g, s = g.s;
    const winner = s.winner !== undefined && s.winner >= 0 ? g.f(s.winner) : null;
    let title: string;
    if (bots) title = winner ? `🏆 ${winner.icon}` : '🏁';
    else title = s.winner === this.fid ? '🏆' : '💀';
    const top = h('div', { class: 'cv-end-title' }, ...rich(title));
    if (winner) top.style.setProperty('--c', winner.color);
    const sub = h('div', { class: 'cv-end-sub' }, ...rich(`${s.reason ?? ''} · ⏱ ${clock(s.time)}`));
    const goal = (s.goal ?? 'conquest') !== 'conquest';
    const table = h('table', { class: 'cv-table' });
    const head = h('tr', {}, ...['', '', ...(goal ? [GOALS[s.goal!].icon] : []), '⚔️', '💀', '⭐', '🏘️', '🚶'].map((t) => h('th', {}, ...rich(t))));
    table.append(head);
    const order = [...s.factions].sort((a, b) => (a.place ?? 99) - (b.place ?? 99));
    for (const f of order) {
      const icon = h('td', { class: 'who' }, ...rich(f.icon));
      icon.style.setProperty('--c', f.color);
      const tr = h('tr', { class: f.id === this.fid && !bots ? 'me' : '' },
        h('td', {}, MEDALS[f.place ?? 0] ?? String(f.place ?? '')), icon,
        ...(goal ? [h('td', {}, goalCount(g, f.id).split('/')[0])] : []),
        h('td', {}, String(f.kills)), h('td', {}, String(f.lost)), h('td', {}, String(g.level(f.id))),
        h('td', {}, String(this.host.peakVillages(f.id))), h('td', {}, `${Math.round(f.walked)}`));
      this.host.tips.attach(tr, () => `${f.name} (${RACES[f.race].name}${f.style ? `, ${BOT_STYLES[f.style as BotStyle]?.name ?? f.style}` : ''})`);
      table.append(tr);
    }
    const wave = s.waves && !bots ? { wave: s.waves.n, time: Math.floor(s.time) } : null, isNew = !!wave && wave.wave > 0 && saveRecord(wave);
    const again = this.tile({ key: 'again', icon: '🔁', cls: 'go', tip: () => (bots ? 'Uusi ottelu samoilla asetuksilla' : 'Uusi peli samalla alueella'), on: () => (bots ? this.host.botAgain() : this.host.restart()) });
    // Kaveripelissä uuden pelin aloittaa isäntä.
    const guest = this.host.friend === 'guest', buttons = guest ? [] : [again];
    if (bots) buttons.push(this.tile({ key: 'bots:setup', icon: '⚙️', tip: () => 'Asetukset', on: () => this.host.restart() }));
    this.open('end', top, sub, wave ? waveResult(g, loadRecord(), isNew) : table, ...(guest ? [h('div', { class: 'cv-win-info cv-wait' }, 'Uusi peli alkaa tässä, kun kaveri aloittaa sen omalta laitteeltaan.')] : []), h('div', { class: 'cv-tiles wide' }, ...buttons));
  }
}
