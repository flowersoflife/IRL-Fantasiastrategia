// @vitest-environment jsdom
import { assert, beforeEach, test } from 'vitest';
import { existsSync, statSync } from 'node:fs';
import { distanceGain, SAMPLES, Sfx, soundOf, stereoPan, VoiceLimiter } from './sfx';
import type { Fx } from './visualTypes';

beforeEach(() => localStorage.clear());

test('rajoitin: enintään 6 samaa ääntä 100 ms:ssa, ikkunan jälkeen taas tilaa', () => {
  const l = new VoiceLimiter(6, 0.1, 24);
  let ok = 0;
  for (let i = 0; i < 20; i++) if (l.tryStart('clash', 1 + i * 0.001, 0.05)) ok++;
  assert.equal(ok, 6);
  assert.ok(l.tryStart('bow', 1.01, 0.05), 'eri tyyppi saa soida');
  assert.ok(l.tryStart('clash', 1.2, 0.05), '100 ms myöhemmin taas sallittu');
});

test('rajoitin: kokonaisraja 24 yhtäaikaista ääntä, tärkeät ohittavat rajan', () => {
  const l = new VoiceLimiter(6, 0.1, 24);
  let ok = 0;
  for (let i = 0; i < 40; i++) if (l.tryStart(`t${i}`, 2, 1)) ok++;
  assert.equal(ok, 24);
  assert.equal(l.active(2.5), 24);
  assert.notOk(l.tryStart('x', 2.5, 1));
  assert.ok(l.tryStart('gong', 2.5, 1, true), 'pudotuksen gongi kuuluu aina');
  let imp = 1;
  for (let i = 0; i < 20; i++) if (l.tryStart(`imp${i}`, 2.5, 1, true)) imp++;
  assert.equal(imp, 8, 'tärkeillekin katto: global + 8');
  assert.equal(l.active(3.1), 8, 'vanhat äänet loppuivat, tärkeät soivat yhä');
  assert.ok(l.tryStart('x', 3.1, 1));
});

test('etäisyys ja panorointi', () => {
  assert.equal(distanceGain(0, 250), 1);
  assert.equal(distanceGain(30, 250), 1);
  assert.equal(distanceGain(250, 250), 0);
  assert.equal(distanceGain(400, 250), 0);
  const a = distanceGain(100, 250), b = distanceGain(200, 250);
  assert.ok(a > b && b > 0, `${a} > ${b} > 0`);
  assert.equal(stereoPan(0, 250), 0);
  assert.ok(stereoPan(50, 250) > 0 && stereoPan(-50, 250) < 0, 'itä oikealle, länsi vasemmalle');
  assert.equal(stereoPan(1000, 250), 0.85);
  assert.equal(distanceGain(10, 0), 0);
});

test('jokaisella tapahtumalla on järkevä ääni', () => {
  const at = { x: 0, y: 0, side: 0 };
  assert.equal(soundOf({ ...at, kind: 'hit' }), 'clash');
  assert.equal(soundOf({ ...at, kind: 'hit', weapon: 'arrow' }), 'thwack');
  assert.equal(soundOf({ ...at, kind: 'hit', big: true }), 'thud');
  assert.equal(soundOf({ ...at, kind: 'block' }), 'tink');
  assert.equal(soundOf({ ...at, kind: 'shot', weapon: 'boulder' }), 'catapult');
  assert.equal(soundOf({ ...at, kind: 'shot', weapon: 'sting' }), 'buzz');
  assert.equal(soundOf({ ...at, kind: 'spell', spell: 'chainLightning' }), 'lightning');
  assert.equal(soundOf({ ...at, kind: 'spell', spell: 'jotainUutta' }), 'spell');
  for (const k of ['die', 'build', 'level', 'capture', 'treasure', 'elim', 'horn', 'gate', 'roar'] as const) assert.ok(soundOf({ ...at, kind: k }), k);
});

test('ilman AudioContextia kaikki on hiljaista eikä mikään heitä', () => {
  const s = new Sfx();
  s.play([{ kind: 'hit', x: 0, y: 0, side: 0, n: 1 }], { x: 0, y: 0 });
  s.unlock();
  s.play([{ kind: 'elim', x: 0, y: 0, side: 1 }], { x: 0, y: 0 });
  s.muted = true;
  assert.ok(s.muted);
  assert.notOk(s.ready);
});

test('mykistys säilyy localStoragessa', () => {
  const a = new Sfx();
  assert.notOk(a.muted);
  a.muted = true;
  assert.equal(localStorage.getItem('irl-sfx-muted'), '1');
  assert.ok(new Sfx().muted);
  new Sfx().muted = false;
  assert.notOk(new Sfx().muted);
});

// ---------- Valeäänikonteksti: tarkistaa, että jokainen ääni rakentuu sääntöjen mukaan ----------

class FakeParam {
  value = 0;
  constructor(private readonly errors: string[]) {}
  setValueAtTime(v: number, t: number) { this.check(v, t); return this; }
  linearRampToValueAtTime(v: number, t: number) { this.check(v, t); return this; }
  exponentialRampToValueAtTime(v: number, t: number) {
    this.check(v, t);
    // Oikea selain heittää RangeErrorin, jos eksponentiaalinen liuku menee nollaan tai negatiiviseksi.
    if (!(v > 0)) this.errors.push(`exponentialRamp arvoon ${v}`);
    return this;
  }
  setTargetAtTime(v: number, t: number) { this.check(v, t); return this; }
  cancelScheduledValues() { return this; }
  private check(v: number, t: number) { if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) this.errors.push(`virheellinen arvo ${v} @ ${t}`); }
}

class FakeNode {
  constructor(protected readonly errors: string[]) {}
  connect(n: unknown) { if (!n) this.errors.push('connect(undefined)'); return n; }
  disconnect() {}
}

class FakeCtx {
  readonly errors: string[] = [];
  readonly counts: Record<string, number> = {};
  currentTime = 0;
  sampleRate = 8000;
  state = 'running';
  destination = new FakeNode(this.errors);
  private n(kind: string) { this.counts[kind] = (this.counts[kind] ?? 0) + 1; }
  private p() { return new FakeParam(this.errors); }
  createGain() { this.n('gain'); return Object.assign(new FakeNode(this.errors), { gain: this.p() }); }
  createStereoPanner() { this.n('pan'); return Object.assign(new FakeNode(this.errors), { pan: this.p() }); }
  createBiquadFilter() { this.n('filter'); return Object.assign(new FakeNode(this.errors), { type: 'lowpass', frequency: this.p(), Q: this.p() }); }
  createDynamicsCompressor() { return Object.assign(new FakeNode(this.errors), { threshold: this.p(), knee: this.p(), ratio: this.p(), attack: this.p(), release: this.p() }); }
  createBuffer(_c: number, len: number) { const d = new Float32Array(len); return { getChannelData: () => d }; }
  createOscillator() { this.n('osc'); return this.src({ type: 'sine', frequency: this.p() }); }
  createBufferSource() { this.n('noise'); const s = this.src({ buffer: null as unknown, loop: false, playbackRate: this.p() }); this.sources.push(s); return s; }
  readonly sources: { buffer: unknown }[] = [];
  decodeAudioData(data: ArrayBuffer) { return Promise.resolve({ clip: new TextDecoder().decode(data) }); }
  private src<T extends object>(extra: T) {
    const errors = this.errors;
    let started = false;
    return Object.assign(new FakeNode(errors), extra, {
      start(t = 0) { if (started) errors.push('start kahdesti'); if (!(t >= 0)) errors.push(`start ${t}`); started = true; },
      stop(t = 0) { if (!started) errors.push('stop ennen starttia'); if (!(t >= 0)) errors.push(`stop ${t}`); },
    });
  }
}

const ALL: Fx[] = [
  { kind: 'hit', x: 10, y: 0, side: 1, n: 2 },
  { kind: 'hit', x: 10, y: 0, side: 1, n: 2, weapon: 'arrow' },
  { kind: 'hit', x: 10, y: 0, side: 1, n: 9, big: true },
  { kind: 'block', x: -10, y: 0, side: 0 },
  { kind: 'die', x: 0, y: 20, side: 1 },
  { kind: 'die', x: 0, y: 20, side: 1, big: true },
  ...(['arrow', 'bolt', 'boulder', 'magic', 'fire', 'sting', 'melee'] as const).map((w): Fx => ({ kind: 'shot', weapon: w, from: { x: -40, y: 0 }, x: 40, y: 10, side: 0 })),
  ...['fireball', 'lightning', 'chainLightning', 'stoneSkin', 'iceArmor', 'haste', 'heal', 'summon', 'stormWall', 'flamingArrows', 'tuntematon'].map((s): Fx => ({ kind: 'spell', spell: s, x: 5, y: 5, r: 20, side: 0 })),
  { kind: 'build', x: 0, y: 0, side: 0 },
  { kind: 'level', x: 0, y: 0, side: 0 },
  { kind: 'capture', x: 0, y: 0, side: 0, color: '#2a6fdb' },
  { kind: 'treasure', x: 0, y: 0, side: 0 },
  { kind: 'elim', x: 0, y: 0, side: 1 },
  { kind: 'horn', x: 0, y: 0, side: 1 },
];

test('kaikki äänet rakentuvat virheittä valekontekstissa', () => {
  const ctx = new FakeCtx();
  const s = new Sfx(() => ctx as unknown as BaseAudioContext);
  s.unlock();
  assert.ok(s.ready);
  for (const e of ALL) {
    ctx.currentTime += 0.5; // jokainen omassa ajassaan, ettei rajoitin estä
    const before = ctx.counts.gain ?? 0;
    s.play([e], { x: 0, y: 0 });
    assert.ok((ctx.counts.gain ?? 0) > before, `ääni puuttuu: ${e.kind} ${e.weapon ?? e.spell ?? ''}`);
  }
  assert.deepEqual(ctx.errors, []);
});

test('16× taistelu: 200 osumaa kerralla soittaa vain rajoittimen verran ääniä', () => {
  const ctx = new FakeCtx();
  const s = new Sfx(() => ctx as unknown as BaseAudioContext);
  s.unlock();
  const pans = ctx.counts.pan ?? 0;
  const hits: Fx[] = Array.from({ length: 200 }, (_, i) => ({ kind: 'hit', x: i % 20, y: 0, side: 1, n: 1 }));
  s.play(hits, { x: 0, y: 0 });
  assert.equal((ctx.counts.pan ?? 0) - pans, 6, 'yksi ääniväylä per sallittu ääni');
  // Kaukaiset tapahtumat eivät kuulu, mutta gongi kuuluu koko kartalle.
  ctx.currentTime = 10;
  s.play([{ kind: 'hit', x: 900, y: 0, side: 1 }], { x: 0, y: 0 });
  assert.equal((ctx.counts.pan ?? 0) - pans, 6);
  s.play([{ kind: 'elim', x: 900, y: 0, side: 1 }], { x: 0, y: 0 });
  assert.equal((ctx.counts.pan ?? 0) - pans, 7);
  // Mykistettynä ei rakenneta mitään.
  s.muted = true;
  ctx.currentTime = 20;
  s.play(hits, { x: 0, y: 0 });
  assert.equal((ctx.counts.pan ?? 0) - pans, 7);
  assert.deepEqual(ctx.errors, []);
});

test('jokainen äänite on olemassa ja pieni (julkinen repo: vain lyhyet käsitellyt pätkät)', () => {
  let total = 0;
  for (const n of new Set(Object.values(SAMPLES).flat())) {
    const f = `public/sfx/${n}.mp3`;
    assert.ok(existsSync(f), f);
    const size = statSync(f).size;
    assert.ok(size < 60_000, `${f} ${size} t`);
    total += size;
  }
  assert.ok(total < 600_000, `yhteensä ${total} t`);
});

test('ladatut äänitteet soivat synteesin sijaan, ja kaikki rakentuu virheittä', async () => {
  const ctx = new FakeCtx();
  const loaded: string[] = [];
  const s = new Sfx(() => ctx as unknown as BaseAudioContext, async (n) => { loaded.push(n); return new TextEncoder().encode(n).buffer as ArrayBuffer; });
  s.unlock();
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(s.samplesLoaded, new Set(Object.values(SAMPLES).flat()).size);
  for (const e of ALL) {
    ctx.currentTime += 0.5;
    const before = ctx.sources.length;
    s.play([e], { x: 0, y: 0 });
    const clips = ctx.sources.slice(before).map((x) => (x.buffer as { clip?: string } | null)?.clip).filter(Boolean);
    const type = soundOf(e)!;
    if (['bow', 'crossbow', 'buzz'].includes(type)) assert.equal(clips.length, 0, `${type} on syntetisoitu`);
    else assert.ok(clips.length > 0 && clips.every((c) => SAMPLES[type].includes(c!)), `${type}: ${clips.join(',')}`);
  }
  // Vasara: kolme naputusta; tulipallo: suhahdus + räjähdys.
  ctx.currentTime += 1;
  let before = ctx.sources.length;
  s.play([{ kind: 'build', x: 0, y: 0, side: 0 }], { x: 0, y: 0 });
  assert.equal(ctx.sources.length - before, 3);
  ctx.currentTime += 1;
  before = ctx.sources.length;
  s.ui('click');
  assert.equal((ctx.sources[before]?.buffer as { clip: string }).clip, 'click');
  assert.deepEqual(ctx.errors, []);
});
