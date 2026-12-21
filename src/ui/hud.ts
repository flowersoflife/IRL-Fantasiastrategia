import { h } from './dom';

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

/**
 * Käyttöliittymä kartan päällä: tilarivi ylhäällä, tiivis nappirivi alhaalla, ☰-valikko,
 * ilmoitukset ja debug-paneeli. Kaikki teksti suomeksi.
 */
export class Hud {
  private status = h('div', { class: 'status hidden' });
  private toast = h('div', { class: 'toast hidden' });
  private menu = h('div', { class: 'menu hidden' });
  private debug = h('pre', { class: 'debug hidden' });
  private teamBtn = h('button', { class: 'menu-item' });
  private tilesBtn = h('button', { class: 'menu-item' });
  private simBtn = h('button', { class: 'menu-item' });
  private areaBtn = h('button', { class: 'menu-item' }, 'Aseta pelialue tähän');
  private compassBtn = h('button', { class: 'menu-item hidden' }, 'Ota kompassi käyttöön');
  private shareBtn = h('button', { class: 'menu-item' });
  private newGameBtn = h('button', { class: 'menu-item' });
  private netBadge = h('div', { class: 'net connecting' }, 'Yhdistetään…');
  private newGameConfirmUntil = 0;
  private toastTimer = 0;
  private areaConfirmUntil = 0;
  readonly dpad: HTMLElement;
  /** Strategiapelin toimintonappien paikka alarivillä (keskitys- ja valikkonapin välissä). */
  readonly slot = h('div', { class: 'slot' });

  constructor(root: HTMLElement, actions: HudActions, solo: boolean, bots = false) {
    const buildBtn = h('button', { class: 'btn primary', onclick: () => actions.build() }, 'Rakenna torni');
    const centerBtn = h('button', { class: 'btn icon', title: 'Keskitä', onclick: () => actions.recenter() }, '◎');
    const menuBtn = h('button', { class: 'btn icon', title: 'Valikko', onclick: (e: Event) => { e.stopPropagation(); this.menu.classList.toggle('hidden'); } }, '☰');
    const bar = h('div', { class: 'bar' }, centerBtn, solo ? this.slot : buildBtn, menuBtn);
    // Valikko sulkeutuu, kun napautetaan muualle.
    document.addEventListener('pointerdown', (e) => {
      if (!this.menu.classList.contains('hidden') && !this.menu.contains(e.target as Node) && e.target !== menuBtn) this.menu.classList.add('hidden');
    });

    this.areaBtn.onclick = () => {
      if (Date.now() < this.areaConfirmUntil) {
        this.areaConfirmUntil = 0;
        this.areaBtn.textContent = 'Aseta pelialue tähän';
        this.menu.classList.add('hidden');
        actions.setAreaHere();
      } else {
        this.areaConfirmUntil = Date.now() + 4000;
        this.areaBtn.textContent = 'Paina uudelleen vahvistaaksesi';
        setTimeout(() => {
          if (Date.now() >= this.areaConfirmUntil) this.areaBtn.textContent = 'Aseta pelialue tähän';
        }, 4100);
      }
    };
    this.teamBtn.onclick = () => actions.toggleTeam();
    this.tilesBtn.onclick = () => actions.cycleTiles();
    this.simBtn.onclick = () => actions.toggleSim();
    this.compassBtn.onclick = () => actions.enableCompass();
    this.shareBtn.onclick = () => actions.shareGame();
    this.newGameBtn.onclick = () => {
      if (Date.now() < this.newGameConfirmUntil) { this.menu.classList.add('hidden'); return actions.newGame(); }
      this.newGameConfirmUntil = Date.now() + 4000;
      this.newGameBtn.textContent = solo ? '⚠️ Paina uudelleen: nykyinen peli päättyy' : 'Paina uudelleen: uusi tyhjä peli';
      setTimeout(() => (this.newGameBtn.textContent = newGameText), 4100);
    };

    const calib = h(
      'div',
      { class: 'calib' },
      h('span', {}, 'Suunnan kalibrointi'),
      h('button', { onclick: () => actions.calibrate(-5) }, '−5°'),
      h('button', { onclick: () => actions.calibrate(+5) }, '+5°'),
      h('button', { onclick: () => actions.calibrate(null) }, '0')
    );
    const debugBtn = h('button', { class: 'menu-item', onclick: () => this.debug.classList.toggle('hidden') }, 'Debug-tiedot');
    const modeBtn = h('button', { class: 'menu-item', onclick: () => actions.toggleMode() }, solo ? '🗼 Vaihda moninpeliin (tornit)' : '🏰 Vaihda strategiapeliin');
    const terrainBtn = h('button', { class: 'menu-item', onclick: () => { this.menu.classList.add('hidden'); actions.toggleTerrain(); } }, '🌲 Näytä tai piilota maasto');
    const newAreaBtn = h('button', { class: 'menu-item', onclick: () => { this.menu.classList.add('hidden'); actions.newArea?.(); } }, '🗺️👆 Uusi peli uudella alueella');
    const libBtn = h('button', { class: 'menu-item', onclick: () => { this.menu.classList.add('hidden'); actions.library?.(); } }, '📖 Kirjasto: rakennukset, yksiköt, taiat');
    const botsBtn = h('button', { class: 'menu-item', onclick: () => { this.menu.classList.add('hidden'); actions.toggleBots?.(); } }, bots ? '🎮 Oma peli' : '🤖 Bottiottelu');
    this.menu.append(
      ...(solo ? [this.newGameBtn, ...(bots ? [] : [newAreaBtn]), libBtn, botsBtn, terrainBtn] : [this.shareBtn, this.teamBtn]),
      this.areaBtn, this.tilesBtn, this.compassBtn, this.simBtn, debugBtn, modeBtn,
      ...(solo ? [] : [this.newGameBtn]), calib
    );
    this.netBadge.classList.toggle('hidden', solo);
    const newGameText = solo ? (bots ? '🔁 Uusi bottiottelu' : '🔁 Uusi peli samalla alueella') : 'Aloita uusi peli';
    this.newGameBtn.textContent = newGameText;
    if (bots) this.areaBtn.classList.add('hidden');

    root.classList.toggle('solo', solo);
    this.dpad = this.buildDpad();
    root.append(this.netBadge, this.status, this.toast, this.debug, this.menu, this.dpad, bar);
  }

  private buildDpad(): HTMLElement {
    const mk = (label: string, cls: string) => h('button', { class: `dpad-btn ${cls}` }, label);
    return h('div', { class: 'dpad hidden' }, mk('▲', 'up'), mk('◀', 'left'), mk('▶', 'right'), mk('▼', 'down'), mk('↺', 'tl'), mk('↻', 'tr'));
  }

  /** Kytkee simulaation näytön napit syötteeseen (pidä pohjassa = liiku). */
  bindDpad(input: { x: number; y: number; turn: number }): void {
    this.dpad.classList.remove('hidden');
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
    this.teamBtn.textContent = `Joukkue: ${team}`;
    this.tilesBtn.textContent = `Karttapohja: ${tiles}`;
    this.simBtn.textContent = sim ? 'Simulaatio: päällä (vaihda GPS:ään)' : 'Simulaatio: pois (testaa kävelemättä)';
    this.compassBtn.classList.toggle('hidden', !needsCompassPermission);
  }

  setGameCode(code: string): void {
    this.shareBtn.textContent = `Peli ${code}: jaa linkki`;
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
