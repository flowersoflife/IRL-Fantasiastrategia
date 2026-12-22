// Efektikerros: ammukset, osumat, taiat ja juhlahetket omalle canvakselleen joukkojen merkkien päälle.
//
// Moottori tuottaa Fx-tapahtumia (visualTypes.ts), näkymä antaa ne tälle joka kuvalla: fxLayer.push(game.fx).
// Jokainen tapahtuma muuttuu muutamaksi hiukkaseksi, jotka elävät alle pari sekuntia. Hiukkaset ovat valmiiksi
// varattuja olioita rengaspuskurissa (ei roskaa kuumassa silmukassa), ja täynnä ollessa vanhin korvataan.
//
// Koot: hiukkasen paikka on maailmassa (metrit), mutta pienet koristeet mitataan "yksiköissä", jotka kasvavat
// zoomin mukana vain maltillisesti (cosmeticScale). Näin osuma näkyy myös zoomilla 15, eikä peitä koko ruutua 19:llä.
// Taikojen koko tulee säteestä r (metrit), mutta niilläkin on vähimmäiskoko pikseleinä.
import L from 'leaflet';
import type { Vec2 } from '../core/geo';
import type { Fx } from './visualTypes';
import { clamp, FIREBALL_FALL, flightTime } from './fxTiming';

export { clamp, FIREBALL_FALL, flightTime };

// ---------- Puhtaat apufunktiot (testataan erikseen) ----------

/** Koristeyksikön koko pikseleinä, kun kartalla on ppm pikseliä metrille. Zoom 15–16 = 2 px, 17 ≈ 2.5 px, 19 ≈ 5.8 px. */
export function cosmeticScale(ppm: number): number {
  return Math.min(6, Math.max(2, 1.4 + 0.65 * ppm));
}

/** Vahinkonumeron fonttikoko pikseleinä koristeyksiköstä k. */
export function damageFontPx(k: number, big = false): number {
  const px = Math.min(18, Math.max(12, 9 + 1.7 * k));
  return big ? Math.round(px * 1.3) : Math.round(px);
}

/** Paraabelikaaren nousu (0..1 → 0..1..0) kohdassa f. Huippu keskellä on 1. */
export const arcLift = (f: number) => 4 * f * (1 - f);

/** Deterministinen näennäissatunnainen 0..1 (salaman siksakit pysyvät paikallaan välähdyksen ajan). */
export function hash01(seed: number, i: number): number {
  const s = Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Rengaspuskuri valmiiksi varatuille olioille. alloc() antaa seuraavan paikan; jos puskuri on täynnä, vanhin
 * korvataan. Kuolleet poistetaan alusta trim()-kutsulla; keskelle jäävät reiät ohitetaan piirrossa.
 */
export class RingPool<T> {
  readonly items: T[];
  head = 0;
  count = 0;
  /** Montako elävää korvattiin, koska puskuri oli täynnä. */
  dropped = 0;
  constructor(readonly cap: number, make: () => T) {
    this.items = Array.from({ length: cap }, make);
  }
  alloc(): T {
    if (this.count === this.cap) {
      this.head = (this.head + 1) % this.cap;
      this.count--;
      this.dropped++;
    }
    const it = this.items[(this.head + this.count) % this.cap];
    this.count++;
    return it;
  }
  /** i:s olio vanhimmasta lukien. */
  at(i: number): T {
    return this.items[(this.head + i) % this.cap];
  }
  trim(dead: (t: T) => boolean): void {
    while (this.count > 0 && dead(this.items[this.head])) {
      this.head = (this.head + 1) % this.cap;
      this.count--;
    }
  }
  clear(): void {
    this.head = 0;
    this.count = 0;
  }
}

/** Kelluva vahinkonumero. Lähekkäiset osumat lasketaan yhteen, ettei 16× taistelu ole numerosotkua. */
export interface DmgNum {
  x: number; y: number; n: number;
  t0: number; life: number;
  /** Viimeisin lisäys (pomppu). */
  bump: number;
  big: boolean;
  label: string;
  alive: boolean;
}

/** Etsii numeron, johon uusi osuma yhdistetään: elossa, nuori (alle window s) ja alle radius metrin päässä. −1 = ei mitään. */
export function findMerge(nums: readonly DmgNum[], x: number, y: number, now: number, radius: number, window: number): number {
  let best = -1, bestD = radius * radius;
  for (let i = 0; i < nums.length; i++) {
    const d = nums[i];
    if (!d.alive || now - d.t0 > window || d.t0 - now > window) continue;
    const dd = (d.x - x) ** 2 + (d.y - y) ** 2;
    if (dd <= bestD) { bestD = dd; best = i; }
  }
  return best;
}

const LABELS: string[] = Array.from({ length: 100 }, (_, i) => `-${i}`);
/** "-n" ilman uutta merkkijonoa tavallisille luvuille. */
export const damageLabel = (n: number) => (n >= 0 && n < 100 ? LABELS[Math.round(n)] : `-${Math.round(n)}`);

// ---------- Hiukkaset ----------

// Muodot
const GLOW = 1, SMOKE = 2, RING = 3, STAR = 4, SHIELD = 5, ARROW = 6, BOLT = 7, BOULDER = 8, ORB = 9, STING = 10,
  LIGHTNING = 11, GLYPH = 12, STREAK = 13, CRACK = 14, SWIRL = 15, FLAG = 16, DEBRIS = 17, PLUS = 18;
// Liput
const F_TWINKLE = 1, F_PULSE = 2, F_FADEIN = 4, F_CONFETTI = 8, F_HOT = 16;
/** Paikka taian mittakaavassa, mutta koko koristeyksiköissä (kipinät taian alueella). */
const F_KSIZE = 32;

class Particle {
  sh = 0; fl = 0;
  t0 = 0; life = 1; last = 0;
  /** Ankkuri ja toinen piste (ammuksen maali) metreinä. */
  ax = 0; ay = 0; bx = 0; by = 0;
  /** Siirtymä ankkurista yksiköissä: ox itään, oy ylös ruudulla, z korkeus. */
  ox = 0; oy = 0; z = 0;
  vx = 0; vy = 0; vz = 0; g = 0; drag = 0;
  size = 1; grow = 0; w = 0; h = 0;
  /** 0 = koristeyksikkö; > 0 = yksikkö on sc metriä (taian säde), kuitenkin vähintään mn pikseliä. */
  sc = 0; mn = 0;
  col = '#fff'; col2 = '#fff';
  a = 1; rot = 0; spin = 0; seed = 0; k = 0;
  label = '';
  dead = true;
}

const isDead = (p: Particle) => p.dead;
const R = (a: number, b: number) => a + Math.random() * (b - a);
const TAU = Math.PI * 2;
const easeOut = (f: number) => 1 - (1 - f) * (1 - f);
/** Pomppu yli ja takaisin (0 → 1.15 → 1). */
const easeBack = (f: number) => { const c = 2.2, x = f - 1; return 1 + (c + 1) * x * x * x + c * x * x; };

// Värit
const FIRE = '#ff7a1a', EMBER = '#ffc145', FLAME = '#ff4a12', SMOKE_DARK = '#3a332d', SMOKE_GREY = '#6e655c',
  DUST = '#a48a62', DUST_LIGHT = '#c4ad84', GOLD = '#ffcc2e', GOLD_LIGHT = '#fff1a0', ICE = '#3cc0ff', STONE = '#b0864c',
  HEAL = '#4ff07a', MAGIC = '#c070ff', SKY = '#8fd0ff', SPARK = '#fff0b0', BLOOD = '#ff4630', STEEL = '#c9d2da', PURPLE = '#a64dff';

const MAX_PARTICLES = 600;
const MAX_NUMS = 48;
/** Yhdistämissäde pikseleinä ja aikaikkuna sekunteina. */
const MERGE_PX = 26, MERGE_S = 0.35;

function rgba(hex: string, a: number): string {
  const v = parseInt(hex.slice(1, 7), 16);
  return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${a})`;
}

/**
 * Efektikerros. Lisää kartalle ja anna sille joka kuvalla uudet tapahtumat:
 *   const fx = new FxLayer((p) => latLngOf(p)).addTo(map);  …  fx.push(game.fx.splice(0));
 * Piirtää vain, kun efektejä on elossa; muuten requestAnimationFrame ei pyöri.
 */
export class FxLayer extends L.Layer {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private raf = 0;
  private zooming = false;
  private w = 0; private hgt = 0; private dpr = 1;
  private readonly pool = new RingPool(MAX_PARTICLES, () => new Particle());
  private readonly nums: DmgNum[] = Array.from({ length: MAX_NUMS }, () => ({ x: 0, y: 0, n: 0, t0: 0, life: 1, bump: 0, big: false, label: '', alive: false }));
  private readonly sprites = new Map<string, HTMLCanvasElement>();
  // Paikallisista metreistä ruudun pikseleihin: s = o + x·ex + y·ey (alle 1 km alueella affiini kuvaus riittää).
  private o0x = 0; private o0y = 0; private exx = 0; private exy = 0; private eyx = 0; private eyy = 0;
  private ppm = 1; private k = 1.6;
  // Saman erän laukausten osumapaikat ja -ajat, jotta osuma näkyy vasta kun ammus perillä.
  private readonly shotX: number[] = []; private readonly shotY: number[] = []; private readonly shotT: number[] = [];
  private readonly pts = new Float32Array(64);
  private readonly tmpV: Vec2 = { x: 0, y: 0 };
  private readonly onVisible = () => { if (!document.hidden) this.kick(); };

  constructor(private readonly toLatLng: (p: Vec2) => L.LatLng) {
    super();
  }

  onAdd(map: L.Map): this {
    const pane = map.getPane('fxPane') ?? map.createPane('fxPane');
    // Merkkien (600) päällä, vihjeiden (650) ja ponnahdusikkunoiden alla.
    pane.style.zIndex = '620';
    pane.style.pointerEvents = 'none';
    const c = document.createElement('canvas');
    c.style.position = 'absolute';
    c.style.left = '0';
    c.style.top = '0';
    c.style.pointerEvents = 'none';
    pane.appendChild(c);
    this.canvas = c;
    try { this.ctx = c.getContext('2d'); } catch { this.ctx = null; }
    map.on('zoomstart', this.onZoomStart, this);
    map.on('zoomend', this.onZoomEnd, this);
    map.on('resize moveend', this.kick, this);
    document.addEventListener('visibilitychange', this.onVisible);
    this.resize();
    return this;
  }

  onRemove(map: L.Map): this {
    map.off('zoomstart', this.onZoomStart, this);
    map.off('zoomend', this.onZoomEnd, this);
    map.off('resize moveend', this.kick, this);
    document.removeEventListener('visibilitychange', this.onVisible);
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.canvas?.remove();
    this.canvas = null;
    this.ctx = null;
    return this;
  }

  /** Elävien hiukkasten määrä (testejä ja suorituskyvyn seurantaa varten). */
  get alive(): number {
    let n = 0;
    for (let i = 0; i < this.pool.count; i++) if (!this.pool.at(i).dead) n++;
    for (const d of this.nums) if (d.alive) n++;
    return n;
  }

  /** Poistaa kaikki efektit (esim. uusi peli). */
  clear(): void {
    for (let i = 0; i < this.pool.count; i++) this.pool.at(i).dead = true;
    this.pool.clear();
    for (const d of this.nums) d.alive = false;
    this.kick();
  }

  /** Uudet tapahtumat tältä kuvalta. Kutsu joka kuvalla (myös tyhjällä taulukolla saa kutsua). */
  push(events: readonly Fx[]): void {
    if (!this.ctx || !this._map || events.length === 0 || document.hidden) return;
    const now = performance.now() / 1000;
    this.updateTransform();
    // Ensin laukaukset: niiden perillemenoaika viivästää samaan kohtaan osuvan osuman.
    this.shotX.length = this.shotY.length = this.shotT.length = 0;
    for (const e of events) {
      if (e.kind !== 'shot' || !e.from || e.weapon === 'melee') continue;
      const t = flightTime(e.weapon, Math.hypot(e.x - e.from.x, e.y - e.from.y));
      if (t > 0) { this.shotX.push(e.x); this.shotY.push(e.y); this.shotT.push(t); }
    }
    for (const e of events) {
      if (!this.visible(e)) continue;
      let delay = 0;
      if (e.kind === 'hit' || e.kind === 'block') {
        for (let i = 0; i < this.shotX.length; i++) {
          if ((this.shotX[i] - e.x) ** 2 + (this.shotY[i] - e.y) ** 2 < 16) { delay = this.shotT[i]; break; }
        }
      }
      this.emit(e, now + delay);
    }
    this.kick();
  }

  // ---------- Kartan tapahtumat ----------

  private onZoomStart(): void {
    this.zooming = true;
    if (this.canvas) this.canvas.style.visibility = 'hidden';
  }

  private onZoomEnd(): void {
    this.zooming = false;
    if (this.canvas) this.canvas.style.visibility = '';
    this.kick();
  }

  private kick(): void {
    if (!this.raf && this._map && this.ctx && !this.zooming) this.raf = requestAnimationFrame(this.frame);
  }

  private resize(): void {
    const map = this._map, c = this.canvas;
    if (!map || !c) return;
    const size = map.getSize();
    // Puhelimella yli 2× tarkkuus maksaa vain akkua.
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (size.x === this.w && size.y === this.hgt && dpr === this.dpr) return;
    this.w = size.x; this.hgt = size.y; this.dpr = dpr;
    c.width = Math.round(size.x * dpr);
    c.height = Math.round(size.y * dpr);
    c.style.width = `${size.x}px`;
    c.style.height = `${size.y}px`;
  }

  private updateTransform(): void {
    const map = this._map, v = this.tmpV;
    v.x = 0; v.y = 0;
    const o = map.latLngToContainerPoint(this.toLatLng(v));
    v.x = 500;
    const ex = map.latLngToContainerPoint(this.toLatLng(v));
    v.x = 0; v.y = 500;
    const ey = map.latLngToContainerPoint(this.toLatLng(v));
    this.o0x = o.x; this.o0y = o.y;
    this.exx = (ex.x - o.x) / 500; this.exy = (ex.y - o.y) / 500;
    this.eyx = (ey.x - o.x) / 500; this.eyy = (ey.y - o.y) / 500;
    this.ppm = Math.hypot(this.exx, this.exy) || 1;
    this.k = cosmeticScale(this.ppm);
  }

  private sx(x: number, y: number): number { return this.o0x + x * this.exx + y * this.eyx; }
  private sy(x: number, y: number): number { return this.o0y + x * this.exy + y * this.eyy; }

  /** Onko tapahtuma (tai laukauksen jompikumpi pää) ruudulla tai lähellä sitä. */
  private visible(e: Fx): boolean {
    const m = 160;
    const inside = (x: number, y: number) => {
      const px = this.sx(x, y), py = this.sy(x, y);
      return px > -m && py > -m && px < this.w + m && py < this.hgt + m;
    };
    if (e.kind === 'elim' || e.kind === 'spell' || e.kind === 'gate' || e.kind === 'roar') {
      const r = (e.r ?? 40) * this.ppm + m;
      const px = this.sx(e.x, e.y), py = this.sy(e.x, e.y);
      return px > -r && py > -r && px < this.w + r && py < this.hgt + r;
    }
    return inside(e.x, e.y) || (!!e.from && inside(e.from.x, e.from.y));
  }

  // ---------- Hiukkasten luonti ----------

  private add(sh: number, t0: number, life: number, x: number, y: number): Particle {
    const p = this.pool.alloc();
    p.sh = sh; p.fl = 0; p.t0 = t0; p.life = life; p.last = t0;
    p.ax = x; p.ay = y; p.bx = x; p.by = y;
    p.ox = 0; p.oy = 0; p.z = 0; p.vx = 0; p.vy = 0; p.vz = 0; p.g = 0; p.drag = 0;
    p.size = 1; p.grow = 0; p.w = 0; p.h = 0; p.sc = 0; p.mn = 0;
    p.col = '#fff'; p.col2 = '#fff'; p.a = 1; p.rot = 0; p.spin = 0; p.seed = Math.random() * 1000; p.k = 0;
    p.label = '';
    p.dead = false;
    return p;
  }

  /** Vähemmän koristehiukkasia, kun puskuri on täyttymässä. */
  private detail(n: number): number {
    const c = this.pool.count;
    const d = c > 480 ? 0.3 : c > 340 ? 0.6 : 1;
    return Math.max(1, Math.round(n * d));
  }

  private glow(t0: number, life: number, x: number, y: number, col: string, size: number): Particle {
    const p = this.add(GLOW, t0, life, x, y);
    p.col = col; p.size = size;
    return p;
  }

  private ring(t0: number, life: number, x: number, y: number, col: string, size: number, grow: number, w: number, a = 1): Particle {
    const p = this.add(RING, t0, life, x, y);
    p.col = col; p.size = size; p.grow = grow; p.w = w; p.a = a;
    return p;
  }

  /** Säteittäin lentävät hiukkaset (kipinät, hiillos). */
  private burst(sh: number, t0: number, n: number, x: number, y: number, col: string, size: number, speed: number, life: number, sc = 0, mn = 0): void {
    for (let i = 0; i < n; i++) {
      const p = this.add(sh, t0, life * R(0.7, 1.2), x, y);
      const a = Math.random() * TAU, s = speed * R(0.5, 1.1);
      p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s; p.drag = 3;
      p.col = col; p.size = size * R(0.7, 1.2); p.sc = sc; p.mn = mn;
    }
  }

  private puff(t0: number, n: number, x: number, y: number, col: string, size: number, spread: number, life: number, sc = 0, mn = 0): void {
    for (let i = 0; i < n; i++) {
      const p = this.add(SMOKE, t0, life * R(0.75, 1.25), x, y);
      const a = Math.random() * TAU, d = Math.random() * spread;
      p.ox = Math.cos(a) * d; p.oy = Math.sin(a) * d;
      p.vx = Math.cos(a) * spread * 1.2; p.vy = Math.sin(a) * spread * 0.8 + spread * 0.6; p.drag = 1.5;
      p.col = col; p.size = size * R(0.7, 1.3); p.grow = size * 1.4; p.a = 0.75; p.sc = sc; p.mn = mn;
      p.fl = F_FADEIN;
    }
  }

  private debris(t0: number, n: number, x: number, y: number, col: string, speed: number, size = 0.45): void {
    for (let i = 0; i < n; i++) {
      const p = this.add(DEBRIS, t0, R(0.6, 0.9), x, y);
      const a = Math.random() * TAU;
      p.vx = Math.cos(a) * speed * R(0.3, 1); p.vy = Math.sin(a) * speed * R(0.2, 0.6);
      p.vz = speed * R(1, 1.8); p.g = speed * 6;
      p.col = col; p.size = size * R(0.6, 1.3); p.rot = Math.random() * TAU; p.spin = R(-12, 12);
    }
  }

  private emit(e: Fx, t: number): void {
    switch (e.kind) {
      case 'hit': return this.hit(e, t);
      case 'block': return this.block(e, t);
      case 'die': return this.die(e, t);
      case 'shot': return this.shot(e, t);
      case 'spell': return this.spell(e, t);
      case 'build': return this.build(e, t);
      case 'level': return this.level(e, t);
      case 'capture': return this.capture(e, t);
      case 'treasure': return this.treasure(e, t);
      case 'elim': return this.elim(e, t);
      case 'horn': return this.horn(e, t);
      case 'gate': return this.gate(e, t);
      case 'roar': return this.roar(e, t);
    }
  }

  private hit(e: Fx, t: number): void {
    const big = !!e.big, s = big ? 1.6 : 1;
    const f = this.glow(t, 0.16, e.x, e.y, SPARK, 2.2 * s); f.grow = 10; f.fl = F_HOT;
    this.glow(t, 0.26, e.x, e.y, BLOOD, 1.7 * s).grow = 3;
    if (e.weapon === 'melee' || e.weapon === undefined) {
      const st = this.add(STAR, t, 0.2, e.x + R(-0.6, 0.6), e.y + R(-0.6, 0.6));
      st.col = '#ffffff'; st.size = 2.4 * s; st.k = 4; st.rot = Math.random() * TAU;
    } else if (e.weapon === 'boulder' || e.weapon === 'fire') {
      this.puff(t, this.detail(2), e.x, e.y, DUST, 1, 1.5, 0.5);
    }
    this.burst(GLOW, t, this.detail(big ? 6 : 3), e.x, e.y, EMBER, 0.45, 16, 0.28);
    if (big) this.debris(t, this.detail(4), e.x, e.y, '#5a4636', 9);
    this.number(e, t);
  }

  private number(e: Fx, t: number): void {
    const n = e.n ?? 1;
    const radius = MERGE_PX / this.ppm;
    let i = findMerge(this.nums, e.x, e.y, t, radius, MERGE_S);
    // Kaikki paikat käytössä (16× taistelu): yhdistetään laajemmalta alueelta mihin tahansa elävään numeroon.
    if (i < 0 && this.nums.every((d) => d.alive)) i = findMerge(this.nums, e.x, e.y, t, radius * 3, 10);
    if (i >= 0) {
      const d = this.nums[i];
      d.n += n; d.label = damageLabel(d.n); d.bump = t; d.big = d.big || !!e.big;
      d.life = Math.min(1.6, d.life + 0.12);
      return;
    }
    let slot = this.nums[0];
    for (const d of this.nums) {
      if (!d.alive) { slot = d; break; }
      if (d.t0 < slot.t0) slot = d;
    }
    slot.x = e.x + R(-0.8, 0.8) / this.ppm; slot.y = e.y; slot.n = n; slot.t0 = t; slot.bump = t;
    slot.life = e.big ? 1.25 : 0.95; slot.big = !!e.big; slot.label = damageLabel(n); slot.alive = true;
  }

  private block(e: Fx, t: number): void {
    const sh = this.add(SHIELD, t, 0.38, e.x, e.y);
    sh.size = 2.1; sh.col = STEEL; sh.vy = 4; sh.drag = 4;
    const st = this.add(STAR, t, 0.16, e.x + R(-0.5, 0.5), e.y + 0.8 / this.k);
    st.col = '#ffffff'; st.size = 1.9; st.k = 4; st.rot = Math.PI / 4;
    this.burst(GLOW, t, this.detail(2), e.x, e.y, '#e8f0ff', 0.35, 14, 0.2);
  }

  private die(e: Fx, t: number): void {
    const big = !!e.big;
    this.puff(t, this.detail(big ? 10 : 6), e.x, e.y, big ? SMOKE_DARK : SMOKE_GREY, big ? 3 : 2, big ? 3 : 1.8, big ? 1.6 : 1);
    this.ring(t, big ? 0.7 : 0.45, e.x, e.y, DUST, 1, big ? 12 : 7, big ? 1 : 0.6, 0.6);
    if (big) {
      const f = this.glow(t, 0.3, e.x, e.y, FIRE, 4); f.grow = 8;
      this.debris(t, this.detail(10), e.x, e.y, '#4d3b2c', 14, 0.6);
      this.puff(t + 0.15, this.detail(4), e.x, e.y, DUST_LIGHT, 2.2, 4, 1.2);
    } else {
      this.puff(t + 0.05, this.detail(2), e.x, e.y, DUST_LIGHT, 1.2, 2.2, 0.7);
    }
  }

  private shot(e: Fx, t: number): void {
    const from = e.from;
    if (!from || e.weapon === 'melee' || !e.weapon) {
      const st = this.add(STAR, t, 0.15, e.x + R(-0.8, 0.8) / this.k, e.y + R(-0.8, 0.8) / this.k);
      st.col = SPARK; st.size = 1.6; st.k = 4; st.rot = Math.random() * TAU;
      return;
    }
    const dist = Math.hypot(e.x - from.x, e.y - from.y);
    const life = flightTime(e.weapon, dist);
    const p = this.add(ARROW, t, life, from.x, from.y);
    p.bx = e.x; p.by = e.y;
    const end = t + life;
    switch (e.weapon) {
      case 'arrow':
        p.h = dist * 0.2; p.mn = 6; p.size = 3.4;
        p.col = e.color ?? '#3a2a1a';
        this.puff(end, 1, e.x, e.y, DUST_LIGHT, 0.6, 0.6, 0.3);
        break;
      case 'bolt':
        p.sh = BOLT; p.h = dist * 0.03; p.mn = 1; p.size = 2.8;
        this.puff(end, 1, e.x, e.y, DUST_LIGHT, 0.7, 0.6, 0.3);
        break;
      case 'boulder': {
        p.sh = BOULDER; p.h = dist * 0.3; p.mn = 22; p.size = 1.7; p.spin = R(4, 8);
        this.ring(end, 0.55, e.x, e.y, '#6e5a3e', 1, 9, 1, 0.9);
        this.puff(end, this.detail(6), e.x, e.y, DUST, 1.8, 2.5, 0.9);
        this.debris(end, this.detail(7), e.x, e.y, '#5d5040', 12, 0.55);
        const f = this.glow(end, 0.14, e.x, e.y, DUST_LIGHT, 3); f.grow = 10;
        break;
      }
      case 'magic':
        p.sh = ORB; p.h = dist * 0.1; p.mn = 3; p.size = 1.4; p.col = MAGIC; p.col2 = '#ffffff';
        this.burst(GLOW, end, this.detail(6), e.x, e.y, MAGIC, 0.55, 18, 0.32);
        this.ring(end, 0.3, e.x, e.y, MAGIC, 0.5, 4, 0.5, 0.9);
        break;
      case 'fire':
        p.sh = ORB; p.h = dist * 0.15; p.mn = 4; p.size = 1.5; p.col = FIRE; p.col2 = GOLD_LIGHT;
        this.burst(GLOW, end, this.detail(6), e.x, e.y, EMBER, 0.5, 15, 0.4);
        this.puff(end, this.detail(2), e.x, e.y, SMOKE_GREY, 1, 1, 0.6);
        break;
      case 'sting':
        p.sh = STING; p.h = 0; p.size = 2;
        break;
    }
  }

  private spell(e: Fx, t: number): void {
    const r = Math.max(4, e.r ?? 20), x = e.x, y = e.y;
    // Taian mittakaava: yksikkö = säde, vähintään 24 px.
    const M = (p: Particle, mn = 24) => { p.sc = r; p.mn = mn; return p; };
    switch (e.spell) {
      case 'fireball': {
        const m = this.add(ORB, t, FIREBALL_FALL, x, y);
        m.z = 60; m.size = 2.2; m.col = FIRE; m.col2 = GOLD_LIGHT; m.mn = 0;
        const b = t + FIREBALL_FALL;
        const f = M(this.glow(b, 0.32, x, y, GOLD_LIGHT, 0.5)); f.grow = 1.6; f.fl = F_HOT;
        M(this.glow(b, 0.55, x, y, FIRE, 0.7)).grow = 0.9;
        M(this.ring(b, 0.5, x, y, FLAME, 0.3, 0.9, 0.1));
        const n = this.detail(Math.round(clamp(r / 2, 10, 22)));
        for (let i = 0; i < n; i++) {
          const p = M(this.add(GLOW, b, R(0.5, 0.95), x, y));
          const a = Math.random() * TAU, s = R(1.2, 2.6);
          p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s; p.drag = 3.5; p.vz = 0;
          p.col = i % 3 === 0 ? FLAME : i % 3 === 1 ? EMBER : FIRE; p.size = R(0.7, 1.2); p.fl = F_KSIZE;
        }
        this.puff(b + 0.1, this.detail(6), x, y, SMOKE_DARK, 0.28, 0.45, 1.3, r, 24);
        break;
      }
      case 'lightning':
      case 'chainLightning': {
        const sky = this.add(LIGHTNING, t, 0.34, x, y);
        sky.h = 75; sky.a = 1; sky.col = SKY; sky.k = 1;
        const f = M(this.glow(t, 0.25, x, y, '#e6f6ff', 0.45)); f.grow = 1; f.fl = F_HOT;
        M(this.ring(t, 0.4, x, y, SKY, 0.15, 0.6, 0.06, 0.9));
        this.burst(GLOW, t, this.detail(5), x, y, '#dff4ff', 0.4, 20, 0.3);
        this.puff(t + 0.08, this.detail(2), x, y, SMOKE_GREY, 1.3, 1.2, 0.8);
        const arcs = e.spell === 'chainLightning' ? 4 : r > 25 ? 1 : 0;
        for (let i = 0; i < arcs; i++) {
          const a = Math.random() * TAU, d = r * R(0.45, 1);
          const tx = x + Math.cos(a) * d, ty = y + Math.sin(a) * d, td = t + 0.06 * (i + 1);
          if (e.spell === 'chainLightning') {
            const l = this.add(LIGHTNING, td, 0.3, x, y);
            l.bx = tx; l.by = ty; l.h = 0; l.col = SKY; l.k = 0;
          } else {
            const l = this.add(LIGHTNING, td, 0.28, tx, ty);
            l.h = 75; l.col = SKY; l.k = 1;
          }
          const g = this.glow(td, 0.2, tx, ty, '#e6f6ff', 2.5); g.grow = 6; g.fl = F_HOT;
        }
        break;
      }
      case 'stoneSkin':
      case 'iceArmor': {
        const ice = e.spell === 'iceArmor', col = ice ? ICE : STONE;
        const g = M(this.ring(t, 1.3, x, y, col, 1, 0, 0.07)); g.fl = F_PULSE | F_FADEIN;
        const g2 = M(this.ring(t + 0.1, 1.15, x, y, ice ? '#ffffff' : '#e8d2a8', 0.9, 0, 0.025)); g2.fl = F_PULSE | F_FADEIN;
        M(this.ring(t, 0.45, x, y, col, 0.2, 0.8, 0.05, 0.7));
        const n = this.detail(12);
        for (let i = 0; i < n; i++) {
          const a = (i / n) * TAU + R(-0.2, 0.2);
          const p = M(this.add(ice ? STAR : GLOW, t + R(0, 0.5), R(0.5, 0.8), x, y));
          p.ox = Math.cos(a) * R(0.8, 1); p.oy = Math.sin(a) * R(0.8, 1); p.vz = 0.35;
          p.col = ice ? '#ffffff' : '#f6e2b4'; p.size = ice ? 1.8 : 0.8; p.k = 6; p.fl = F_TWINKLE | F_KSIZE;
        }
        break;
      }
      case 'haste': {
        const a = Math.random() * TAU, ca = Math.cos(a), sa = Math.sin(a);
        const n = this.detail(12);
        for (let i = 0; i < n; i++) {
          const p = M(this.add(STREAK, t + R(0, 0.35), R(0.35, 0.55), x, y));
          const d = Math.sqrt(Math.random()) * 0.95, b = Math.random() * TAU;
          p.ox = Math.cos(b) * d - ca * 0.5; p.oy = Math.sin(b) * d - sa * 0.5;
          const s = R(1.8, 2.6);
          p.vx = ca * s; p.vy = sa * s; p.size = R(0.25, 0.45); p.col = '#ffffff'; p.w = R(1.2, 2.2); p.a = 0.9;
        }
        M(this.ring(t, 0.6, x, y, '#e8fbff', 0.3, 0.8, 0.03, 0.6));
        break;
      }
      case 'heal': {
        M(this.ring(t, 0.9, x, y, HEAL, 0.25, 0.85, 0.07, 0.9)).fl = F_FADEIN;
        M(this.glow(t, 0.8, x, y, HEAL, 0.5)).a = 0.5;
        const n = this.detail(12);
        for (let i = 0; i < n; i++) {
          const p = M(this.add(i % 2 ? PLUS : GLOW, t + R(0, 0.45), R(0.7, 1.1), x, y));
          const d = Math.sqrt(Math.random()) * 0.9, b = Math.random() * TAU;
          p.ox = Math.cos(b) * d; p.oy = Math.sin(b) * d; p.vz = R(0.45, 0.8);
          p.col = i % 2 ? HEAL : '#c8ffd2'; p.col2 = '#155c2a'; p.size = i % 2 ? 4 : 1.1; p.fl = F_FADEIN | F_TWINKLE | F_KSIZE;
        }
        break;
      }
      case 'summon': {
        const c = M(this.add(CRACK, t, 1.5, x, y)); c.size = 0.75; c.k = 7; c.col = '#24130c'; c.col2 = PURPLE; c.rot = Math.random() * TAU;
        const p = M(this.ring(t, 1.3, x, y, PURPLE, 0.45, 0.25, 0.09)); p.fl = F_PULSE | F_FADEIN;
        M(this.glow(t, 0.9, x, y, PURPLE, 0.5)).fl = F_FADEIN;
        const n = this.detail(10);
        for (let i = 0; i < n; i++) {
          const q = M(this.add(GLOW, t + R(0.1, 0.6), R(0.6, 0.9), x, y));
          const d = Math.random() * 0.45, b = Math.random() * TAU;
          q.ox = Math.cos(b) * d; q.oy = Math.sin(b) * d; q.vz = R(0.5, 0.9); q.col = '#c78cff'; q.size = 0.7; q.fl = F_TWINKLE | F_KSIZE;
        }
        this.puff(t, this.detail(4), x, y, '#3d2a4d', 0.25, 0.35, 1.2, r, 24);
        break;
      }
      case 'stormWall': {
        const n = this.detail(18);
        for (let i = 0; i < n; i++) {
          const p = M(this.add(SWIRL, t + R(0, 0.2), R(1.5, 2), x, y));
          p.size = R(0.82, 1.05); p.rot = (i / n) * TAU; p.spin = R(1.8, 2.6); p.w = R(0.16, 0.26);
          p.col = i % 2 ? '#5b6878' : '#8a98a8'; p.a = 0.8;
        }
        M(this.ring(t, 1.6, x, y, '#5b6878', 1, 0, 0.04, 0.5)).fl = F_FADEIN;
        for (let i = 0; i < 2; i++) {
          const a = Math.random() * TAU, tx = x + Math.cos(a) * r * 0.9, ty = y + Math.sin(a) * r * 0.9;
          const l = this.add(LIGHTNING, t + 0.3 + i * 0.5, 0.22, tx, ty);
          l.h = 40; l.col = SKY; l.k = 1;
        }
        break;
      }
      case 'flamingArrows': {
        const g = M(this.ring(t, 1, x, y, FIRE, 0.6, 0.3, 0.09)); g.fl = F_PULSE | F_FADEIN;
        M(this.glow(t, 0.7, x, y, FIRE, 0.5)).a = 0.45;
        const n = this.detail(12);
        for (let i = 0; i < n; i++) {
          const p = M(this.add(GLOW, t + R(0, 0.4), R(0.5, 0.8), x, y));
          const d = Math.sqrt(Math.random()) * 0.8, b = Math.random() * TAU;
          p.ox = Math.cos(b) * d; p.oy = Math.sin(b) * d; p.vz = R(0.5, 0.9);
          p.col = i % 2 ? FIRE : FLAME; p.size = 1.2; p.fl = F_TWINKLE | F_KSIZE;
        }
        break;
      }
      default: {
        const col = e.color ?? MAGIC;
        M(this.ring(t, 0.7, x, y, col, 0.2, 0.85, 0.06, 0.9));
        M(this.glow(t, 0.4, x, y, col, 0.4)).grow = 0.4;
        const n = this.detail(10);
        for (let i = 0; i < n; i++) {
          const p = M(this.add(GLOW, t + R(0, 0.3), R(0.5, 0.8), x, y));
          const d = Math.sqrt(Math.random()) * 0.85, b = Math.random() * TAU;
          p.ox = Math.cos(b) * d; p.oy = Math.sin(b) * d; p.vz = R(0.3, 0.6);
          p.col = '#d9b0ff'; p.size = 0.7; p.fl = F_TWINKLE | F_KSIZE;
        }
      }
    }
  }

  private build(e: Fx, t: number): void {
    this.puff(t, this.detail(7), e.x, e.y, DUST, 2.4, 3.2, 1.1);
    // Kolme vasaraniskua 0.2 s välein (sama tahti kuin äänessä).
    for (let i = 0; i < 3; i++) {
      const tt = t + i * 0.2, dx = R(-1.5, 1.5), dy = R(-1, 1);
      const st = this.add(STAR, tt, 0.17, e.x, e.y);
      st.ox = dx; st.oy = dy; st.col = GOLD; st.size = 3; st.k = 6; st.rot = Math.random();
      for (let j = 0; j < this.detail(2); j++) {
        const p = this.add(GLOW, tt, 0.3, e.x, e.y);
        p.ox = dx; p.oy = dy; p.vx = R(-16, 16); p.vy = R(6, 18); p.drag = 3; p.col = EMBER; p.size = 0.5;
      }
    }
    this.debris(t, this.detail(5), e.x, e.y, '#8b5a2b', 10, 0.6);
    const g = this.add(GLYPH, t, 0.75, e.x, e.y);
    g.label = '🔨'; g.size = 5.5; g.oy = 3; g.vz = 3; g.spin = 0.5;
  }

  private level(e: Fx, t: number): void {
    const st = this.add(STAR, t, 0.65, e.x, e.y);
    st.col = GOLD; st.size = 9; st.k = 8; st.rot = Math.random();
    const f = this.glow(t, 0.45, e.x, e.y, GOLD_LIGHT, 4); f.grow = 12; f.fl = F_HOT;
    this.ring(t, 0.8, e.x, e.y, GOLD, 1, 18, 1.4);
    this.ring(t + 0.12, 0.7, e.x, e.y, GOLD_LIGHT, 1, 13, 0.7, 0.8);
    this.burst(GLOW, t, this.detail(16), e.x, e.y, GOLD, 0.8, 30, 0.9);
    const g = this.add(GLYPH, t + 0.05, 1.4, e.x, e.y);
    g.label = '⭐'; g.size = 7; g.vz = 12; g.drag = 1.2; g.oy = 3;
  }

  private capture(e: Fx, t: number): void {
    const col = e.color ?? '#ffffff';
    const fl = this.add(FLAG, t, 1.5, e.x, e.y);
    fl.col = col; fl.size = 7;
    this.ring(t, 0.75, e.x, e.y, col, 1, 16, 1.6);
    this.ring(t + 0.14, 0.65, e.x, e.y, '#ffffff', 1, 12, 0.8, 0.85);
    for (let i = 0; i < this.detail(12); i++) {
      const p = this.add(DEBRIS, t, R(0.8, 1.2), e.x, e.y);
      const a = Math.random() * TAU;
      p.vx = Math.cos(a) * R(4, 12); p.vy = Math.sin(a) * R(2, 6); p.vz = R(14, 22); p.g = 40; p.drag = 1.2;
      p.col = i % 3 ? col : '#ffffff'; p.size = R(0.6, 0.9); p.rot = Math.random() * TAU; p.spin = R(-14, 14); p.fl = F_CONFETTI;
    }
  }

  private treasure(e: Fx, t: number): void {
    for (let i = 0; i < this.detail(16); i++) {
      const p = this.add(i % 3 === 0 ? STAR : GLOW, t + R(0, 0.4), R(0.7, 1.2), e.x, e.y);
      const a = Math.random() * TAU, d = Math.sqrt(Math.random()) * 5;
      p.ox = Math.cos(a) * d; p.oy = Math.sin(a) * d * 0.7; p.vz = R(3, 7); p.drag = 0.8;
      p.col = i % 2 ? GOLD : GOLD_LIGHT; p.size = i % 3 === 0 ? 2.4 : 0.9; p.k = 4; p.fl = F_TWINKLE;
    }
    const f = this.glow(t, 0.5, e.x, e.y, GOLD, 3.5); f.grow = 5; f.fl = F_HOT;
    const g = this.add(GLYPH, t + 0.05, 1.2, e.x, e.y);
    g.label = '💰'; g.size = 6; g.oy = 2; g.vz = 8; g.drag = 1.4;
    this.ring(t, 0.65, e.x, e.y, GOLD, 1, 9, 0.8, 0.85);
  }

  private elim(e: Fx, t: number): void {
    const col = e.color ?? '#ffffff', r = Math.max(40, e.r ?? 50), x = e.x, y = e.y;
    const M = (p: Particle) => { p.sc = r; p.mn = 70; return p; };
    const f = M(this.glow(t, 0.45, x, y, col, 0.3)); f.grow = 1.4;
    M(this.glow(t, 0.25, x, y, '#ffffff', 0.2)).grow = 1;
    M(this.ring(t, 1.1, x, y, col, 0.15, 1.5, 0.1));
    M(this.ring(t + 0.15, 1.0, x, y, '#ffffff', 0.1, 1.2, 0.035, 0.9));
    M(this.ring(t + 0.3, 1.0, x, y, col, 0.1, 0.9, 0.05, 0.7));
    const n = this.detail(22);
    for (let i = 0; i < n; i++) {
      const p = M(this.add(SMOKE, t + R(0, 0.12), R(1.6, 2.3), x, y));
      const a = (i / n) * TAU + R(-0.15, 0.15);
      p.ox = Math.cos(a) * 0.15; p.oy = Math.sin(a) * 0.15;
      const s = R(0.9, 1.3);
      p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s; p.drag = 1.6;
      p.col = i % 3 ? SMOKE_DARK : '#1c1814'; p.size = R(0.16, 0.24); p.grow = 0.25; p.a = 0.85; p.fl = F_FADEIN;
    }
    this.puff(t + 0.1, this.detail(5), x, y, '#1c1814', 0.3, 0.2, 2.2, r, 70);
    this.debris(t, this.detail(10), x, y, '#3b2f25', 16, 0.6);
  }

  private horn(e: Fx, t: number): void {
    const col = e.color ?? '#ffffff';
    for (let i = 0; i < 3; i++) this.ring(t + i * 0.28, 1.2, e.x, e.y, col, 2, 16, 0.55, 0.5);
  }

  /** Portaali repeää auki: violetti välähdys ja pyörre. */
  private gate(e: Fx, t: number): void {
    const r = Math.max(10, e.r ?? 18), M = (p: Particle) => { p.sc = r; p.mn = 30; return p; };
    M(this.glow(t, 0.6, e.x, e.y, PURPLE, 0.4)).grow = 1.4;
    M(this.ring(t, 0.9, e.x, e.y, PURPLE, 0.2, 1.6, 0.1));
    for (let i = 0; i < 10; i++) {
      const p = M(this.add(SWIRL, t + R(0, 0.3), R(1.2, 1.8), e.x, e.y));
      p.size = R(0.6, 1); p.rot = (i / 10) * TAU; p.spin = R(3, 5); p.w = R(0.14, 0.22); p.col = i % 2 ? PURPLE : '#e9b6ff'; p.a = 0.85;
    }
  }

  /** Pomon karjaisu: paineaaltoja, joita ei voi olla huomaamatta. */
  private roar(e: Fx, t: number): void {
    const r = Math.max(20, e.r ?? 40), M = (p: Particle) => { p.sc = r; p.mn = 60; return p; };
    M(this.glow(t, 0.5, e.x, e.y, e.color ?? PURPLE, 0.4)).grow = 1.2;
    for (let i = 0; i < 4; i++) M(this.ring(t + i * 0.22, 1.1, e.x, e.y, i % 2 ? '#ffffff' : FLAME, 0.15, 1.7, 0.07, 0.8));
    this.puff(t, this.detail(8), e.x, e.y, SMOKE_DARK, 0.25, 0.4, 1.8, r, 60);
  }

  // ---------- Piirto ----------

  private readonly frame = (): void => {
    this.raf = 0;
    const map = this._map, ctx = this.ctx, c = this.canvas;
    if (!map || !ctx || !c || this.zooming || document.hidden) return;
    const now = performance.now() / 1000;
    this.resize();
    this.updateTransform();
    // Kangas pysyy näkymän vasemmassa yläkulmassa, vaikka karttaa vedetään.
    L.DomUtil.setPosition(c, map.containerPointToLayerPoint([0, 0]));
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    let alive = 0;
    const pool = this.pool;
    for (let i = 0; i < pool.count; i++) {
      const p = pool.at(i);
      if (p.dead) continue;
      const age = now - p.t0;
      if (age >= p.life) { p.dead = true; continue; }
      alive++;
      if (age < 0) continue;
      this.step(p, Math.min(0.05, now - p.last));
      p.last = now;
      this.draw(ctx, p, age, age / p.life);
    }
    pool.trim(isDead);
    alive += this.drawNumbers(ctx, now);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    if (alive > 0) this.raf = requestAnimationFrame(this.frame);
    else ctx.clearRect(0, 0, this.w, this.hgt);
  };

  private step(p: Particle, dt: number): void {
    if (dt <= 0) return;
    if (p.drag) { const d = Math.max(0, 1 - p.drag * dt); p.vx *= d; p.vy *= d; if (!p.g) p.vz *= d; }
    p.ox += p.vx * dt; p.oy += p.vy * dt;
    if (p.g) {
      p.vz -= p.g * dt;
      p.z += p.vz * dt;
      if (p.z < 0) { p.z = 0; p.vz = 0; p.vx = 0; p.vy = 0; }
    } else p.z += p.vz * dt;
  }

  /** Yksikön koko pikseleinä tälle hiukkaselle. */
  private unit(p: Particle): number {
    return p.sc > 0 ? Math.max(p.sc * this.ppm, p.mn) : this.k;
  }

  private sprite(kind: 'g' | 's', col: string): HTMLCanvasElement {
    const key = kind + col;
    let s = this.sprites.get(key);
    if (s) return s;
    s = document.createElement('canvas');
    s.width = s.height = 64;
    const c = s.getContext('2d');
    if (c) {
      const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
      if (kind === 'g') {
        g.addColorStop(0, rgba(col, 1));
        g.addColorStop(0.3, rgba(col, 0.8));
        g.addColorStop(0.65, rgba(col, 0.22));
        g.addColorStop(1, rgba(col, 0));
      } else {
        g.addColorStop(0, rgba(col, 0.9));
        g.addColorStop(0.5, rgba(col, 0.65));
        g.addColorStop(1, rgba(col, 0));
      }
      c.fillStyle = g;
      c.fillRect(0, 0, 64, 64);
    }
    this.sprites.set(key, s);
    return s;
  }

  private blit(ctx: CanvasRenderingContext2D, kind: 'g' | 's', col: string, x: number, y: number, r: number): void {
    if (r < 0.3) return;
    ctx.drawImage(this.sprite(kind, col), x - r, y - r, r * 2, r * 2);
  }

  private draw(ctx: CanvasRenderingContext2D, p: Particle, age: number, f: number): void {
    const u = this.unit(p);
    const su = p.fl & F_KSIZE ? this.k : u;
    const x = this.sx(p.ax, p.ay) + p.ox * u;
    const y = this.sy(p.ax, p.ay) - (p.oy + p.z) * u;
    let a = p.a;
    if (p.fl & F_FADEIN) a *= Math.min(1, f * 6);
    if (p.fl & F_TWINKLE) a *= 0.55 + 0.45 * Math.sin(p.seed + age * 28);
    if (p.fl & F_PULSE) a *= 0.65 + 0.35 * Math.sin(p.seed + age * 14);
    switch (p.sh) {
      case GLOW: {
        const r = Math.max(1.5, (p.size + p.grow * easeOut(f)) * su);
        ctx.globalAlpha = a * (1 - f * f);
        this.blit(ctx, 'g', p.col, x, y, r);
        if (p.fl & F_HOT) this.blit(ctx, 'g', '#ffffff', x, y, r * 0.5);
        break;
      }
      case SMOKE: {
        const r = Math.max(2.5, (p.size + p.grow * f) * su);
        ctx.globalAlpha = a * (1 - f) * (1 - f * 0.5);
        this.blit(ctx, 's', p.col, x, y, r);
        break;
      }
      case RING: {
        const r = Math.max(1.5, (p.size + p.grow * easeOut(f)) * u);
        const lw = Math.max(1, p.w * u * (p.grow ? 1 - f * 0.7 : 1));
        ctx.globalAlpha = a * (p.grow ? 1 - f : Math.min(1, (1 - f) * 3));
        ctx.lineWidth = lw + 2;
        ctx.strokeStyle = 'rgba(20,14,8,0.22)';
        ctx.beginPath();
        ctx.arc(x, y, r, 0, TAU);
        ctx.stroke();
        ctx.lineWidth = lw;
        ctx.strokeStyle = p.col;
        ctx.stroke();
        break;
      }
      case STAR: {
        const pop = f < 0.3 ? easeOut(f / 0.3) : 1 - (f - 0.3) * 0.5;
        const L0 = Math.max(4, p.size * su) * pop;
        ctx.globalAlpha = a * (f < 0.5 ? 1 : (1 - f) * 2);
        ctx.lineCap = 'round';
        const n = p.k || 4;
        for (let pass = 0; pass < 2; pass++) {
          ctx.strokeStyle = pass ? p.col : 'rgba(30,20,10,0.45)';
          ctx.lineWidth = Math.max(1.3, L0 * 0.16) + (pass ? 0 : 2);
          ctx.beginPath();
          for (let j = 0; j < n; j++) {
            const ang = p.rot + (j / n) * TAU, len = j % 2 ? L0 * 0.6 : L0;
            ctx.moveTo(x + Math.cos(ang) * L0 * 0.15, y + Math.sin(ang) * L0 * 0.15);
            ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
          }
          ctx.stroke();
        }
        this.blit(ctx, 'g', '#ffffff', x, y, L0 * 0.45);
        break;
      }
      case SHIELD: {
        const s = Math.max(6, p.size * u) * (f < 0.25 ? easeBack(f / 0.25) : 1);
        ctx.globalAlpha = a * (f < 0.6 ? 1 : (1 - f) / 0.4);
        ctx.beginPath();
        ctx.moveTo(x - s * 0.5, y - s * 0.55);
        ctx.lineTo(x + s * 0.5, y - s * 0.55);
        ctx.quadraticCurveTo(x + s * 0.5, y + s * 0.25, x, y + s * 0.6);
        ctx.quadraticCurveTo(x - s * 0.5, y + s * 0.25, x - s * 0.5, y - s * 0.55);
        ctx.closePath();
        ctx.fillStyle = p.col;
        ctx.fill();
        ctx.lineWidth = Math.max(1, s * 0.12);
        ctx.strokeStyle = '#2f353b';
        ctx.stroke();
        ctx.lineWidth = Math.max(1, s * 0.08);
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.beginPath();
        ctx.moveTo(x - s * 0.25, y - s * 0.35);
        ctx.lineTo(x - s * 0.25, y + s * 0.15);
        ctx.stroke();
        break;
      }
      case ARROW:
      case BOLT:
      case STING:
        this.drawMissile(ctx, p, f, a);
        break;
      case BOULDER:
        this.drawBoulder(ctx, p, age, f, a);
        break;
      case ORB:
        this.drawOrb(ctx, p, age, a);
        break;
      case LIGHTNING:
        this.drawLightning(ctx, p, age, f, a, x, y);
        break;
      case GLYPH: {
        const s = Math.max(14, p.size * u) / 32 * (f < 0.2 ? easeBack(f / 0.2) : 1);
        ctx.globalAlpha = a * (f < 0.6 ? 1 : (1 - f) / 0.4);
        // spin = heilunnan kulma (vasara iskee 0.2 s tahdissa).
        const ang = p.spin ? Math.sin(age * TAU * 5) * p.spin : 0, ca = Math.cos(ang) * s, sa = Math.sin(ang) * s;
        ctx.setTransform(this.dpr * ca, this.dpr * sa, -this.dpr * sa, this.dpr * ca, this.dpr * x, this.dpr * y);
        ctx.font = '32px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(p.label, 0, 0);
        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        break;
      }
      case STREAK: {
        const sp = Math.hypot(p.vx, p.vy) || 1;
        const len = p.size * u;
        ctx.globalAlpha = a * Math.sin(Math.PI * f);
        const lw = p.w * Math.max(1, this.k / 2.5);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - (p.vx / sp) * len, y + (p.vy / sp) * len);
        ctx.lineWidth = lw + 2.5;
        ctx.strokeStyle = 'rgba(40,90,120,0.45)';
        ctx.stroke();
        ctx.lineWidth = lw;
        ctx.strokeStyle = p.col;
        ctx.stroke();
        break;
      }
      case CRACK:
        this.drawCrack(ctx, p, f, a, x, y, u);
        break;
      case SWIRL: {
        const ang = p.rot + p.spin * age;
        const rr = p.size * u;
        const px = x + Math.cos(ang) * rr, py = y - Math.sin(ang) * rr;
        ctx.globalAlpha = a * Math.sin(Math.PI * f);
        this.blit(ctx, 's', p.col, px, py, Math.max(4, p.w * u));
        // Tuulen kaari blobin perässä näyttää pyörteen suunnan.
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = 'rgba(235,242,250,0.8)';
        ctx.beginPath();
        ctx.arc(x, y, rr * 1.04, -ang, -ang + 0.55);
        ctx.stroke();
        break;
      }
      case FLAG:
        this.drawFlag(ctx, p, age, f, a, x, y, u);
        break;
      case DEBRIS: {
        const s = Math.max(2, p.size * u);
        ctx.globalAlpha = a * (f < 0.7 ? 1 : (1 - f) / 0.3);
        ctx.fillStyle = p.col;
        if (p.fl & F_CONFETTI) {
          const wv = s * Math.abs(Math.cos(p.rot + p.spin * age));
          ctx.fillRect(x - wv / 2, y - s / 2, Math.max(0.8, wv), s);
        } else {
          ctx.fillRect(x - s / 2, y - s / 2, s, s);
        }
        break;
      }
      case PLUS: {
        const s = Math.max(5, p.size * su);
        ctx.globalAlpha = a * (1 - f * f);
        ctx.lineCap = 'butt';
        for (let pass = 0; pass < 2; pass++) {
          ctx.strokeStyle = pass ? p.col : p.col2;
          ctx.lineWidth = s * 0.34 + (pass ? 0 : 2);
          ctx.beginPath();
          ctx.moveTo(x - s / 2, y); ctx.lineTo(x + s / 2, y);
          ctx.moveTo(x, y - s / 2); ctx.lineTo(x, y + s / 2);
          ctx.stroke();
        }
        break;
      }
    }
  }

  /** Ammuksen paikka ruudulla kohdassa f: suora viiva maassa + kaaren nousu ylöspäin. */
  private missilePos(p: Particle, f: number, out: Float32Array, i: number): void {
    const gx = p.ax + (p.bx - p.ax) * f, gy = p.ay + (p.by - p.ay) * f;
    const lift = Math.max(p.h * this.ppm, p.h > 0 ? p.mn : 0) * arcLift(f) + (p.z > 0 ? p.z * this.k * (1 - f) * (1 - f) : 0);
    out[i] = this.sx(gx, gy);
    out[i + 1] = this.sy(gx, gy) - lift;
  }

  private drawMissile(ctx: CanvasRenderingContext2D, p: Particle, f: number, a: number): void {
    const P = this.pts;
    this.missilePos(p, f, P, 0);
    this.missilePos(p, Math.max(0, f - 0.04), P, 2);
    let dx = P[0] - P[2], dy = P[1] - P[3];
    const d = Math.hypot(dx, dy);
    if (d < 1e-3) { dx = this.sx(p.bx, p.by) - this.sx(p.ax, p.ay); dy = this.sy(p.bx, p.by) - this.sy(p.ax, p.ay); }
    const dl = Math.hypot(dx, dy) || 1;
    dx /= dl; dy /= dl;
    const x = P[0], y = P[1];
    ctx.globalAlpha = a * Math.min(1, (1 - f) * 8);
    ctx.lineCap = 'round';
    if (p.sh === STING) {
      const L0 = Math.max(6, p.size * this.k);
      ctx.strokeStyle = '#ffd400';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x - dx * L0, y - dy * L0);
      for (let j = 1; j <= 3; j++) {
        const t = 1 - j / 3, s = j % 2 ? 2 : -2;
        ctx.lineTo(x - dx * L0 * t - dy * s, y - dy * L0 * t + dx * s);
      }
      ctx.stroke();
      ctx.fillStyle = '#1a1405';
      ctx.fillRect(x - 1.2, y - 1.2, 2.4, 2.4);
      return;
    }
    const L0 = Math.max(p.sh === BOLT ? 8 : 10, p.size * this.k);
    const tx = x - dx * L0, ty = y - dy * L0;
    // Liike-viiru taakse, jotta nopea ammus erottuu.
    ctx.strokeStyle = 'rgba(255,255,240,0.5)';
    ctx.lineWidth = p.sh === BOLT ? 3 : 2;
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(x - dx * L0 * 2.2, y - dy * L0 * 2.2);
    ctx.stroke();
    // Varsi: vaalea reunus ja tumma ydin, näkyy sekä vaalealla että tummalla pohjalla.
    ctx.strokeStyle = 'rgba(255,248,225,0.9)';
    ctx.lineWidth = p.sh === BOLT ? 4 : 3.2;
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.strokeStyle = p.sh === BOLT ? '#2a2018' : '#3a2a1a';
    ctx.lineWidth = p.sh === BOLT ? 2.2 : 1.4;
    ctx.stroke();
    // Kärki
    const hs = p.sh === BOLT ? 3.2 : 3.6;
    ctx.fillStyle = '#20262c';
    ctx.beginPath();
    ctx.moveTo(x + dx * hs, y + dy * hs);
    ctx.lineTo(x - dy * hs * 0.6, y + dx * hs * 0.6);
    ctx.lineTo(x + dy * hs * 0.6, y - dx * hs * 0.6);
    ctx.closePath();
    ctx.fill();
    if (p.sh === ARROW) {
      // Sulat (valtakunnan väri, jos annettu)
      ctx.strokeStyle = p.col === '#3a2a1a' ? '#f4efe4' : p.col;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(tx + dx * 2.5, ty + dy * 2.5);
      ctx.lineTo(tx - dy * 2.4 - dx, ty + dx * 2.4 - dy);
      ctx.moveTo(tx + dx * 2.5, ty + dy * 2.5);
      ctx.lineTo(tx + dy * 2.4 - dx, ty - dx * 2.4 - dy);
      ctx.stroke();
    }
  }

  private drawBoulder(ctx: CanvasRenderingContext2D, p: Particle, age: number, f: number, a: number): void {
    const gx = p.ax + (p.bx - p.ax) * f, gy = p.ay + (p.by - p.ay) * f;
    const sx = this.sx(gx, gy), sy = this.sy(gx, gy);
    const lift01 = arcLift(f);
    const lift = Math.max(p.h * this.ppm, p.mn) * lift01;
    const r = Math.max(4.5, p.size * this.k);
    // Varjo maassa: pienenee ja haalenee korkeuden mukaan.
    ctx.globalAlpha = a * (0.55 - 0.25 * lift01);
    ctx.fillStyle = '#1a140e';
    ctx.beginPath();
    ctx.ellipse(sx, sy, r * (1.1 - 0.35 * lift01), r * (0.55 - 0.2 * lift01), 0, 0, TAU);
    ctx.fill();
    const x = sx, y = sy - lift;
    ctx.globalAlpha = a;
    ctx.fillStyle = '#7b6c5a';
    ctx.strokeStyle = '#2b231c';
    ctx.lineWidth = Math.max(1, r * 0.25);
    ctx.beginPath();
    // Hieman kulmikas kivi, joka pyörii.
    for (let j = 0; j < 7; j++) {
      const ang = p.rot + p.spin * age + (j / 7) * TAU, rr = r * (0.82 + 0.18 * hash01(p.seed, j));
      if (j === 0) ctx.moveTo(x + Math.cos(ang) * rr, y + Math.sin(ang) * rr);
      else ctx.lineTo(x + Math.cos(ang) * rr, y + Math.sin(ang) * rr);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,240,215,0.55)';
    ctx.beginPath();
    ctx.arc(x - r * 0.3, y - r * 0.3, r * 0.3, 0, TAU);
    ctx.fill();
  }

  private drawOrb(ctx: CanvasRenderingContext2D, p: Particle, age: number, a: number): void {
    const P = this.pts;
    const r = Math.max(p.z > 0 ? 6 : 4, p.size * this.k);
    // Häntä: ensin kapeneva viiva, sitten vanhemmat paikat pienempinä ja haaleampina.
    ctx.lineCap = 'round';
    ctx.strokeStyle = p.col;
    for (let j = 10; j > 0; j--) {
      const f0 = (age - j * 0.018) / p.life, f1 = (age - (j - 1) * 0.018) / p.life;
      if (f1 < 0) continue;
      this.missilePos(p, Math.max(0, f0), P, 0);
      this.missilePos(p, Math.min(1, f1), P, 2);
      ctx.globalAlpha = a * 0.55 * (1 - j / 11);
      ctx.lineWidth = r * (1.3 - j * 0.1);
      ctx.beginPath();
      ctx.moveTo(P[0], P[1]);
      ctx.lineTo(P[2], P[3]);
      ctx.stroke();
    }
    for (let j = 10; j >= 0; j -= 2) {
      const ft = (age - j * 0.018) / p.life;
      if (ft < 0) continue;
      this.missilePos(p, Math.min(1, ft), P, 0);
      ctx.globalAlpha = a * (1 - j / 11) * 0.85;
      this.blit(ctx, 'g', p.col, P[0], P[1], r * (1.5 - j * 0.11));
    }
    this.missilePos(p, age / p.life, P, 0);
    ctx.globalAlpha = a;
    this.blit(ctx, 'g', p.col2, P[0], P[1], r * 0.9);
    this.blit(ctx, 'g', '#ffffff', P[0], P[1], r * 0.45);
  }

  private drawLightning(ctx: CanvasRenderingContext2D, p: Particle, age: number, f: number, a: number, x: number, y: number): void {
    const P = this.pts;
    // Taivaalta (k = 1) tai maata pitkin pisteestä toiseen (k = 0).
    let x0: number, y0: number, x1: number, y1: number;
    if (p.k === 1) {
      const H = Math.max(p.h * 1.5, p.h * this.k);
      x1 = x; y1 = y;
      x0 = x + (hash01(p.seed, 7) - 0.5) * H * 0.5; y0 = y - H;
    } else {
      x0 = x; y0 = y;
      x1 = this.sx(p.bx, p.by); y1 = this.sy(p.bx, p.by);
    }
    const seed = p.seed + Math.floor(age / 0.06);
    const n = 10, dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    for (let i = 0; i <= n; i++) {
      const t = i / n, off = i === 0 || i === n ? 0 : (hash01(seed, i) - 0.5) * len * 0.22;
      P[i * 2] = x0 + dx * t + nx * off;
      P[i * 2 + 1] = y0 + dy * t + ny * off;
    }
    // Haara keskeltä
    const bi = 4, bl = len * 0.3;
    const ba = Math.atan2(dy, dx) + (hash01(seed, 31) > 0.5 ? 0.6 : -0.6);
    const flick = f < 0.2 ? 1 : hash01(seed, 99) > 0.35 ? 1 - f : 0.25;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let pass = 0; pass < 3; pass++) {
      ctx.globalAlpha = a * flick * (pass === 0 ? 0.45 : pass === 1 ? 0.9 : 1);
      ctx.strokeStyle = pass === 0 ? '#2f63e0' : pass === 1 ? p.col : '#ffffff';
      ctx.lineWidth = pass === 0 ? 8 : pass === 1 ? 4.2 : 1.8;
      ctx.beginPath();
      ctx.moveTo(P[0], P[1]);
      for (let i = 1; i <= n; i++) ctx.lineTo(P[i * 2], P[i * 2 + 1]);
      ctx.moveTo(P[bi * 2], P[bi * 2 + 1]);
      let bx = P[bi * 2], by = P[bi * 2 + 1];
      for (let j = 1; j <= 3; j++) {
        const jit = (hash01(seed, 40 + j) - 0.5) * 0.9;
        bx += Math.cos(ba + jit) * bl / 3; by += Math.sin(ba + jit) * bl / 3;
        ctx.lineTo(bx, by);
      }
      ctx.stroke();
    }
    ctx.lineJoin = 'miter';
  }

  private drawCrack(ctx: CanvasRenderingContext2D, p: Particle, f: number, a: number, x: number, y: number, u: number): void {
    const g = easeOut(Math.min(1, f / 0.3));
    ctx.globalAlpha = a * (f < 0.7 ? 1 : (1 - f) / 0.3);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let pass = 0; pass < 2; pass++) {
      ctx.strokeStyle = pass ? p.col : p.col2;
      ctx.lineWidth = pass ? 2 : 6;
      if (!pass) ctx.globalAlpha = a * 0.6 * (f < 0.7 ? 1 : (1 - f) / 0.3);
      else ctx.globalAlpha = a * (f < 0.7 ? 1 : (1 - f) / 0.3);
      ctx.beginPath();
      for (let j = 0; j < p.k; j++) {
        const ang = p.rot + (j / p.k) * TAU + (hash01(p.seed, j) - 0.5) * 0.5;
        const len = p.size * u * g * (0.6 + 0.4 * hash01(p.seed, j + 20));
        let cx = x, cy = y;
        ctx.moveTo(cx, cy);
        for (let s = 1; s <= 4; s++) {
          const jit = (hash01(p.seed, j * 7 + s) - 0.5) * 0.9;
          cx += Math.cos(ang + jit) * len / 4; cy += Math.sin(ang + jit) * len / 4;
          ctx.lineTo(cx, cy);
        }
      }
      ctx.stroke();
    }
    ctx.lineJoin = 'miter';
  }

  private drawFlag(ctx: CanvasRenderingContext2D, p: Particle, age: number, f: number, a: number, x: number, y: number, u: number): void {
    const s = Math.max(16, p.size * u) * (f < 0.25 ? easeBack(f / 0.25) : 1);
    ctx.globalAlpha = a * (f < 0.7 ? 1 : (1 - f) / 0.3);
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#2a1d12';
    ctx.lineWidth = Math.max(1.5, s * 0.09);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y - s);
    ctx.stroke();
    const wv = Math.sin(age * 10) * s * 0.06;
    ctx.beginPath();
    ctx.moveTo(x, y - s);
    ctx.quadraticCurveTo(x + s * 0.35, y - s - wv, x + s * 0.7, y - s * 0.82 + wv);
    ctx.lineTo(x + s * 0.7, y - s * 0.48 + wv);
    ctx.quadraticCurveTo(x + s * 0.35, y - s * 0.66 - wv, x, y - s * 0.6);
    ctx.closePath();
    ctx.fillStyle = p.col;
    ctx.fill();
    ctx.lineWidth = Math.max(1, s * 0.06);
    ctx.stroke();
  }

  private drawNumbers(ctx: CanvasRenderingContext2D, now: number): number {
    let alive = 0;
    const fs = damageFontPx(this.k);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.font = `800 ${fs}px system-ui, sans-serif`;
    for (const d of this.nums) {
      if (!d.alive) continue;
      const age = now - d.t0;
      if (age >= d.life) { d.alive = false; continue; }
      alive++;
      if (age < 0) continue;
      const f = age / d.life;
      const rise = 10 + 12 * this.k * easeOut(f);
      const x = this.sx(d.x, d.y), y = this.sy(d.x, d.y) - rise;
      const sinceBump = now - d.bump;
      const pop = sinceBump >= 0 ? Math.max(0, 1 - sinceBump / 0.14) : 0;
      const s = (d.big ? 1.3 : 1) * (1 + 0.45 * pop) * (d.n >= 10 ? 1.15 : 1);
      const al = f < 0.75 ? 1 : (1 - f) / 0.25;
      ctx.setTransform(this.dpr * s, 0, 0, this.dpr * s, this.dpr * x, this.dpr * y);
      // Ääriviiva haalenee nopeammin, ettei häipyvä numero näytä likaiselta.
      ctx.globalAlpha = al * al;
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = '#2a0805';
      ctx.strokeText(d.label, 0, 0);
      ctx.globalAlpha = al;
      ctx.fillStyle = d.big ? '#ffb22e' : '#ff4a3a';
      ctx.fillText(d.label, 0, 0);
    }
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.lineJoin = 'miter';
    return alive;
  }
}
