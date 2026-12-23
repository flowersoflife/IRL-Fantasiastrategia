// Komentajan näkymä 📷: puhelin pystyssä näyttää kameran kuvan, jonka päällä pelin joukot, rakennukset ja kohteet ovat
// oikeissa suunnissaan. Vaakatasossa näkyy strateginen kartta. Pelin 3D-maailma piirretään läpinäkyvälle pinnalle
// (World3D, ar = true), ja oikea maasto, talot ja puut peittävät takanaan olevat.
//
// Suunta tulee gyroskoopista ja kompassin keskiarvosta (Orientation). Kompassi voi olla kymmeniä asteita väärässä, joten pelaaja
// kohdistaa näkymän itse: talojen, puiden ja auringon paikat näytetään kuvan päällä, ja kuvaa vedetään sivulle, kunnes ne osuvat.
import { deltaAngleDegrees, type GeoCoordinate, type Vec2 } from '../core/geo';
import { declination } from '../location/attitude';
import { Orientation } from '../location/orientation';
import { Storage } from '../location/storage';
import { h } from '../ui/dom';
import { rich, setText } from '../ui/icons';
import { WONDERS } from '../view3d/wonder';
import type { World3D } from '../view3d/world3d';
import { focalPixels, PoseSwitch, sunPosition, verticalFov, WalkGuard } from './optics';
import type { YawFuser } from '../location/yawFuser';

/** Suuntanauhan leveys asteina. */
const STRIP = 90;
/** Kamera sammuu, kun puhelin on ollut näin kauan vaakatasossa (s). */
const CAMERA_REST = 8;
/** Näin kauan (s) ilman uutta sijaintia pelaajan katsotaan pysähtyneen. */
const FIX_REST = 4;
/** Suunnan arvioitu virhe (°), josta alkaen pelaajaa pyydetään kohdistamaan. */
const DOUBT = 20;
/** Sijainnin tasoitus (s): lähellä olevat asiat eivät hypi GPS:n mukana. */
const SETTLE = 2;

export interface Mark { id: string; icon: string; p: Vec2 }

export interface ArHost {
  /** Kartan kanssa yhteiset anturit, jotka niiden omistaja käynnistää. Simulaatiossa null: näkymä käyttää omiaan. */
  sensors: Orientation | null;
  /** Pelaajan paikka, sen virhe (m), laitteen mittaama vauhti (m/s) ja sijainnin aika (s). */
  position(): { p: Vec2; geo: GeoCoordinate; accuracy: number; speed: number | null; time: number } | null;
  /** Suuntanauhalla näkyvät asiat (oma linna, obeliski). */
  marks(): Mark[];
  tap(at: { x: number; y: number }): void;
  toast(text: string, ms?: number): void;
  /** Kompassin korjaus muuttui (°). */
  offset(deg: number): void;
  /** Saako nosto avata näkymän nyt (ei kesken paneelin, valinnan tai napautuksen). */
  allow(): boolean;
  /** Pelin syy siihen, ettei nosto avaa näkymää, pelaajalle kerrottavaksi. */
  why(): string | null;
  /** Vaihto kartan ja komentajan näkymän välillä. */
  shown(on: boolean): void;
  /** Kamera ei aukea: näkymä pois. */
  exit(): void;
}

const screenAngle = () => screen.orientation?.angle ?? 0;

export class ArView {
  readonly world: World3D;
  /** Komentajan näkymä on esillä (puhelin pystyssä ja kaikki valmiina). */
  on = false;
  /** Maasto on ladattu. */
  ready = false;
  private readonly stage = h('div', { class: 'ar-stage hidden' });
  private readonly video = h('video', { class: 'ar-video' });
  private readonly ui = h('div', { class: 'ar-ui hidden' });
  private readonly strip = h('div', { class: 'ar-strip' });
  private readonly chip = h('div', { class: 'ar-chip' });
  private readonly note = h('div', { class: 'ar-note hidden' });
  private readonly alignBtn = h('button', { class: 'btn ar-btn' }, ...rich('🧭 Kohdista'));
  private readonly wonderBtn = h('button', { class: 'btn ar-btn' });
  private readonly floatBtn = h('button', { class: 'btn ar-btn' });
  private sunAt = -Infinity;
  private readonly buttons = h('div', { class: 'ar-buttons' });
  private readonly panel = h('div', { class: 'ar-align hidden' });
  private readonly ticks = new Map<string, HTMLElement>();
  private readonly pose = new PoseSwitch();
  private readonly sensors: Orientation;
  private readonly walk = new WalkGuard();
  private at: Vec2 | null = null;
  private last = 0;
  private flatSince = performance.now() / 1000;
  /** Pelaaja palasi karttaan napista: näkymä avautuu vasta uudesta nostosta. */
  private dismissed = false;
  /** Milloin puhelin nousi pystyyn ilman, että näkymä avautui (s). Infinity = syy on jo kerrottu. */
  private stuckSince: number | null = null;
  private fixTime = 0;
  private fixAt = 0;
  private fov = Storage.loadArFov();
  private aligning = false;
  private asked = false;
  private warned = false;
  private stream: MediaStream | null = null;
  private opening = false;
  private stopped = false;
  private stripAt = 0;
  private drag: { id: number; x: number; y: number; x0: number; y0: number; moved: boolean } | null = null;

  constructor(private readonly host: ArHost, make: (after: HTMLElement) => World3D, map: HTMLElement, private readonly root: HTMLElement) {
    Object.assign(this.video, { muted: true, playsInline: true, autoplay: true });
    this.video.setAttribute('playsinline', '');
    map.after(this.stage);
    this.stage.append(this.video);
    this.world = make(this.video);
    this.world.tilt = Storage.loadArTilt();
    this.world.setLens((w, ht) => verticalFov(this.focal(w, ht), ht));
    this.video.addEventListener('loadedmetadata', () => this.relens());
    this.buildUi();
    this.sensors = host.sensors ?? new Orientation();
    if (!host.sensors) {
      this.yaw.bias = Storage.loadHeadingOffset();
      this.sensors.start();
    }
    document.addEventListener('visibilitychange', this.onVisibility);
    this.bindDrag();
  }

  private get yaw(): YawFuser { return this.sensors.yaw; }

  /** Avaa kameran. Palauttaa virheen tekstinä, tai null, jos kaikki on kunnossa. */
  async openCamera(): Promise<string | null> {
    if (this.stream || this.opening) return null;
    if (!navigator.mediaDevices?.getUserMedia) return 'Selain ei anna kameraa. Peli tarvitsee https-osoitteen.';
    this.opening = true;
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } });
      if (this.stopped || document.hidden) { s.getTracks().forEach((t) => t.stop()); return null; }
      this.stream = s;
      this.video.srcObject = s;
      await this.video.play().catch(() => undefined);
      return null;
    } catch (e) {
      const name = (e as Error).name;
      return name === 'NotAllowedError' ? 'Kameran lupa puuttuu. Salli kamera osoiterivin lukkokuvakkeesta.' : name === 'NotFoundError' ? 'Takakameraa ei löytynyt.' : 'Kamera ei auennut. Onko se toisen sovelluksen käytössä?';
    } finally { this.opening = false; }
  }

  private closeCamera(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
  }

  dispose(): void {
    this.stopped = true;
    this.show(false);
    this.closeCamera();
    if (!this.host.sensors) this.sensors.stop();
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.world.dispose();
    this.stage.remove();
    this.ui.remove();
  }

  private onVisibility = () => { if (document.hidden) this.closeCamera(); };

  // ---------- Piirto ----------

  /** Joka kuvassa. Palauttaa true, kun komentajan näkymä on esillä (karttaa tai 3D-maailmaa ei silloin tarvitse piirtää). */
  render(): boolean {
    const now = performance.now() / 1000, dt = Math.min(0.5, now - this.last), pos = this.host.position();
    this.last = now;
    if (pos) {
      const k = 1 - Math.exp(-dt / SETTLE);
      if (!this.at || Math.hypot(pos.p.x - this.at.x, pos.p.y - this.at.y) > 40) this.at = { ...pos.p };
      else this.at = { x: this.at.x + (pos.p.x - this.at.x) * k, y: this.at.y + (pos.p.y - this.at.y) * k };
      if (pos.time !== this.fixTime) { this.fixTime = pos.time; this.fixAt = now; }
      this.walk.update(pos.p, pos.speed, pos.time);
      if (now - this.fixAt > FIX_REST) this.walk.rest();
    }
    if (pos && !this.host.sensors) this.yaw.declination = declination(pos.geo);
    this.pose.update(this.sensors.pitch, now, this.sensors.up);
    if (!this.pose.upright) this.dismissed = false;
    const up = this.pose.upright && !this.dismissed && this.ready && !!this.at && this.yaw.ready && (this.on || this.host.allow());
    if (up !== this.on) this.show(up);
    this.explain(up, now);
    if (!up) {
      if (this.stream && now - this.flatSince > CAMERA_REST) this.closeCamera();
      return false;
    }
    if (!this.stream && !this.opening && !document.hidden) void this.openCamera().then((err) => { if (err) { this.host.toast(err, 6000); this.host.exit(); } });
    this.stage.classList.toggle('walk', this.walk.walking);
    this.message(this.walk.walking ? '🚶 Pysähdy, niin näkymä avautuu' : null);
    const view = this.sensors.view(now);
    if (view) this.world.look(this.at!, view, screenAngle(), this.yaw.yaw, pos?.accuracy ?? 10);
    this.doubt(now);
    if (pos && now - this.sunAt > 60) { this.sunAt = now; this.world.wonder?.setSun(sunPosition(new Date(), pos.geo)); }
    if (!this.walk.walking) this.world.render();
    if (now - this.stripAt > 0.05) { this.stripAt = now; this.drawStrip(pos?.accuracy ?? null); }
    return true;
  }

  /** Puhelin on pystyssä, mutta näkymä ei avaudu: kerrotaan syy kerran nostoa kohti, ettei nosto näytä rikkinäiseltä. */
  private explain(up: boolean, now: number): void {
    if (up || !this.pose.upright || this.dismissed) { this.stuckSince = null; return; }
    this.stuckSince ??= now;
    if (now - this.stuckSince < 1) return;
    const why = !this.at ? '📡 Odotetaan sijaintia' : !this.ready ? '⏳ Ladataan maastoa kameranäkymään' : !this.yaw.ready ? '🧭 Kompassi ei vastaa. Liikuta puhelinta kahdeksikon muotoon.' : this.host.why();
    if (!why) return;
    this.stuckSince = Infinity;
    this.host.toast(why, 4000);
  }

  private show(on: boolean): void {
    this.on = this.yaw.calm = on;
    this.stage.classList.toggle('hidden', !on);
    this.ui.classList.toggle('hidden', !on);
    this.root.classList.toggle('ar-on', on);
    this.flatSince = performance.now() / 1000;
    if (!on) this.align(false);
    // Ensimmäisellä kerralla pelaaja ei vielä tunne kohdistusta: se avautuu itsestään.
    else if (!this.asked && !Storage.hasAligned()) { this.asked = true; this.align(true); }
    this.host.shown(on);
  }

  /** Suunta on yhä kompassin varassa: kerrotaan kerran, miten sen saa tarkaksi. */
  private doubt(now: number): void {
    if (this.warned || this.aligning || now - this.flatSince < 4 || this.yaw.aligned || this.yaw.error < DOUBT) return;
    this.warned = true;
    this.host.toast('🧭 Suunta on vielä arvio. Paina Kohdista ja vedä talot kohdalleen, niin se pysyy tarkkana.', 6000);
  }

  private message(text: string | null): void {
    this.note.classList.toggle('hidden', !text);
    if (text) setText(this.note, text);
  }

  private focal(w: number, ht: number): number {
    // Ennen kuin video alkaa, oletetaan tavallinen 16:9-kuva puhelimen asennossa.
    const vw = this.video.videoWidth || (w > ht ? 1280 : 720), vh = this.video.videoHeight || (w > ht ? 720 : 1280);
    return focalPixels(vw, vh, w, ht, this.fov);
  }
  private relens(): void {
    this.world.setLens((w, ht) => verticalFov(this.focal(w, ht), ht));
  }

  /** Suuntanauha: ilmansuunnat ja tärkeät paikat. Kuvan ulkopuolella oleva paikka näkyy nauhan reunassa. */
  private drawStrip(accuracy: number | null): void {
    const seen = new Set<string>(), head = this.yaw.heading;
    const put = (id: string, text: string, bearing: number, stick: boolean, sub = '') => {
      const d = deltaAngleDegrees(head, bearing), out = Math.abs(d) > STRIP / 2;
      if (out && !stick) return;
      seen.add(id);
      let el = this.ticks.get(id);
      if (!el) {
        el = h('span', { class: stick ? 'ar-mark' : 'ar-dir' }, h('b', {}), h('small', {}));
        this.ticks.set(id, el);
        this.strip.append(el);
      }
      setText(el.querySelector('b')!, text);
      el.querySelector('small')!.textContent = sub;
      el.classList.toggle('out', out);
      el.style.left = `${50 + (Math.max(-0.45, Math.min(0.45, d / STRIP))) * 100}%`;
    };
    ['P', 'KO', 'I', 'KA', 'E', 'LO', 'L', 'LU'].forEach((n, i) => put(`d${i}`, n, i * 45, false));
    for (const m of this.host.marks()) {
      const dx = m.p.x - this.at!.x, dy = m.p.y - this.at!.y, r = Math.hypot(dx, dy);
      if (r > 5) put(m.id, m.icon, (Math.atan2(dx, dy) * 180) / Math.PI, true, `${Math.round(r)} m`);
    }
    for (const [id, el] of this.ticks) if (!seen.has(id)) { el.remove(); this.ticks.delete(id); }
    const sure = this.yaw.aligned || this.yaw.bias !== 0;
    setText(this.chip, `📡 ±${accuracy === null ? '?' : Math.round(accuracy)} m · 🧭 ${this.yaw.aligned ? 'kohdistettu' : `±${Math.round(this.yaw.error)}°`}`);
    this.alignBtn.classList.toggle('dot', !sure);
  }

  // ---------- Kohdistus ----------

  private buildUi(): void {
    const b = (text: string, on: () => void, cls = '') => {
      const el = h('button', { class: `btn ar-btn ${cls}` }, ...rich(text));
      el.addEventListener('click', (e) => { e.stopPropagation(); on(); });
      return el;
    };
    this.alignBtn.addEventListener('click', (e) => { e.stopPropagation(); this.align(true); });
    this.buttons.append(b('🗺️ Kartta', () => { this.dismissed = true; }), this.alignBtn, this.floatBtn, this.wonderBtn);
    this.floatBtn.addEventListener('click', (e) => { e.stopPropagation(); this.toggleFloat(); });
    this.setFloat(Storage.loadArFloat());
    this.wonderBtn.addEventListener('click', (e) => { e.stopPropagation(); this.nextWonder(); });
    this.setWonder(Storage.loadWonder());
    const fov = h('input', { type: 'range', min: '45', max: '90', step: '1', value: String(this.fov) });
    fov.setAttribute('aria-label', 'Kuvakulma');
    fov.addEventListener('input', () => { this.fov = Number(fov.value); this.relens(); });
    this.panel.append(
      h('p', {}, 'Valitse talo 20–60 metrin päästä. Vedä kuvaa sivulle ja pystyyn, kunnes ', h('i', { class: 'wall' }, 'oranssin talon'), ' alareuna on oikean talon juuressa. Jos leveys ei täsmää, säädä kokoa. ', h('i', { class: 'leaf' }, 'Vihreät puut'), ' ja ☀️ auttavat, jos taloa ei näy.'),
      h('div', { class: 'ar-row' }, b('−1°', () => this.yaw.turn(-1)), b('+1°', () => this.yaw.turn(1)), b('↺ Nollaa', () => { this.yaw.reset(); this.world.tilt = 0; }), b('✓ Valmis', () => this.save(), 'ok')),
      h('label', {}, 'Koko', fov),
      h('small', {}, 'Puut: Metsäkeskus · talot: © OpenStreetMap · maasto: Maanmittauslaitos'),
    );
    this.ui.append(this.strip, this.chip, this.note, this.panel, this.buttons);
    this.root.append(this.ui);
  }

  /** 🪽 Leijuvat: linnat ja joukot ilmassa tai maassa, vertailua varten. */
  private toggleFloat(): void {
    const on = !this.world.floating?.on;
    this.setFloat(on);
    Storage.saveArFloat(on);
    this.host.toast(on ? '🪽 Rakennukset ja joukot leijuvat' : '🪽 Rakennukset ja joukot ovat maassa', 2500);
  }
  private setFloat(on: boolean): void {
    this.world.floating?.setOn(on);
    setText(this.floatBtn, on ? '🪽 Leijuu' : '🪽 Maassa');
    this.floatBtn.classList.toggle('on', on);
  }

  /** ✨ Taika: linnat, taikatuli ja takaisin peliin. Vain katseltavaa. */
  private nextWonder(): void {
    const i = WONDERS.findIndex((w) => w.mode === this.world.wonder?.mode), next = WONDERS[(i + 1) % WONDERS.length];
    this.setWonder(next.mode);
    Storage.saveWonder(next.mode);
    this.host.toast(next.toast, 3000);
  }
  private setWonder(mode: string | null): void {
    const w = WONDERS.find((q) => q.mode === mode) ?? WONDERS[0];
    this.world.wonder?.setMode(w.mode);
    setText(this.wonderBtn, w.label);
    this.wonderBtn.classList.toggle('on', w.mode !== 'off');
  }

  private align(on: boolean): void {
    if (on === this.aligning) return;
    this.aligning = on;
    this.panel.classList.toggle('hidden', !on);
    this.buttons.classList.toggle('hidden', on);
    const geo = this.host.position()?.geo, sun = on && geo ? sunPosition(new Date(), geo) : null;
    this.world.setAligning(on, sun && sun.altitude > -0.5 ? sun : null);
  }

  private save(): void {
    this.host.offset(this.yaw.align());
    Storage.saveArFov(this.fov);
    Storage.saveArTilt(this.world.tilt);
    this.align(false);
    this.host.toast('🧭 Suunta kohdistettu', 1800);
  }

  private bindDrag(): void {
    const s = this.stage, end = (e: PointerEvent) => {
      const d = this.drag;
      if (!d || d.id !== e.pointerId) return;
      this.drag = null;
      if (!d.moved && e.type === 'pointerup' && !this.aligning) this.host.tap({ x: e.clientX, y: e.clientY });
    };
    s.addEventListener('pointerdown', (e) => { if (!this.drag) this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, moved: false }; });
    s.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d || d.id !== e.pointerId) return;
      if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) > 8) d.moved = true;
      // Kuva seuraa sormea: oikealle vedettäessä katselusuunta kääntyy vasemmalle.
      if (this.aligning && d.moved) this.yaw.turn((-Math.atan((e.clientX - d.x) / this.focal(s.clientWidth, s.clientHeight)) * 180) / Math.PI);
      // Alas vedettäessä katse nousee ja pelin maailma laskee.
      if (this.aligning && d.moved) this.world.tilt = Math.max(-15, Math.min(15, this.world.tilt + (Math.atan((e.clientY - d.y) / this.focal(s.clientWidth, s.clientHeight)) * 180) / Math.PI));
      d.x = e.clientX;
      d.y = e.clientY;
    });
    s.addEventListener('pointerup', end);
    s.addEventListener('pointercancel', end);
  }
}
