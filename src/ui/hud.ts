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
  /** Pyytää sijaintia uudelleen, kun lupa on sallittu. */
  retryGps(): void;
  enableCompass(): void;
  calibrate(delta: number | null): void;
  shareGame(): void;
  /** Strategiapelissä: uusi peli kaverin kanssa. */
  friend?(): void;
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

/** Sijainnin tila: päällä, haetaan, lupa evätty tai pois (simulaatio). */
export type GpsState = 'on' | 'search' | 'denied' | 'off';

const GPS_TILE: Record<GpsState, { icon: string; name: string; title: string }> = {
  on: { icon: '📡', name: 'GPS päällä', title: 'GPS on päällä: sammuta ja liiku kartalla kävelemättä' },
  search: { icon: '📡', name: 'GPS hakee', title: 'GPS hakee sijaintia: sammuta ja liiku kartalla kävelemättä' },
  denied: { icon: '📡', name: 'GPS estetty', title: 'Sijaintilupa puuttuu: näytä ohje' },
  off: { icon: '📡', name: 'Kytke GPS', title: 'GPS on pois päältä: kytke se takaisin' },
};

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
function confirmTwice(b: HTMLButtonElement, on: () => void, ask = 'Paina uudelleen'): void {
  let timer = 0, name = '', icon = '';
  const reset = () => { clearTimeout(timer); timer = 0; b.classList.remove('warn'); label(b, name, icon); };
  b.onclick = () => {
    if (timer) { reset(); return on(); }
    name = b.querySelector('small')!.textContent!;
    icon = b.querySelector('span')!.textContent!;
    b.classList.add('warn');
    label(b, ask, '⚠️');
    timer = window.setTimeout(reset, 4000);
  };
}

/**
 * Käyttöliittymä kartan päällä: tilarivi ylhäällä, tiivis nappirivi alhaalla, ☰-valikko,
 * ilmoitukset ja debug-paneeli. Kaikki teksti suomeksi.
 */
export class Hud {
  private statusText = h('span');
  private statusBtn = h('button', { class: 'hidden' });
  private status = h('div', { class: 'status hidden' }, this.statusText, this.statusBtn);
  private help: HTMLElement | null = null;
  private gps: GpsState | null = null;
  private toast = h('div', { class: 'toast hidden' });
  private menu = h('div', { class: 'menu hidden' });
  private debug = h('pre', { class: 'debug hidden' });
  private teamBtn = menuItem('🚩', 'Joukkue');
  private tilesBtn = menuItem('🎨', 'Kartta', 'Vaihda karttapohjaa');
  private gpsBtn = menuItem('📡', 'GPS');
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

  constructor(root: HTMLElement, actions: HudActions, solo: boolean, bots = false, friend: 'host' | 'guest' | null = null) {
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
    // Sammutus kysyy ensin, takaisin pääsee yhdellä painalluksella.
    confirmTwice(this.gpsBtn, () => actions.toggleSim(), 'Sammuta GPS?');
    const turnOff = this.gpsBtn.onclick!;
    this.gpsBtn.onclick = (e) => {
      if (this.gps === 'off') return actions.toggleSim();
      if (this.gps === 'denied') { this.closeMenu(); return this.showGpsHelp(actions.retryGps); }
      turnOff.call(this.gpsBtn, e);
    };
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
    const modeBtn = solo ? menuItem('🗼', 'Tornipeli', 'Vanha moninpeli, jossa rakennetaan vain torneja')
      : go('🏰', 'Strategia', 'Vaihda strategiapeliin', () => actions.toggleMode());
    if (solo) confirmTwice(modeBtn, () => actions.toggleMode(), 'Vaihda peliä?');
    const terrainBtn = go('🌲', 'Maasto', 'Näytä tai piilota maaston väritys', () => actions.toggleTerrain());
    const newAreaBtn = go('🗺️', 'Uusi alue', 'Uusi peli uudella alueella', () => actions.newArea?.());
    const libBtn = go('📖', 'Kirjasto', 'Rakennukset, yksiköt ja taiat', () => actions.library?.());
    const friendBtn = go('👥', 'Kaveripeli', 'Pelaa kaverin kanssa tällä alueella: saat linkin, jonka voit lähettää', () => actions.friend?.());
    const botsBtn = bots || friend ? go('🎮', 'Oma peli', 'Takaisin omaan peliin', () => actions.toggleBots?.())
      : go('🤖', 'Bottiottelu', 'Katso bottien ottelua', () => actions.toggleBots?.());
    this.menu.append(
      ...(friend ? [this.shareBtn, ...(friend === 'host' ? [this.newGameBtn] : []), libBtn, botsBtn, terrainBtn] : solo ? [this.newGameBtn, ...(bots ? [] : [friendBtn]), ...(bots ? [] : [newAreaBtn]), libBtn, botsBtn, terrainBtn] : [this.shareBtn, this.teamBtn]),
      this.areaBtn, this.tilesBtn, this.compassBtn, this.gpsBtn, this.padBtn, debugBtn, modeBtn,
      ...(solo ? [] : [this.newGameBtn]), calib
    );
    this.padBtn.onclick = () => { this.closeMenu(); this.showDpad(this.dpad.classList.contains('hidden')); };
    this.netBadge.classList.toggle('hidden', solo);
    this.newGameBtn.title = solo ? (bots ? 'Uusi bottiottelu' : 'Uusi peli samalla alueella: nykyinen peli päättyy') : 'Aloita uusi tyhjä peli';
    if (bots || friend) this.areaBtn.classList.add('hidden');

    root.classList.toggle('solo', solo);
    this.solo = solo;
    this.padBtn.classList.add('hidden');
    this.dpad = this.buildDpad();
    if (!solo) root.append(h('button', { class: 'to-strategy', title: 'Takaisin strategiapeliin', onclick: () => actions.toggleMode() }, ...rich('🏰'), ' Strategiapeliin'));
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

  /** Tilarivi kartan yläosassa. action = nappi, joka korjaa asian heti (esim. GPS takaisin päälle). */
  setStatus(text: string | null, action?: { name: string; on: () => void }): void {
    if (this.statusText.textContent !== (text ?? '')) this.statusText.textContent = text ?? '';
    if (this.statusBtn.textContent !== (action?.name ?? '')) this.statusBtn.textContent = action?.name ?? '';
    this.statusBtn.onclick = action?.on ?? null;
    this.statusBtn.classList.toggle('hidden', !action);
    this.status.classList.toggle('hidden', !text);
    // Strategiapelin yläpalkin korkeus vaihtelee: tilarivi tulee sen alle ja ilmoitukset tilarivin alle.
    const root = this.status.parentElement!;
    const top = text && this.solo ? root.querySelector('.cv-top')?.getBoundingClientRect() : null;
    this.status.style.top = top?.height ? `${Math.round(top.bottom) + 4}px` : '';
    const own = text && this.solo ? this.status.getBoundingClientRect() : null;
    const below = own?.height ? `${Math.round(own.bottom) + 4}px` : '';
    if (root.style.getPropertyValue('--below-status') !== below) root.style.setProperty('--below-status', below);
    root.classList.toggle('has-status', !!below);
  }

  /** GPS:n tila ☰-valikon nappiin. */
  setGps(state: GpsState): void {
    if (state === this.gps || this.gpsBtn.classList.contains('warn')) return;
    this.gps = state;
    const t = GPS_TILE[state];
    label(this.gpsBtn, t.name, t.icon);
    this.gpsBtn.title = t.title;
    this.gpsBtn.classList.toggle('gps-on', state === 'on');
    this.gpsBtn.classList.toggle('gps-off', state === 'off' || state === 'denied');
    if (state === 'on') this.closeGpsHelp();
  }

  /** Ohje, kun selain ei anna sijaintia. Sulkeutuu itsestään, kun sijainti löytyy. */
  showGpsHelp(retry: () => void): void {
    this.closeGpsHelp();
    const ios = /iPhone|iPad/.test(navigator.userAgent);
    const steps = ios
      ? ['Avaa iPhonen Asetukset → Tietosuoja ja suojaus → Sijaintipalvelut ja varmista, että ne ovat päällä.', 'Valitse samasta listasta selaimesi ja salli sijainti.', 'Palaa peliin ja paina Yritä uudelleen.']
      : ['Paina Chromen valikkoa ⋮ ja valitse Sivuston asetukset → Luvat → Sijainti → Salli.', 'Varmista, että puhelimen oma sijainti on päällä (pikavalikko ruudun yläreunasta).', 'Palaa peliin ja paina Yritä uudelleen.'];
    this.help = h('div', { class: 'gps-help' }, h('div', {},
      h('b', {}, '📡 Näin saat GPS:n päälle'),
      h('ol', {}, ...steps.map((s) => h('li', {}, s))),
      h('div', { class: 'row' },
        h('button', { onclick: () => this.closeGpsHelp() }, 'Sulje'),
        h('button', { class: 'go', onclick: () => { this.closeGpsHelp(); retry(); } }, 'Yritä uudelleen'))));
    this.status.parentElement!.append(this.help);
  }

  private closeGpsHelp(): void {
    this.help?.remove();
    this.help = null;
  }

  showToast(text: string, ms = 3000): void {
    this.toast.textContent = text;
    this.toast.classList.remove('hidden');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toast.classList.add('hidden'), ms);
  }

  setMenuLabels(team: string, tiles: string, needsCompassPermission: boolean): void {
    label(this.teamBtn, team);
    label(this.tilesBtn, tiles);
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
