import { describe, expect, it } from 'vitest';
import { deltaAngleDegrees } from '../core/geo';
import { attitude, declination } from '../location/attitude';
import { focalPixels, PoseSwitch, sunPosition, verticalFov, WalkGuard } from './optics';
import { YawFuser } from '../location/yawFuser';

const near = (a: number, b: number, tol = 0.01) => expect(Math.abs(deltaAngleDegrees(a, b))).toBeLessThan(tol);

describe('puhelimen asento', () => {
  it('vaakatasossa suunta on 360 − alpha ja kamera osoittaa maahan', () => {
    const a = attitude(270, 0, 0);
    near(a.heading, 90);
    expect(a.pitch).toBeCloseTo(-90);
  });
  it('suunta ei hyppää, kun puhelin kallistuu pystyasennon yli', () => {
    // Sama suunta (itä) juuri ennen pystyasentoa ja sen jälkeen, kun selain ilmoittaa kulmat toisin päin
    near(attitude(270, 80, 0).heading, 90);
    near(attitude(270, 100, 0).heading, 90);
    near(attitude(90, 80, 180).heading, attitude(270, 100, 0).heading);
    expect(attitude(270, 90, 0).pitch).toBeCloseTo(0);
    expect(attitude(270, 60, 0).pitch).toBeCloseTo(-30);
  });
  it('näytön kierto huomioidaan vaakatasossa ja pystyssä', () => {
    near(attitude(0, 0, 0, 90).heading, 90);
    // Vaaka-asento pystyssä: laitteen oikea reuna ylhäällä (gamma −90), kamera katsoo laitteen −z-suuntaan
    const a = attitude(0, 0, -90, 90);
    expect(a.pitch).toBeCloseTo(0);
    near(a.heading, 90);
  });
  it('eranto Suomessa', () => {
    expect(declination({ lat: 60.4, lon: 25.1 })).toBeCloseTo(10.65, 0);
    expect(declination({ lat: 69.9, lon: 27 })).toBeCloseTo(15.86, 0);
    expect(declination({ lat: 40, lon: 0 })).toBe(0);
  });
});

describe('asennon vaihto', () => {
  it('vaihtaa vasta selvästä asennosta ja hetken jälkeen', () => {
    const s = new PoseSwitch();
    // Kartan lukuasento ei avaa näkymää
    s.update(-30, 0);
    expect(s.update(-30, 5)).toBe(false);
    expect(s.update(-10, 6)).toBe(false);
    expect(s.update(-10, 6.3)).toBe(false);
    expect(s.update(-10, 6.7)).toBe(true);
    s.update(-30, 7);
    expect(s.update(-30, 9)).toBe(false);
    s.update(-45, 10);
    expect(s.update(-45, 10.3)).toBe(true);
    expect(s.upright).toBe(false);
  });
  it('ylösalaisin tai kyljellään oleva puhelin ei avaa näkymää', () => {
    const s = new PoseSwitch(), pocket = attitude(0, -90, 0);
    expect(pocket.up).toBeCloseTo(-1);
    s.update(pocket.pitch, 0, pocket.up);
    expect(s.update(pocket.pitch, 2, pocket.up)).toBe(false);
    expect(attitude(0, 90, 0).up).toBeCloseTo(1);
    expect(attitude(0, 0, -90, 90).up).toBeCloseTo(1);
  });
});

describe('katselusuunta', () => {
  /** Puhelin pyörii, gyroskoopin nollakohta on 100° sivussa ja kompassi näyttää err astetta väärin. */
  const run = (f: YawFuser, from: number, to: number, err: number, drift = 0) => {
    const n = Math.round((to - from) * 20);
    for (let i = 0; i < n; i++) {
      const t = from + i / 20;
      const h = 40 + Math.sin(t) * 30;
      f.relative(h - 100 + drift * t, t);
      f.absolute(h + err, t);
    }
    return 40 + Math.sin(to - 0.05) * 30;
  };
  it('kohdistus poistaa kompassin virheen ja pysyy', () => {
    const f = new YawFuser();
    near(run(f, 0, 10, 15) + 15, f.heading, 1);
    f.turn(-15);
    f.align();
    expect(f.bias).toBeCloseTo(-15, 0);
    near(run(f, 10, 60, 15), f.heading, 1);
  });
  it('kohdistettu suunta ei seuraa kompassin häiriötä mutta korjaa ryömintää', () => {
    const f = new YawFuser();
    run(f, 0, 5, 0);
    f.align();
    near(run(f, 5, 30, 90), f.heading, 1);
    near(run(f, 30, 330, 0, 0.03), f.heading, 5);
  });
  /** Kävelee suuntaan 40° ± 30° heilahdellen; GPS antaa todellisen kulkusuunnan (kohina ±10°) kerran sekunnissa. */
  const stroll = (f: YawFuser, from: number, to: number, err: number, skew = 0) => {
    let fixed = 0;
    for (let s = from; s < to; s++) if (f.course(run(f, s, s + 1, err) + skew + (s % 2 ? 10 : -10), s + 1)) fixed++;
    return fixed;
  };
  it('kävely korjaa väärinpäin olevan kompassin ja korjaus pysyy', () => {
    const f = new YawFuser();
    run(f, 0, 3, 170);
    expect(stroll(f, 3, 15, 170)).toBe(1);
    near(run(f, 15, 40, 170), f.heading, 12);
    near(f.bias, -170, 12);
    // Kompassi toipuu: kohdistettu suunta ei käänny takaisin
    near(run(f, 40, 60, 0), f.heading, 12);
  });
  it('kävely ei muuta kunnossa olevaa eikä käsin kohdistettua suuntaa', () => {
    const f = new YawFuser();
    run(f, 0, 3, 15);
    expect(stroll(f, 3, 20, 15)).toBe(0);
    f.align();
    expect(stroll(f, 20, 40, 15, 90)).toBe(0);
  });
  it('tasainen kävely tarkentaa kompassia hyppäämättä, vaikka GPS:n kello on eri', () => {
    const f = new YawFuser();
    run(f, 0, 3, 25);
    for (let s = 3; s < 40; s++) expect(f.course(run(f, s, s + 1, 25), 1.8e9 + s)).toBe(false);
    near(run(f, 40, 45, 25), f.heading, 15);
  });
  it('kävely ei korjaa, jos kulkusuunta vaihtelee', () => {
    const f = new YawFuser();
    run(f, 0, 3, 0);
    for (let s = 3; s < 30; s++) { const h = run(f, s, s + 1, 0); expect(f.course(h + 120 * Math.sin(s), s + 1)).toBe(false); }
  });
  it('korjaus nollataan ja asetetaan käsin', () => {
    const f = new YawFuser();
    f.setBias(20);
    near(run(f, 0, 3, -20), f.heading, 1);
    f.setBias(0);
    near(run(f, 3, 30, 0), f.heading, 1);
  });
  it('jumi ei nollaa kohdistusta, mutta piilossa olon jälkeen suunta haetaan uudelleen kompassista', () => {
    const f = new YawFuser();
    near(run(f, 0, 5, 15) + 15, f.heading, 1);
    f.turn(-15);
    near(run(f, 9, 12, 15), f.heading, 1);
    expect(f.aligned).toBe(true);
    f.reset();
    f.lost();
    f.relative(200, 60);
    expect(f.ready).toBe(false);
    f.absolute(10, 60);
    near(f.heading, 10);
    expect(f.aligned).toBe(false);
  });
});

describe('kameran kuvakulma', () => {
  it('pystynäytöllä pitkä sivu on pystyssä ja leveä näyttö rajaa kuvaa', () => {
    expect(verticalFov(focalPixels(720, 1280, 360, 640, 65), 640)).toBeCloseTo(65);
    expect(verticalFov(focalPixels(720, 1280, 400, 860, 65), 860)).toBeCloseTo(65);
    expect(verticalFov(focalPixels(720, 1280, 640, 640, 65), 640)).toBeLessThan(45);
  });
});

describe('kävely', () => {
  it('peittää kävellessä, ei yksittäisestä hypystä, ja avaa pysähtyessä', () => {
    const g = new WalkGuard();
    g.update({ x: 0, y: 0 }, 0, 0);
    expect(g.update({ x: 3, y: 0 }, 2, 1)).toBe(false);
    g.update({ x: 3, y: 0 }, 0, 2);
    g.update({ x: 4, y: 0 }, 1.3, 3);
    expect(g.update({ x: 5, y: 0 }, 1.3, 4)).toBe(true);
    g.update({ x: 5, y: 0 }, 0, 5);
    expect(g.update({ x: 5, y: 0 }, 0, 6)).toBe(false);
  });
  it('avaa, kun sijainti lakkaa päivittymästä kävelyn jälkeen', () => {
    const g = new WalkGuard();
    for (let t = 0; t <= 4; t++) g.update({ x: t * 1.3, y: 0 }, 1.3, t);
    expect(g.walking).toBe(true);
    g.rest();
    expect(g.walking).toBe(false);
    expect(g.update({ x: 5.2, y: 0 }, 0, 60)).toBe(false);
  });
  it('toimii ilman laitteen vauhtia', () => {
    const g = new WalkGuard();
    for (let t = 0; t <= 8; t++) g.update({ x: t * 1.3, y: 0 }, null, t);
    expect(g.walking).toBe(true);
  });
});

describe('aurinko', () => {
  it('on etelässä keskipäivällä ja matalalla talvipäivänseisauksena', () => {
    // Helsinki 21.12.2026: aurinko etelässä noin klo 12.18 Suomen aikaa, korkeus 90 − 60,17 − 23,44 = 6,4°
    const s = sunPosition(new Date('2026-12-21T10:18:00Z'), { lat: 60.17, lon: 24.94 });
    near(s.azimuth, 180, 1);
    expect(s.altitude).toBeCloseTo(6.4, 0);
  });
  it('nousee idästä päiväntasauksena', () => {
    const s = sunPosition(new Date('2026-03-20T04:20:00Z'), { lat: 60.17, lon: 24.94 });
    near(s.azimuth, 90, 3);
    expect(Math.abs(s.altitude)).toBeLessThan(2);
  });
});
