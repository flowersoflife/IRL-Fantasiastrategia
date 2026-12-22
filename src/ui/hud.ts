import { h } from './dom';
import { rich, setText } from './icons';

export interface HudActions {
  build(): void;
  army(): void;
  recenter(): void;
  setAreaHere(): void;
  toggleTeam(): void;
  cycleTiles(): void;
  toggleSim(): void;
  enableCompass(): void;
  calibrate(delta: number | null): void;
  shareGame(): void;
  newGame(): void;
  toggleTerrain(): void;
  toggleMode(): void;
  /** Strategiapelissä: vaihto bottiottelun ja oman pelin välillä. */
  toggleBots?(): void;
  /** Strategiapelissä: uusi peli toisella alueella (paikka valitaan kartalta). */
  newArea?(): void;
  /** 📖 Kirjasto (strategiapeli). */
  library?(): void;
}

const PREF_PAD = 'tornipeli.ohjain';

/** ☰-valikon nappi: symboli ja lyhyt nimi, tarkempi selitys vihjeenä. */
function menuItem(icon: string, name: string, title = name): HTMLButtonElement {
  return h('button', { class: 'menu-item', title }, h('span', {}, ...rich(icon)), h('small', {}, name));
}

function label(b: HTMLElement, name: string, icon?: string): void {
  b.querySelector('small')!.textContent = name;
  if (icon) setText(b.querySelector('span')!, icon);
}

/** Peruuttamaton toiminto: ensimmäinen painallus kysyy, toinen 4 sekunnin sisällä tekee. */
function confirmTwice(b: HTMLButtonElement, on: () => void): void {
  const name = b.querySelector('small')!.textContent!, icon = b.querySelector('span')!.textContent!;
  let timer = 0;
  const reset = () => { clearTimeout(timer); timer = 0; b.classList.remove('warn'); label(b, name, icon); };
  b.onclick = () => {
    if (timer) { reset(); return on(); }
    b.classList.add('warn');
    label(b, 'Paina uudelleen', '⚠️');
    timer = window.setTimeout(reset, 4000);
  };
}

/**
 * Käyttöliittymä kartan päällä: tilarivi ylhäällä, tiivis nappirivi alhaalla, ☰-valikko,
 * ilmoitukset ja debug-paneeli. Kaikki teksti suomeksi.
 */
export class Hud {
  private status = h('div', { class: 'status hidden' });
  private toast = h('div', { class: 'toast hidden' });
  private menu = h('div', { class: 'menu hidden' });
  private debug = h('pre', { class: 'debug hidden' });
  private teamBtn = menuItem('🚩', 'Joukkue');
  private tilesBtn = menuItem('🎨', 'Kartta', 'Vaihda karttapohjaa');
  private simBtn = menuItem('📡', 'GPS');
  private areaBtn = menuItem('📍', 'Alue tähän', 'Aseta pelialue tähän, missä seisot');
  private compassBtn = menuItem('🧭', 'Kompassi', 'Ota kompassi käyttöön');
  private shareBtn = menuItem('🔗', 'Jaa linkki');
  private newGameBtn = menuItem('🔁', 'Uusi peli');
  /** Tietokonetilan ohjain: karttaa napauttamalla kävelee muutenkin, joten ohjain on strategiapelissä oletuksena piilossa. */
  private padBtn = menuItem('🕹️', 'Ohjain', 'Näytä tai piilota ohjain (kartan napautus kävelee ilmankin)');
  private netBadge = h('div', { class: 'net connecting' }, 'Yhdistetään…');
  private toastTimer = 0;
  private readonly solo: boolean;
  readonly dpad: HTMLElement;
  /** Strategiapelin toimintonappien paikka alarivillä (keskitys- ja valikkonapin välissä). */
  readonly slot = h('div', { class: 'slot' });

  constructor(root: HTMLElement, actions: HudActions, solo: boolean, bots = false) {
    const buildBtn = h('button', { class: 'btn primary', onclick: () => actions.build() }, 'Rakenna torni');
    const centerBtn = h('button', { class: 'btn icon', title: 'Keskitä', onclick: () => actions.recenter() }, ...rich('◎'));
    const menuBtn = h('button', { class: 'btn icon', title: 'Valikko', onclick: (e: Event) => { e.stopPropagation(); this.menu.classList.toggle('hidden'); } }, '☰');
    const bar = h('div', { class: 'bar' }, centerBtn, solo ? this.slot : buildBtn, menuBtn);
    // Valikko sulkeutuu, kun napautetaan muualle.
    document.addEventListener('pointerdown', (e) => {
      if (!this.menu.classList.contains('hidden') && !this.menu.contains(e.target as Node) && e.target !== menuBtn) this.menu.classList.add('hidden');
    });

    confirmTwice(this.areaBtn, () => { this.closeMenu(); actions.setAreaHere(); });
    this.teamBtn.onclick = () => actions.toggleTeam();
    this.tilesBtn.onclick = () => actions.cycleTiles();
    this.simBtn.onclick = () => actions.toggleSim();
    this.compassBtn.onclick = () => actions.enableCompass();
    this.shareBtn.onclick = () => actions.shareGame();
    confirmTwice(this.newGameBtn, () => { this.closeMenu(); actions.newGame(); });

    const calib = h(
      'div',
      { class: 'calib' },
      h('span', {}, 'Suunnan kalibrointi'),
      h('button', { onclick: () => actions.calibrate(-5) }, '−5°'),
      h('button', { onclick: () => actions.calibrate(+5) }, '+5°'),
      h('button', { onclick: () => actions.calibrate(null) }, '0')
    );
    /** Valikon nappi, joka sulkee valikon ja tekee toiminnon. */
    const go = (icon: string, name: string, title: string, on: () => void) => {
      const b = menuItem(icon, name, title);
      b.onclick = () => { this.closeMenu(); on(); };
      return b;
    };
    const debugBtn = go('🐞', 'Debug', 'Debug-tiedot', () => this.debug.classList.toggle('hidden'));
    const modeBtn = solo ? go('🗼', 'Moninpeli', 'Vaihda moninpeliin (tornit)', () => actions.toggleMode())
      : go('🏰', 'Strategia', 'Vaihda strategiapeliin', () => actions.toggleMode());
    const terrainBtn = go('🌲', 'Maasto', 'Näytä tai piilota maaston väritys', () => actions.toggleTerrain());
    const newAreaBtn = go('🗺️', 'Uusi alue', 'Uusi peli uudella alueella', () => actions.newArea?.());
    const libBtn = go('📖', 'Kirjasto', 'Rakennukset, yksiköt ja taiat', () => actions.library?.());
    const botsBtn = bots ? go('🎮', 'Oma peli', 'Takaisin omaan peliin', () => actions.toggleBots?.())
      : go('🤖', 'Bottiottelu', 'Katso bottien ottelua', () => actions.toggleBots?.());
    this.menu.append(
      ...(solo ? [this.newGameBtn, ...(bots ? [] : [newAreaBtn]), libBtn, botsBtn, terrainBtn] : [this.shareBtn, this.teamBtn]),
      this.areaBtn, this.tilesBtn, this.compassBtn, this.simBtn, this.padBtn, debugBtn, modeBtn,
      ...(solo ? [] : [this.newGameBtn]), calib
    );
    this.padBtn.onclick = () => { this.closeMenu(); this.showDpad(this.dpad.classList.contains('hidden')); };
    this.netBadge.classList.toggle('hidden', solo);
    this.newGameBtn.title = solo ? (bots ? 'Uusi bottiottelu' : 'Uusi peli samalla alueella: nykyinen peli päättyy') : 'Aloita uusi tyhjä peli';
    if (bots) this.areaBtn.classList.add('hidden');

    root.classList.toggle('solo', solo);
    this.solo = solo;
    this.padBtn.classList.add('hidden');
    this.dpad = this.buildDpad();
    root.append(this.netBadge, this.status, this.toast, this.debug, this.menu, this.dpad, bar);
  }

  private closeMenu(): void {
    this.menu.classList.add('hidden');
  }

  private showDpad(on: boolean): void {
    this.dpad.classList.toggle('hidden', !on);
    try { localStorage.setItem(PREF_PAD, on ? '1' : '0'); } catch { /* ei tallennusta */ }
  }

  private buildDpad(): HTMLElement {
    const mk = (label: string, cls: string) => h('button', { class: `dpad-btn ${cls}` }, label);
    return h('div', { class: 'dpad hidden' }, mk('▲', 'up'), mk('◀', 'left'), mk('▶', 'right'), mk('▼', 'down'), mk('↺', 'tl'), mk('↻', 'tr'));
  }

  /** Kytkee simulaation näytön napit syötteeseen (pidä pohjassa = liiku). */
  bindDpad(input: { x: number; y: number; turn: number }): void {
    this.padBtn.classList.remove('hidden');
    this.dpad.classList.toggle('hidden', (localStorage.getItem(PREF_PAD) ?? (this.solo ? '0' : '1')) !== '1');
    const map: Record<string, [keyof typeof input, number]> = {
      up: ['y', 1], down: ['y', -1], left: ['x', -1], right: ['x', 1], tl: ['turn', -1], tr: ['turn', 1],
    };
    for (const btn of this.dpad.querySelectorAll<HTMLButtonElement>('.dpad-btn')) {
      const key = [...btn.classList].find((c) => c in map)!;
      const [axis, v] = map[key];
      const down = (e: Event) => { e.preventDefault(); input[axis] = v; };
      const up = () => { input[axis] = 0; };
      btn.addEventListener('pointerdown', down);
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointerleave', up);
      btn.addEventListener('pointercancel', up);
    }
  }

  setStatus(text: string | null): void {
    this.status.textContent = text ?? '';
    this.status.classList.toggle('hidden', !text);
  }

  showToast(text: string, ms = 3000): void {
    this.toast.textContent = text;
    this.toast.classList.remove('hidden');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toast.classList.add('hidden'), ms);
  }

  setMenuLabels(team: string, tiles: string, sim: boolean, needsCompassPermission: boolean): void {
    label(this.teamBtn, team);
    label(this.tilesBtn, tiles);
    label(this.simBtn, sim ? 'Simulaatio' : 'GPS', sim ? '🖥️' : '📡');
    this.simBtn.title = sim ? 'Simulaatio päällä: vaihda GPS:ään' : 'GPS päällä: vaihda simulaatioon (testaa kävelemättä)';
    this.compassBtn.classList.toggle('hidden', !needsCompassPermission);
  }

  setGameCode(code: string): void {
    label(this.shareBtn, `Jaa ${code}`);
    this.shareBtn.title = `Peli ${code}: jaa linkki`;
  }

  /** Yhteyden tila vasemmassa yläkulmassa: vihreä = yhteys, keltainen = yhdistetään, punainen = poikki. */
  setNet(state: 'connecting' | 'online' | 'offline', text: string): void {
    this.netBadge.className = `net ${state}${this.netBadge.classList.contains('hidden') ? ' hidden' : ''}`;
    this.netBadge.textContent = text;
  }

  setDebug(lines: string[]): void {
    if (!this.debug.classList.contains('hidden')) this.debug.textContent = lines.join('\n');
  }
}
