// Pelin äänet: oikeat äänitteet (public/sfx/*.mp3, lyhyet monopätkät Sonnissin GDC-paketista, rojaltivapaa)
// ja niiden rinnalla WebAudio-synteesi. Äänitteet ladataan taustalla ensimmäisen napautuksen jälkeen; siihen asti
// ja jos lataus epäonnistuu, soi syntetisoitu versio. Jousi, varsijousi ja surina ovat yhä syntetisoituja.
//
// Näkymä antaa samat Fx-tapahtumat kuin efektikerrokselle: sfx.play(game.fx, kameranKeskipiste).
// Ääni vaimenee etäisyyden mukaan ja panoroituu vasemmalle/oikealle sen mukaan, missä tapahtuma on kameraan nähden.
// 16× nopeudella tapahtumia voi tulla satoja kuvassa, joten äänet rajataan tyypeittäin ja kokonaismäärältään.
// Selaimet sallivat äänen vasta käyttäjän eleen jälkeen: kutsu unlock() ensimmäisestä napautuksesta.
// Ilman AudioContextia (testit, vanhat selaimet) kaikki on hiljaista eikä mikään heitä virhettä.
import type { Vec2 } from '../core/geo';
import type { Fx } from './visualTypes';
import { FIREBALL_FALL, flightTime } from './fxTiming';

const STORAGE_KEY = 'irl-sfx-muted';

// ---------- Puhtaat apufunktiot ----------

/** Voimakkuus 0..1 etäisyydellä d (m), kun kuuloetäisyys on hearing. Lähellä (alle 15 % kuuloetäisyydestä) täysi. */
export function distanceGain(d: number, hearing: number): number {
  if (!(hearing > 0) || d >= hearing) return 0;
  const near = hearing * 0.15;
  if (d <= near) return 1;
  const f = 1 - (d - near) / (hearing - near);
  return f * f;
}

/** Stereopanorointi −1..1 vaakasuoran eron (m, itä +) mukaan. Ei koskaan aivan laitaan, ettei kuulokkeissa satu. */
export function stereoPan(dx: number, hearing: number): number {
  if (!(hearing > 0)) return 0;
  const p = dx / (hearing * 0.6);
  return Math.max(-0.85, Math.min(0.85, p));
}

/**
 * Äänten rajoitin: enintään perType ääntä samaa tyyppiä windowS sekunnin ikkunassa ja enintään global
 * yhtäaikaista ääntä. Tärkeät äänet (taso, valtaus, pudotus) saavat ylittää kokonaisrajan 8 äänellä, ja ne lasketaan siihen.
 */
export class VoiceLimiter {
  private readonly starts = new Map<string, number[]>();
  private readonly ends: number[] = [];
  constructor(readonly perType = 6, readonly windowS = 0.1, readonly global = 24) {}

  /** Montako ääntä soi hetkellä now. */
  active(now: number): number {
    let n = 0;
    for (let i = this.ends.length - 1; i >= 0; i--) {
      if (this.ends[i] <= now) this.ends.splice(i, 1);
      else n++;
    }
    return n;
  }

  /** Saako tyypin type äänen aloittaa hetkellä now (s), kun se kestää dur sekuntia. true = varattu. */
  tryStart(type: string, now: number, dur: number, important = false): boolean {
    // Tärkeillekin on katto (global + 8), ettei esim. kymmenen tulipalloa kerralla puuroudu.
    const act = this.active(now);
    if (act >= this.global + (important ? 8 : 0)) return false;
    let list = this.starts.get(type);
    if (!list) this.starts.set(type, (list = []));
    while (list.length && now - list[0] >= this.windowS) list.shift();
    if (list.length >= this.perType) return false;
    list.push(now);
    this.ends.push(now + dur);
    return true;
  }

  reset(): void {
    this.starts.clear();
    this.ends.length = 0;
  }
}

/** Mikä ääni tapahtumasta soitetaan. null = ei ääntä. */
export function soundOf(e: Fx): string | null {
  switch (e.kind) {
    case 'hit':
      if (e.big) return 'thud';
      return e.weapon === 'arrow' || e.weapon === 'bolt' ? 'thwack' : e.weapon === 'sting' ? null : e.weapon === 'boulder' || e.weapon === 'fire' || e.weapon === 'magic' ? null : 'clash';
    case 'block': return 'tink';
    case 'die': return e.big ? 'collapse' : 'death';
    case 'shot':
      switch (e.weapon) {
        case 'arrow': return 'bow';
        case 'bolt': return 'crossbow';
        case 'boulder': return 'catapult';
        case 'magic': return 'zap';
        case 'fire': return 'firebolt';
        case 'sting': return 'buzz';
        default: return 'clash';
      }
    case 'spell':
      switch (e.spell) {
        case 'fireball': return 'fireball';
        case 'lightning': case 'chainLightning': return 'lightning';
        case 'iceArmor': return 'ice';
        case 'stoneSkin': return 'stone';
        case 'haste': return 'haste';
        case 'heal': return 'heal';
        case 'summon': return 'summon';
        case 'stormWall': return 'storm';
        case 'flamingArrows': return 'flames';
        default: return 'spell';
      }
    case 'build': return 'hammer';
    case 'level': return 'levelup';
    case 'capture': return 'capture';
    case 'treasure': return 'chime';
    case 'elim': return 'gong';
    case 'horn': return 'horn';
    case 'gate': return 'warhorn';
    case 'roar': return 'roar';
  }
  return null;
}

/** Äänen kesto (s) rajoitinta varten. */
const DUR: Record<string, number> = {
  clash: 0.3, tink: 0.15, thwack: 0.12, thud: 0.4, death: 0.6, collapse: 1.4, bow: 0.3, crossbow: 0.2, catapult: 1.6,
  zap: 0.25, firebolt: 0.5, buzz: 0.25, fireball: 1.3, lightning: 1.3, ice: 0.8, stone: 0.8, haste: 0.5, heal: 0.9,
  summon: 1.2, storm: 1.8, flames: 0.7, spell: 0.6, hammer: 0.6, levelup: 0.9, capture: 1.1, chime: 1, gong: 3.2, horn: 1.4, warhorn: 2.6, roar: 2.4,
};
/** Harvinaiset, tärkeät äänet: ohittavat kokonaisrajan. */
const IMPORTANT = new Set(['levelup', 'capture', 'chime', 'gong', 'horn', 'fireball', 'lightning', 'summon', 'storm', 'collapse', 'warhorn', 'roar']);
/** Kuuluvat koko kartalle hiljaisempina, vaikka olisivat kaukana. */
const MIN_GAIN: Record<string, number> = { gong: 0.55, warhorn: 0.6, roar: 0.75, horn: 0.2, capture: 0.12, levelup: 0.12 };
/** Äänen perusvoimakkuus (tasapainotettu: osumia on paljon, ne ovat hiljaisempia). */
const VOL: Record<string, number> = {
  clash: 0.6, tink: 0.55, thwack: 0.6, thud: 0.7, death: 0.8, collapse: 0.8, bow: 0.6, crossbow: 0.55, catapult: 0.6,
  zap: 0.6, firebolt: 0.6, buzz: 0.45, fireball: 0.8, lightning: 0.75, ice: 0.55, stone: 0.55, haste: 0.7, heal: 0.4,
  summon: 0.55, storm: 0.6, flames: 0.45, spell: 0.4, hammer: 0.5, levelup: 0.55, capture: 0.55, chime: 0.45, gong: 0.8, horn: 0.6, warhorn: 0.6, roar: 1,
};

/**
 * Mitkä äänitteet kuuluvat millekin äänelle (public/sfx/<nimi>.mp3). Useampi = arvotaan joka kerta, ettei toistu.
 * Erikoistapaukset: tulipallo (suhahdus + räjähdys), katapultti (synteettinen narahdus + 'boulder'-jysähdys
 * perillä) ja vasara (kolme naputusta) kootaan voice()-funktiossa.
 */
export const SAMPLES: Record<string, readonly string[]> = {
  clash: ['clash1', 'clash2', 'clash3', 'clash4'],
  thud: ['thud1', 'thud2', 'thud3'],
  thwack: ['thwack1', 'thwack2', 'thwack3'],
  tink: ['tink'],
  death: ['death'],
  collapse: ['collapse'],
  zap: ['zap'],
  firebolt: ['firebolt'],
  fireball: ['whoosh', 'explosion'],
  catapult: ['boulder'],
  lightning: ['lightning'],
  ice: ['ice'],
  stone: ['stone'],
  haste: ['haste'],
  heal: ['heal'],
  summon: ['summon'],
  storm: ['storm'],
  flames: ['flames'],
  spell: ['spell'],
  hammer: ['hammer1', 'hammer2', 'hammer3'],
  levelup: ['levelup'],
  capture: ['capture'],
  chime: ['chime'],
  gong: ['gong'],
  horn: ['horn'],
  click: ['click'],
  deny: ['deny'],
};
/** Äänitteiden tasoitus suhteessa VOL-taulukkoon (äänitteet on normalisoitu huippuun, osumat ovat terävämpiä). */
const SAMPLE_TRIM: Record<string, number> = { clash: 1.3, thwack: 1.1, tink: 1.2, zap: 1.3, gong: 0.9, horn: 0.9, flames: 0.8, storm: 0.8, summon: 0.8 };
/** Äänet, joiden äänitettä voi hieman sävelkorkeudeltaan vaihdella (lyhyet osumat). */
const VARY = new Set(['clash', 'thud', 'thwack', 'tink', 'death', 'zap', 'firebolt', 'hammer', 'click']);
/** Käyttöliittymän äänet: eivät riipu kartasta. */
export type UiSound = 'click' | 'deny';

type Ctor = new () => BaseAudioContext;

/** Ääniväylä yhdelle äänelle: voimakkuus ja panorointi. */
interface Bus { out: AudioNode; t: number; ctx: BaseAudioContext }

export class Sfx {
  private ctx: BaseAudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private _muted = false;
  /** Luotu oikeasta AudioContextista (ei OfflineAudioContext testissä). */
  private live = false;
  readonly limiter = new VoiceLimiter(6, 0.1, 24);
  /** Ladatut äänitteet nimen mukaan. */
  private readonly buffers = new Map<string, AudioBuffer>();
  private loading = false;

  /**
   * make: valinnainen äänikontekstin luoja testejä varten (esim. OfflineAudioContext).
   * fetchClip: äänitteen lataaja (oletus: fetch ./sfx/<nimi>.mp3). Ilman oikeaa AudioContextia ja ilman tätä äänitteitä ei ladata.
   */
  constructor(private readonly make?: () => BaseAudioContext, private readonly fetchClip?: (name: string) => Promise<ArrayBuffer>) {
    try {
      this._muted = typeof localStorage !== 'undefined' && localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      this._muted = false;
    }
  }

  get muted(): boolean {
    return this._muted;
  }

  set muted(v: boolean) {
    this._muted = v;
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, v ? '1' : '0');
    } catch {
      /* yksityinen tila tms. */
    }
    if (this.master && this.ctx) {
      const t = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(t);
      this.master.gain.setTargetAtTime(v ? 0 : 0.9, t, 0.03);
    }
  }

  /** Onko ääni käytettävissä ja käynnissä. */
  get ready(): boolean {
    return !!this.ctx && (!this.live || this.ctx.state === 'running');
  }

  /** Kutsu käyttäjän eleestä (napautus): luo ja herättää äänikontekstin. Turvallinen kutsua monta kertaa. */
  unlock(): void {
    try {
      if (!this.ctx) {
        let ctx: BaseAudioContext | null = null;
        if (this.make) ctx = this.make();
        else {
          const w = typeof window !== 'undefined' ? (window as unknown as { AudioContext?: Ctor; webkitAudioContext?: Ctor }) : undefined;
          const C = w?.AudioContext ?? w?.webkitAudioContext;
          if (!C) return;
          ctx = new C();
          this.live = true;
        }
        this.ctx = ctx;
        this.build(ctx);
        this.loadSamples();
      }
      const ctx = this.ctx as AudioContext;
      if (this.live && ctx.state !== 'running' && typeof ctx.resume === 'function') void ctx.resume().catch(() => undefined);
      // iOS: lyhyt hiljainen ääni eleen sisällä avaa äänen lopullisesti.
      if (this.live) {
        const src = ctx.createBufferSource();
        src.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
        src.connect(ctx.destination);
        src.start();
      }
    } catch {
      /* ei ääntä tällä laitteella */
    }
  }

  private build(ctx: BaseAudioContext): void {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 12;
    comp.ratio.value = 6;
    comp.attack.value = 0.003;
    comp.release.value = 0.25;
    comp.connect(ctx.destination);
    const master = ctx.createGain();
    master.gain.value = this._muted ? 0 : 0.9;
    master.connect(comp);
    this.master = master;
    // Yhteinen valkoinen kohina (1 s), josta luetaan satunnaisesta kohdasta.
    const len = Math.floor(ctx.sampleRate);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noise = buf;
  }

  /** Montako äänitettä on ladattu (testit ja vianetsintä). */
  get samplesLoaded(): number {
    return this.buffers.size;
  }

  /** Montako äänitettä on kaikkiaan. */
  get samplesTotal(): number {
    return new Set(Object.values(SAMPLES).flat()).size;
  }

  /** Lataa kaikki äänitteet taustalla. Epäonnistunut lataus jättää äänen syntetisoiduksi. */
  private loadSamples(): void {
    if (this.loading || !this.ctx) return;
    const get = this.fetchClip ?? (this.live && typeof fetch === 'function'
      ? (n: string) => fetch(`./sfx/${n}.mp3`).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.arrayBuffer(); })
      : null);
    if (!get) return;
    this.loading = true;
    const ctx = this.ctx;
    const names = [...new Set(Object.values(SAMPLES).flat())];
    for (const n of names) {
      void get(n)
        .then((data) => new Promise<AudioBuffer>((ok, fail) => {
          // Vanha Safari tuntee vain takaisinkutsumuodon.
          const p = ctx.decodeAudioData(data, ok, fail) as Promise<AudioBuffer> | undefined;
          if (p && typeof p.then === 'function') p.then(ok, fail);
        }))
        .then((b) => { this.buffers.set(n, b); })
        .catch(() => undefined);
    }
  }

  /** Arpoo äänelle ladatun äänitteen (indeksi i = tietty). null = ei ladattu. */
  private pick(type: string, i?: number): AudioBuffer | null {
    const list = SAMPLES[type];
    if (!list) return null;
    if (i !== undefined) return this.buffers.get(list[i]) ?? null;
    const ok = list.map((n) => this.buffers.get(n)).filter((b): b is AudioBuffer => !!b);
    return ok.length ? ok[Math.floor(Math.random() * ok.length)] : null;
  }

  /** Soittaa äänitteen väylään. rate = toistonopeus (sävelkorkeus). */
  private sample(b: Bus, buf: AudioBuffer, t: number, gain = 1, rate = 1): void {
    const src = b.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    let node: AudioNode = src;
    if (gain !== 1) {
      const g = b.ctx.createGain();
      g.gain.value = gain;
      src.connect(g);
      node = g;
    }
    node.connect(b.out);
    src.start(t);
  }

  /** Käyttöliittymän ääni (napin painallus, virhe). Ei paikkaa, hiljainen. */
  ui(kind: UiSound): void {
    if (!this.ctx || !this.master || this._muted) return;
    if (this.live && this.ctx.state !== 'running') return;
    try {
      const now = this.ctx.currentTime;
      if (!this.limiter.tryStart(kind, now, 0.15)) return;
      const buf = this.pick(kind);
      const b = this.bus(now + 0.005, kind === 'click' ? 0.22 : 0.35, 0);
      if (buf) this.sample(b, buf, b.t, 1, kind === 'click' ? 0.95 + Math.random() * 0.1 : 1);
      else if (kind === 'click') this.tone(b, 'sine', 1800, 1200, b.t, 0.001, 0.03, 0.3);
      else this.tone(b, 'square', 220, 160, b.t, 0.005, 0.18, 0.2);
    } catch {
      /* ääni ei saa koskaan kaataa peliä */
    }
  }

  /**
   * Soittaa tämän kuvan tapahtumat. listener = kameran keskipiste paikallisina metreinä, hearing = kuuloetäisyys (m).
   */
  play(events: readonly Fx[], listener: Vec2, hearing = 250): void {
    if (!this.ctx || !this.master || this._muted || events.length === 0) return;
    if (this.live && this.ctx.state !== 'running') return;
    try {
      const now = this.ctx.currentTime;
      for (const e of events) {
        const type = soundOf(e);
        if (!type) continue;
        // Laukauksen ääni kuuluu ampujan luota, muut kohteesta.
        const src = e.kind === 'shot' && e.from ? e.from : e;
        const dx = src.x - listener.x, dy = src.y - listener.y;
        let gain = distanceGain(Math.hypot(dx, dy), hearing);
        const min = MIN_GAIN[type];
        if (min !== undefined) gain = Math.max(gain, min);
        if (gain <= 0.01) continue;
        if (!this.limiter.tryStart(type, now, DUR[type] ?? 0.5, IMPORTANT.has(type))) continue;
        this.voice(type, e, now + 0.005, gain * (VOL[type] ?? 0.4), stereoPan(dx, hearing), listener, hearing);
      }
    } catch {
      /* ääni ei saa koskaan kaataa peliä */
    }
  }

  // ---------- Rakennuspalikat ----------

  private bus(t: number, gain: number, pan: number): Bus {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.value = gain;
    const sp = (ctx as AudioContext).createStereoPanner ? ctx.createStereoPanner() : null;
    if (sp) {
      sp.pan.value = pan;
      g.connect(sp);
      sp.connect(this.master!);
    } else g.connect(this.master!);
    return { out: g, t, ctx };
  }

  /** Verhokäyrä: nousu a sekunnissa huippuun peak, sitten eksponentiaalinen vaimeneminen d sekunnissa. */
  private env(param: AudioParam, t: number, a: number, peak: number, d: number): void {
    param.setValueAtTime(0.0001, t);
    param.linearRampToValueAtTime(peak, t + Math.max(0.001, a));
    param.exponentialRampToValueAtTime(0.0001, t + a + d);
  }

  /** Oskillaattori taajuusliu'ulla f0 → f1. */
  private tone(b: Bus, type: OscillatorType, f0: number, f1: number, t: number, a: number, d: number, peak: number, slide = d): OscillatorNode {
    const ctx = b.ctx;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + Math.max(0.01, slide));
    const g = ctx.createGain();
    this.env(g.gain, t, a, peak, d);
    o.connect(g);
    g.connect(b.out);
    o.start(t);
    o.stop(t + a + d + 0.05);
    return o;
  }

  /** Suodatettu kohinapurske. freq1 ≠ freq0 = suodin liukuu. */
  private noiseBurst(b: Bus, filter: BiquadFilterType, freq0: number, freq1: number, q: number, t: number, a: number, d: number, peak: number): BiquadFilterNode {
    const ctx = b.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = filter;
    f.Q.value = q;
    f.frequency.setValueAtTime(freq0, t);
    if (freq1 !== freq0) f.frequency.exponentialRampToValueAtTime(Math.max(10, freq1), t + a + d);
    const g = ctx.createGain();
    this.env(g.gain, t, a, peak, d);
    src.connect(f);
    f.connect(g);
    g.connect(b.out);
    src.start(t, Math.random() * 0.9);
    src.stop(t + a + d + 0.05);
    return f;
  }

  /** Värähtely (vibrato tai tremolo) parametrille. */
  private lfo(param: AudioParam, b: Bus, rate: number, depth: number, t: number, dur: number): void {
    const o = b.ctx.createOscillator();
    o.frequency.value = rate;
    const g = b.ctx.createGain();
    g.gain.value = depth;
    o.connect(g);
    g.connect(param);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private voice(type: string, e: Fx, t: number, gain: number, pan: number, listener: Vec2, hearing: number): void {
    const b = this.bus(t, gain, pan);
    const v = (x: number) => x * (0.92 + Math.random() * 0.16); // pieni vaihtelu, ettei toistu konemaisesti
    if (this.voiceSample(type, e, b, listener, hearing)) return;
    switch (type) {
      case 'clash': {
        // Miekka: epäharmoniset metalliset osasävelet + napsahdus.
        const f = v(1);
        this.tone(b, 'triangle', 1870 * f, 1860 * f, t, 0.002, 0.22, 0.35);
        this.tone(b, 'sine', 2630 * f, 2620 * f, t, 0.002, 0.18, 0.25);
        this.tone(b, 'sine', 3910 * f, 3900 * f, t, 0.002, 0.12, 0.18);
        this.noiseBurst(b, 'highpass', 3000, 3000, 0.7, t, 0.001, 0.03, 0.6);
        this.noiseBurst(b, 'lowpass', 600, 300, 1, t, 0.002, 0.07, 0.4);
        break;
      }
      case 'tink': {
        const f = v(1);
        this.tone(b, 'sine', 3200 * f, 3150 * f, t, 0.001, 0.1, 0.4);
        this.tone(b, 'sine', 4700 * f, 4650 * f, t, 0.001, 0.06, 0.2);
        this.noiseBurst(b, 'highpass', 5000, 5000, 0.7, t, 0.001, 0.02, 0.4);
        break;
      }
      case 'thwack':
        this.noiseBurst(b, 'bandpass', v(1300), 700, 1.4, t, 0.002, 0.05, 0.9);
        this.tone(b, 'sine', 180, 90, t, 0.002, 0.07, 0.5);
        break;
      case 'thud':
        this.tone(b, 'sine', 120, 45, t, 0.003, 0.3, 0.9);
        this.noiseBurst(b, 'lowpass', 900, 200, 1, t, 0.003, 0.25, 0.8);
        this.tone(b, 'triangle', v(1500), 1480, t, 0.002, 0.15, 0.15);
        break;
      case 'death':
        this.noiseBurst(b, 'lowpass', 500, 120, 1.5, t, 0.02, 0.45, 0.7);
        this.tone(b, 'sawtooth', v(130), 55, t, 0.03, 0.4, 0.12);
        break;
      case 'collapse':
        this.noiseBurst(b, 'lowpass', 700, 80, 1, t, 0.01, 1.2, 1);
        this.tone(b, 'sine', 70, 30, t, 0.01, 0.9, 0.8);
        for (let i = 0; i < 5; i++) this.noiseBurst(b, 'bandpass', v(900), 500, 2, t + 0.08 + i * 0.13 * Math.random() * 2, 0.002, 0.08, 0.5);
        break;
      case 'bow': {
        // Jänteen värähdys + nuolen suhahdus.
        const o = this.tone(b, 'triangle', v(190), 120, t, 0.002, 0.14, 0.6, 0.08);
        this.lfo(o.frequency, b, 28, 6, t, 0.14);
        this.tone(b, 'sawtooth', v(95), 80, t, 0.002, 0.06, 0.15);
        this.noiseBurst(b, 'bandpass', 700, 2600, 3, t + 0.03, 0.06, 0.18, 0.35);
        break;
      }
      case 'crossbow':
        this.noiseBurst(b, 'highpass', 2500, 2500, 0.8, t, 0.001, 0.025, 0.8);
        this.tone(b, 'square', v(320), 160, t, 0.001, 0.04, 0.12);
        this.noiseBurst(b, 'bandpass', 1500, 3500, 4, t + 0.02, 0.03, 0.1, 0.3);
        break;
      case 'catapult': {
        // Puun narahdus heitossa ja raskas jysähdys perillä (osuman kohdalla, lentoajan päästä).
        const o = this.tone(b, 'sawtooth', v(75), 95, t, 0.02, 0.32, 0.25, 0.3);
        this.lfo(o.frequency, b, 17, 18, t, 0.34);
        this.noiseBurst(b, 'bandpass', 600, 450, 8, t, 0.02, 0.3, 0.6);
        this.noiseBurst(b, 'lowpass', 400, 200, 1, t + 0.25, 0.01, 0.12, 0.4);
        if (e.from) {
          const ft = flightTime('boulder', Math.hypot(e.x - e.from.x, e.y - e.from.y));
          const dx = e.x - listener.x, dy = e.y - listener.y;
          const g2 = distanceGain(Math.hypot(dx, dy), hearing) * (VOL.thud ?? 0.6);
          if (g2 > 0.01) {
            const b2 = this.bus(t + ft, g2, stereoPan(dx, hearing));
            this.tone(b2, 'sine', 95, 32, t + ft, 0.004, 0.45, 1);
            this.noiseBurst(b2, 'lowpass', 1200, 150, 1, t + ft, 0.003, 0.35, 0.9);
            this.noiseBurst(b2, 'bandpass', 2200, 800, 1.5, t + ft + 0.02, 0.002, 0.12, 0.35);
          }
        }
        break;
      }
      case 'zap': {
        const o = this.tone(b, 'square', v(1300), 280, t, 0.004, 0.2, 0.18, 0.18);
        this.lfo(o.frequency, b, 40, 120, t, 0.2);
        this.tone(b, 'sine', v(2400), 900, t, 0.003, 0.15, 0.2);
        this.noiseBurst(b, 'bandpass', 4000, 6000, 3, t, 0.003, 0.12, 0.25);
        break;
      }
      case 'firebolt':
        this.noiseBurst(b, 'bandpass', 400, 1800, 1.2, t, 0.05, 0.3, 0.6);
        this.noiseBurst(b, 'lowpass', 600, 200, 1, t + 0.25, 0.005, 0.2, 0.5);
        break;
      case 'buzz': {
        const o = this.tone(b, 'sawtooth', v(230), 260, t, 0.01, 0.18, 0.4);
        this.lfo(o.frequency, b, 32, 25, t, 0.2);
        const f = b.ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.frequency.value = 900;
        f.Q.value = 2;
        // Surinan terävyys: lisäkerros kaistanpäästön läpi.
        const o2 = b.ctx.createOscillator();
        o2.type = 'sawtooth';
        o2.frequency.value = v(460);
        const g = b.ctx.createGain();
        this.env(g.gain, t, 0.01, 0.2, 0.18);
        o2.connect(f); f.connect(g); g.connect(b.out);
        o2.start(t); o2.stop(t + 0.25);
        break;
      }
      case 'fireball': {
        // Suhina taivaalta ja räjähdys samaan aikaan kuin efektin pamaus.
        const boom = t + FIREBALL_FALL;
        this.noiseBurst(b, 'bandpass', 300, 2500, 1.5, t, FIREBALL_FALL * 0.8, 0.08, 0.6);
        this.tone(b, 'sine', 110, 28, boom, 0.004, 0.7, 1);
        this.noiseBurst(b, 'lowpass', 2500, 120, 0.8, boom, 0.004, 0.9, 1);
        this.noiseBurst(b, 'bandpass', 600, 300, 1, boom + 0.05, 0.05, 0.6, 0.4);
        break;
      }
      case 'lightning': {
        this.noiseBurst(b, 'highpass', 1500, 1500, 0.7, t, 0.001, 0.05, 1);
        for (let i = 0; i < 6; i++) this.noiseBurst(b, 'highpass', 900, 900, 0.7, t + 0.03 + i * 0.025 + Math.random() * 0.02, 0.001, 0.02, 0.6 - i * 0.07);
        this.noiseBurst(b, 'lowpass', 300, 60, 1, t + 0.05, 0.08, 1.1, 0.9);
        this.tone(b, 'sine', 60, 35, t + 0.05, 0.05, 0.9, 0.4);
        break;
      }
      case 'ice': {
        const f = this.noiseBurst(b, 'highpass', 5000, 7000, 0.8, t, 0.05, 0.6, 0.4);
        this.lfo(f.frequency, b, 13, 1500, t, 0.65);
        for (let i = 0; i < 4; i++) this.tone(b, 'sine', 2100 + i * 380, 2300 + i * 400, t + i * 0.07, 0.003, 0.25, 0.12);
        break;
      }
      case 'stone': {
        const f = this.noiseBurst(b, 'highpass', 3500, 5000, 0.8, t, 0.05, 0.6, 0.3);
        this.lfo(f.frequency, b, 9, 1200, t, 0.65);
        this.noiseBurst(b, 'lowpass', 350, 150, 3, t, 0.08, 0.6, 0.8);
        this.tone(b, 'sawtooth', 55, 50, t, 0.08, 0.5, 0.12);
        break;
      }
      case 'haste':
        this.noiseBurst(b, 'bandpass', 500, 3500, 2, t, 0.12, 0.3, 0.7);
        this.noiseBurst(b, 'bandpass', 800, 4500, 3, t + 0.12, 0.1, 0.25, 0.4);
        break;
      case 'heal': {
        const notes = [523, 659, 784, 1047];
        notes.forEach((n, i) => this.tone(b, 'sine', n, n, t + i * 0.09, 0.02, 0.5, 0.25));
        this.tone(b, 'sine', 392, 784, t, 0.2, 0.5, 0.15, 0.6);
        break;
      }
      case 'summon': {
        const o = this.tone(b, 'sawtooth', 55, 40, t, 0.3, 0.8, 0.3);
        this.lfo(o.frequency, b, 5, 4, t, 1.1);
        this.noiseBurst(b, 'lowpass', 200, 900, 2, t, 0.4, 0.6, 0.6);
        this.tone(b, 'sine', 220, 110, t + 0.2, 0.2, 0.7, 0.15);
        break;
      }
      case 'storm': {
        const f = this.noiseBurst(b, 'bandpass', 400, 900, 1.5, t, 0.4, 1.3, 0.8);
        this.lfo(f.frequency, b, 0.8, 300, t, 1.7);
        this.noiseBurst(b, 'lowpass', 200, 70, 1, t + 0.3, 0.2, 1.2, 0.6);
        this.noiseBurst(b, 'highpass', 1200, 1200, 0.7, t + 0.3, 0.001, 0.05, 0.5);
        break;
      }
      case 'flames':
        this.noiseBurst(b, 'bandpass', 500, 1500, 1, t, 0.15, 0.5, 0.7);
        for (let i = 0; i < 5; i++) this.noiseBurst(b, 'highpass', 2500, 2500, 1, t + Math.random() * 0.5, 0.001, 0.015, 0.35);
        break;
      case 'spell': {
        const o = this.tone(b, 'triangle', 660, 1320, t, 0.05, 0.45, 0.3, 0.3);
        this.lfo(o.frequency, b, 7, 15, t, 0.5);
        this.noiseBurst(b, 'bandpass', 3000, 6000, 4, t, 0.05, 0.35, 0.25);
        break;
      }
      case 'hammer':
        // Kolme naputusta 0.2 s välein (sama tahti kuin efektissä).
        for (let i = 0; i < 3; i++) {
          const ti = t + i * 0.2, f = v(1);
          this.tone(b, 'sine', 720 * f, 300 * f, ti, 0.001, 0.06, 0.6);
          this.noiseBurst(b, 'bandpass', 1800 * f, 1200, 2, ti, 0.001, 0.04, 0.6);
          this.tone(b, 'sine', 2900 * f, 2900 * f, ti, 0.001, 0.08, 0.08);
        }
        break;
      case 'levelup': {
        const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
        notes.forEach((n, i) => {
          this.tone(b, 'triangle', n, n, t + i * 0.075, 0.005, 0.35, 0.35);
          this.tone(b, 'sine', n * 2, n * 2, t + i * 0.075, 0.005, 0.2, 0.08);
        });
        this.noiseBurst(b, 'highpass', 6000, 8000, 1, t + 0.3, 0.02, 0.4, 0.15);
        break;
      }
      case 'capture': {
        // Torvi: kvintti ylös. Sahalaita alipäästön läpi, joka aukeaa.
        this.brass(b, 220, t, 0.32, 0.5);
        this.brass(b, 330, t + 0.3, 0.6, 0.55);
        break;
      }
      case 'chime': {
        const notes = [1318.5, 1568, 2093, 2637];
        notes.forEach((n, i) => {
          this.tone(b, 'sine', n, n, t + i * 0.06, 0.002, 0.6, 0.22);
          this.tone(b, 'sine', n * 2.76, n * 2.76, t + i * 0.06, 0.002, 0.2, 0.05);
        });
        break;
      }
      case 'gong': {
        // Epäharmoniset osasävelet, pitkä soiminen, hieman laskeva sävel.
        const parts = [[98, 1], [147, 0.6], [211, 0.45], [287, 0.35], [395, 0.22], [523, 0.12]];
        for (const [f, a] of parts) this.tone(b, 'sine', f, f * 0.97, t, 0.01, 3, a * 0.5, 3);
        this.noiseBurst(b, 'lowpass', 1500, 200, 1, t, 0.002, 0.4, 0.8);
        this.tone(b, 'sine', 55, 40, t, 0.005, 1.2, 0.7);
        break;
      }
      case 'horn':
        // Sotatorvi: pitkä matala toitotus, alku nousee sävelelle.
        this.brass(b, 147, t, 1.1, 0.7, 0.92);
        this.brass(b, 220, t + 0.02, 1.05, 0.25, 0.92);
        break;
      case 'warhorn':
        // Aalto lähestyy: kaksi hyvin matalaa toitotusta ja rummut.
        this.brass(b, 73, t, 0.9, 0.8, 0.9);
        this.brass(b, 110, t + 0.02, 0.85, 0.3, 0.9);
        this.brass(b, 87, t + 1.15, 1.2, 0.8, 0.9);
        this.brass(b, 131, t + 1.17, 1.15, 0.3, 0.9);
        for (let i = 0; i < 6; i++) this.tone(b, 'sine', 80, 38, t + i * 0.38, 0.004, 0.28, 0.7);
        break;
      case 'roar': {
        // Lohikäärmeen karjaisu: matala murina, joka nousee ja särkyy, ja ilman kohina päälle.
        const lo = this.tone(b, 'sawtooth', 62, 38, t, 0.18, 1.9, 0.55, 1.9);
        this.lfo(lo.frequency, b, 23, 14, t, 2.1);
        const mid = this.tone(b, 'sawtooth', 190, 70, t + 0.08, 0.22, 1.5, 0.3, 1.5);
        this.lfo(mid.frequency, b, 31, 45, t, 1.8);
        const f = this.noiseBurst(b, 'bandpass', 900, 260, 1.4, t, 0.25, 1.7, 0.9);
        this.lfo(f.frequency, b, 27, 220, t, 1.9);
        this.noiseBurst(b, 'lowpass', 260, 80, 1, t, 0.1, 2, 0.8);
        break;
      }
    }
  }

  /** Soittaa äänen äänitteenä, jos se on ladattu. false = ei äänitettä, käytä synteesiä. */
  private voiceSample(type: string, e: Fx, b: Bus, listener: Vec2, hearing: number): boolean {
    const t = b.t;
    const rate = () => (VARY.has(type) ? 0.93 + Math.random() * 0.14 : 1);
    switch (type) {
      case 'fireball': {
        // Suhahdus taivaalta ja räjähdys samaan aikaan kuin efektin pamaus.
        const boom = this.pick('fireball', 1);
        if (!boom) return false;
        const whoosh = this.pick('fireball', 0);
        if (whoosh) this.sample(b, whoosh, Math.max(0, t - 0.1), 0.5, 1.15);
        this.sample(b, boom, t + FIREBALL_FALL);
        return true;
      }
      case 'catapult': {
        // Heiton narahdus pysyy syntetisoituna; perillä oikea jysähdys lentoajan päästä osuman kohdalla.
        const hit = this.pick('catapult');
        if (!hit) return false;
        const o = this.tone(b, 'sawtooth', 75, 95, t, 0.02, 0.32, 0.25, 0.3);
        this.lfo(o.frequency, b, 17, 18, t, 0.34);
        this.noiseBurst(b, 'bandpass', 600, 450, 8, t, 0.02, 0.3, 0.6);
        if (e.from) {
          const ft = flightTime('boulder', Math.hypot(e.x - e.from.x, e.y - e.from.y));
          const dx = e.x - listener.x, dy = e.y - listener.y;
          const g2 = distanceGain(Math.hypot(dx, dy), hearing) * (VOL.thud ?? 0.6);
          if (g2 > 0.01) this.sample(this.bus(t + ft, g2, stereoPan(dx, hearing)), hit, t + ft, 1, 0.9 + Math.random() * 0.15);
        }
        return true;
      }
      case 'hammer': {
        // Kolme naputusta 0.2 s välein (sama tahti kuin efektissä), joka kerta eri puunkopautus.
        if (!this.pick('hammer')) return false;
        for (let i = 0; i < 3; i++) {
          const buf = this.pick('hammer');
          if (buf) this.sample(b, buf, t + i * 0.2, 1, rate());
        }
        return true;
      }
      default: {
        const buf = this.pick(type);
        if (!buf) return false;
        this.sample(b, buf, t, SAMPLE_TRIM[type] ?? 1, rate());
        return true;
      }
    }
  }

  /** Vaskisoitin: sahalaita, alipäästö aukeaa, pieni vibrato. bend = aloitustaajuuden kerroin. */
  private brass(b: Bus, freq: number, t: number, dur: number, peak: number, bend = 1): void {
    const ctx = b.ctx;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(freq * bend, t);
    o.frequency.exponentialRampToValueAtTime(freq, t + 0.08);
    this.lfo(o.frequency, b, 5.5, freq * 0.008, t, dur);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 2;
    f.frequency.setValueAtTime(300, t);
    f.frequency.exponentialRampToValueAtTime(1600, t + 0.12);
    f.frequency.exponentialRampToValueAtTime(700, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.06);
    g.gain.setValueAtTime(peak * 0.85, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.15);
    o.connect(f);
    f.connect(g);
    g.connect(b.out);
    o.start(t);
    o.stop(t + dur + 0.2);
  }
}
