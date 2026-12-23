// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { deltaAngleDegrees, normalizeDegrees } from '../core/geo';
import { angleBetween, anglesOf, attitudeOf, rotation, turned, yawBetween, type Angles } from './attitude';
import { Orientation } from './orientation';
import { browserAngles, PhoneSim, poseMatrix, seeded, type Flaws, type Pose } from './phoneSim';
import { NO_GYRO, Steady } from './steady';
import { Storage } from './storage';

const near = (a: number, b: number, tol = 0.01) => expect(Math.abs(deltaAngleDegrees(a, b))).toBeLessThan(tol);

describe('asennon laskut', () => {
  const poses: Pose[] = [{ heading: 30, pitch: -90, roll: 0 }, { heading: 200, pitch: -45, roll: 10 }, { heading: 310, pitch: 0, roll: 0 }, { heading: 75, pitch: 20, roll: -25 }];
  it('kulmat ja kiertomatriisi vastaavat toisiaan, myös tasan pystyssä', () => {
    for (const p of poses) { const m = poseMatrix(p), a = anglesOf(m); expect(angleBetween(m, rotation(a.alpha, a.beta, a.gamma))).toBeLessThan(1e-4); }
  });
  it('kahden koordinaatiston ero löytyy kaikissa asennoissa', () => {
    for (const p of poses) near(yawBetween(poseMatrix(p), turned(poseMatrix(p), 123))!, 123);
    expect(yawBetween(poseMatrix(poses[0]), poseMatrix(poses[2]))).toBeNull();
  });
  it('pystyssä suunta on kameran suunta, vaikka puhelin on vinossa', () => {
    for (const roll of [-30, -10, 10, 30]) near(attitudeOf(poseMatrix({ heading: 80, pitch: 0, roll })).heading, 80);
    near(attitudeOf(poseMatrix({ heading: 80, pitch: 60, roll: 0 })).heading, 80);
  });
});

/** Selaimen tapahtuma. Chrome jättää sen lähettämättä, jos mikään kulma ei ole muuttunut 0,1°. */
class Browser {
  private last: Record<string, Angles> = {};
  send(type: string, a: Angles, t: number, absolute = type === 'deviceorientationabsolute'): void {
    const o = this.last[type];
    if (o && Math.max(Math.abs(o.alpha - a.alpha), Math.abs(o.beta - a.beta), Math.abs(o.gamma - a.gamma)) < 0.099) return;
    this.last[type] = a;
    const e = Object.assign(new Event(type), a, { absolute });
    Object.defineProperty(e, 'timeStamp', { value: t * 1000 });
    window.dispatchEvent(e);
  }
}

let current: Orientation | null = null;
afterEach(() => { current?.stop(); current = null; });

const HZ = 60;
interface Options { flaws?: Partial<Flaws>; gyro?: boolean; /** Sivu on jumissa (s–s). */ jam?: [number, number]; /** Gyroskooppi jumissa. */ stuck?: [number, number]; /** Kompassin häiriö 60°. */ hit?: [number, number]; seconds?: number; at?: (s: number, o: Orientation, sim: PhoneSim) => void }

/**
 * Karttaa luetaan 10 s, sitten puhelin nousee pystyyn ja katselee ympärilleen. Palauttaa suunnan virheen (°) joka hetkellä
 * näkymän avauduttua.
 */
function play(seed: number, { flaws = {}, gyro = true, jam, stuck, hit, seconds = 40, at }: Options = {}): number[] {
  const r = seeded(seed), any = (n: number): [number, number, number] => { const a = r() * 2 * Math.PI, z = r() * 2 - 1, k = Math.sqrt(1 - z * z); return [n * k * Math.cos(a), n * k * Math.sin(a), n * z]; };
  const sim = new PhoneSim({ iron: any(8), camera: any(4), zero: r() * 360, drift: 0.02, lag: 1, ...flaws }, r), o = (current = new Orientation()), web = new Browser(), errors: number[] = [];
  const p: Pose = { heading: 70, pitch: -62, roll: 0 }, within = (s: number, w?: [number, number]) => !!w && s >= w[0] && s < w[1];
  o.start();
  for (let i = 0; i < seconds * HZ; i++) {
    const s = i / HZ, t = 100 + s, up = s > 10;
    p.heading = 70 + (up ? 60 * Math.sin((s - 10) * 0.35) : 20 * Math.sin(s * 0.6)) + (r() - 0.5) * 0.3;
    p.pitch += Math.max(-2, Math.min(2, (up ? -2 : -62) - p.pitch)) + (r() - 0.5) * 0.3;
    p.roll = 8 * Math.sin(s * 0.5);
    sim.disturb = within(s, hit) ? 60 : 0;
    const c = sim.compass(p, 1 / HZ, up);
    if (within(s, jam)) continue;
    o.yaw.calm = s > 11;
    if (gyro && !within(s, stuck)) web.send('deviceorientation', browserAngles(sim.gyro(p, t)), t);
    web.send('deviceorientationabsolute', browserAngles(c), t);
    if (!gyro) web.send('deviceorientation', browserAngles(c), t, true);
    at?.(s, o, sim);
    if (s > 11 && o.yaw.ready) errors.push(deltaAngleDegrees(p.heading, o.yaw.heading));
  }
  return errors;
}
/** Suurin siirtymä sekunnissa (°): tämän pelaaja näkee hyppynä. */
const jump = (e: number[]) => Math.max(...e.slice(HZ).map((v, i) => Math.abs(deltaAngleDegrees(e[i], v))));
const worst = (e: number[]) => Math.max(...e.map(Math.abs));

// Simulaatio on raskas: julkaisupalvelin tarvitsee yli oletuksen 5 s.
describe('suunta, kun puhelin nousee pystyyn', { timeout: 60_000 }, () => {
  it('virheetön kompassi antaa oikean suunnan nostossa ja sen jälkeen', () => {
    expect(worst(play(1, { flaws: { iron: [0, 0, 0], camera: [0, 0, 0] } }))).toBeLessThan(6);
  });
  it('huono kompassi ei heiluta näkymää', () => {
    for (let seed = 1; seed <= 8; seed++) expect(jump(play(seed)), `siemen ${seed}`).toBeLessThan(8);
  });
  it('viiden sekunnin häiriö ei käännä näkymää mukanaan', () => {
    for (let seed = 1; seed <= 8; seed++) {
      const calm = play(seed), hit = play(seed, { hit: [20, 25] }), d = hit.map((v, i) => Math.abs(deltaAngleDegrees(calm[i], v)));
      expect(Math.max(...d), `siemen ${seed}`).toBeLessThan(20);
    }
  });
  it('kohdistettu suunta pysyy jumin, häiriön ja ryöminnän yli', () => {
    let done = false;
    const e = play(3, { jam: [14, 17], hit: [24, 30], seconds: 90, at: (s, o, sim) => { if (s < 12 || done) return; done = true; o.yaw.turn(deltaAngleDegrees(o.yaw.yaw, sim.offset(100 + s))); o.yaw.align(); } });
    expect(worst(e.slice(3 * HZ))).toBeLessThan(5);
  });
  it('sivun jumi nostossa ei nollaa suuntaa', () => {
    for (let seed = 1; seed <= 4; seed++) expect(jump(play(seed, { jam: [10.5, 13] })), `siemen ${seed}`).toBeLessThan(8);
  });
  it('jumittuneen gyroskoopin ajan liike luetaan kompassista ilman hyppyä', () => {
    const e = play(2, { flaws: { iron: [2, 0, 0], camera: [0, 0, 0], lag: 0.1 }, stuck: [20, 26] });
    // Ensimmäisen sekunnin aikana jumia ei vielä huomata, ja silloin puhelin ehtii kääntyä noin 20°.
    expect(worst(e.slice(11 * HZ))).toBeLessThan(12);
  });
  it('ilman gyroskooppia suunta tulee kompassista', () => {
    expect(worst(play(4, { gyro: false, flaws: { iron: [0, 0, 0], camera: [0, 0, 0], lag: 0.05 } }))).toBeLessThan(10);
    expect(current!.gyro).toBe(false);
  });
});

describe('puhelin paikallaan pöydällä', () => {
  it('gyroskoopin hiljaisuus ei käännä suuntaa, vaikka kompassi värisee', () => {
    const o = (current = new Orientation()), web = new Browser(), m = poseMatrix({ heading: 40, pitch: -88, roll: 0 });
    o.start();
    for (let i = 0; i < 300; i++) {
      const t = 10 + i / HZ;
      web.send('deviceorientation', browserAngles(turned(m, 150)), t);
      web.send('deviceorientationabsolute', browserAngles(turned(m, (i % 7) / 5)), t);
      if (i > 5) near(o.yaw.heading, 40, 3);
    }
  });
});

describe('tärinän tasoitus', () => {
  /** Puhelin on suunnassa h(s), anturissa kohinaa. Palauttaa piirretyn suunnan virheen (°). */
  const draw = (steady: Steady, h: (s: number) => number, noise: number) => {
    const r = seeded(5), out: number[] = [];
    for (let i = 0; i < 240; i++) {
      const s = i / HZ;
      steady.push(poseMatrix({ heading: h(s) + (r() - 0.5) * 2 * noise, pitch: 0, roll: 0 }), s);
      const a = steady.view(s)!;
      if (i > 60) out.push(deltaAngleDegrees(h(s), attitudeOf(rotation(a.alpha, a.beta, a.gamma)).heading));
    }
    return out;
  };
  it('paikallaan kuva rauhoittuu', () => { expect(worst(draw(new Steady(), () => 50, 1))).toBeLessThan(0.6); });
  it('käännöksessä kuva ei laahaa', () => { expect(worst(draw(new Steady(), (s) => s * 60, 0.1))).toBeLessThan(1.5); });
  it('ilman gyroskooppia tasoitus on vahvempi', () => {
    const s = new Steady();
    s.tuning = NO_GYRO;
    expect(worst(draw(s, () => 50, 6))).toBeLessThan(3);
  });
  it('kulma pysyy oikeana pohjoisen yli', () => { near(normalizeDegrees(359 + draw(new Steady(), (s) => 350 + s * 10, 0).pop()!), 359, 2); });
});

describe('tallennettu kompassin korjaus', () => {
  it('kelpaa puoli tuntia, ja vanhan version luku ohitetaan', () => {
    localStorage.setItem('tornipeli.headingOffset', '170');
    expect(Storage.loadHeadingOffset()).toBe(0);
    expect(Storage.hasAligned()).toBe(true);
    Storage.saveHeadingOffset(-12);
    expect(Storage.loadHeadingOffset()).toBe(-12);
    expect(Storage.loadHeadingOffset(Date.now() + 31 * 60_000)).toBe(0);
  });
});
