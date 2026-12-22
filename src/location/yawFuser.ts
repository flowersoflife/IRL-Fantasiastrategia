import { deltaAngleDegrees, normalizeDegrees } from '../core/geo';
import { angleBetween, rotation, type Rotation } from './attitude';

const D2R = Math.PI / 180;
/** Ilmansuunnan lokero (°). */
const SECTOR = 30;
/** Näin kauan (s) yhden lokeron keskiarvo muistaa. */
const MEMORY = 3;
/** Kompassin paino asennon mukaan: vaakatasossa, kallellaan ja pystyssä. Pystyssä kamera on auki, ja sen magneetit ja virrat voivat häiritä kompassia. */
const TRUST = [1, 1, 0.3];
/** Kulkusuunnan paino lokeroihin verrattuna: ainoa mittaus, johon kompassin virhe ei vaikuta. */
const WALK_TRUST = 0.3;
/** Kompassin mittausvirhe ja puhelimen oman magneettikentän tavallinen suuruus, yksikkönä maan kentän vaakaosa (Suomessa 15 µT). */
const NOISE = 0.1, IRON = 0.5;
/** Lokeron ristiriita muiden kanssa (sama yksikkö), josta alkaen sen paino putoaa alle puoleen. */
const ODD = 0.15;
/** Äkillisen muutoksen jälkeen kompassia ei uskota näin pitkään aikaan (s): ohi ajava auto tai aita ehtii jäädä taakse. */
const PAUSE = 6;
/** Suunnan virhe (°), kun kompassi ei kerro mitään varmaa. */
const UNKNOWN = 45;

/**
 * Kompassin keskiarvo, kun puhelin osoittaa yhteen suuntaan yhdessä asennossa. v = [cos c, sin c, g], jossa c on kompassin ja
 * gyroskoopin ero ja g kertoo, miten puhelimen oma kenttä kääntäisi lukemaa tässä asennossa (ks. solve).
 */
interface Bin { v: number[]; w: number; t: number; trust: number; /** Kompassin virhe tässä suunnassa, kun oikea suunta tiedetään (°). */ err: number | null }

const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);
const angle = (x: number, y: number) => Math.atan2(y, x) / D2R;

/**
 * Katselusuunta kahdesta anturista. Gyroskooppi on tasainen mutta ei tiedä pohjoista, ja kompassi tietää pohjoisen mutta
 * heiluu ja voi olla kymmeniä asteita väärässä. Kaikki liike tulee gyroskoopista, ja kompassista haetaan vain niiden ero
 * (offset), joka pysyy oikeasti lähes samana.
 *
 * Ero lasketaan kaikista lähiminuuttien lukemista, ei viimeisimmästä: jokainen ilmansuunta ja asento, johon puhelin on osoittanut,
 * painaa yhtä paljon. Kompassin tavallisin virhe (puhelimen tai kuoren oma magneettisuus) kiertää puhelimen mukana, joten se
 * paljastuu ja kumoutuu, kun pelaaja katselee eri suuntiin. Kameranäkymän ollessa auki (calm) ero muuttuu vain hitaasti ja mieluiten käännöksen aikana.
 *
 * Kohdistuksen tekee pelaaja käsin tai kävely: GPS tietää, mihin suuntaan pelaaja kulkee (course). Kohdistettu suunta pitää, ja
 * kompassi korjaa siitä enää gyroskoopin ryömintää vertaamalla samaan suuntaan aiemmin mitattuun virheeseen.
 */
export class YawFuser {
  /** Kompassin virhe (°), joka on mitattu kohdistamalla. Lisätään kompassista laskettuun suuntaan. */
  bias = 0;
  /** Eranto (°): magneettisesta pohjoisesta kartan pohjoiseen. */
  declination = 0;
  /** Suunnan arvioitu virhe (°), kun sitä ei ole kohdistettu. Pienenee, kun puhelin katselee eri suuntiin. */
  error = UNKNOWN;
  aligned = false;
  /** Kameranäkymä on auki: suunta ei saa liikkua silmin nähden. */
  calm = false;
  /** Pelaaja on kohdistanut suunnan käsin: kävely ei muuta sitä. */
  private byHand = false;
  private walk: { d: number; t: number }[] = [];
  private walked: { x: number; y: number; t: number } | null = null;
  private readonly bins = new Map<number, Bin>();
  private rel: number | null = null;
  private offset: number | null = null;
  private goal: number | null = null;
  private seen = 0;
  /** Puhelimen kääntymisnopeus (°/s). */
  private rate = 0;
  private lastRel = -Infinity;
  private lastAbs = -Infinity;
  private lastMove = -Infinity;
  private solved = -Infinity;
  /** Tilanne puoli sekuntia sitten: siitä huomataan, että kompassi kääntyi, vaikka puhelin ei. */
  private before: { m: Rotation; c: number; t: number } | null = null;
  private stir = 0;
  private fast = 0;
  private quiet = -Infinity;

  get ready(): boolean { return this.rel !== null && this.offset !== null; }
  get heading(): number { return normalizeDegrees((this.rel ?? 0) + (this.offset ?? 0)); }
  /** Gyroskoopin suunnasta kartan suuntaan (°). */
  get yaw(): number { return this.offset ?? 0; }
  /** Montako ilmansuuntaa ja asentoa kompassista on mitattu. */
  get views(): number { return this.bins.size; }

  /** Gyroskoopin suunta. */
  relative(h: number, t: number): void {
    const dt = t - this.lastRel;
    if (this.rel !== null && dt > 0) {
      const r = Math.abs(deltaAngleDegrees(this.rel, h)) / dt;
      this.rate += (r - this.rate) * (1 - Math.exp(-dt / 0.15));
    }
    this.rel = h;
    this.lastRel = t;
    this.move(t);
  }

  /** Kompassin suunta magneettisesta pohjoisesta, puhelin vaakatasossa. */
  absolute(h: number, t: number): void {
    if (this.rel !== null) this.compass(h - this.rel, t, rotation(-this.rel, 0, 0));
  }

  /** Kompassin ja gyroskoopin ero c (°) samalla hetkellä. m = gyroskoopin asento. */
  compass(c: number, t: number, m: Rotation): void {
    if (this.rel === null) return;
    if (this.sudden(c, t, m) && this.offset !== null) return this.move(t);
    // Nopeassa käännöksessä kompassi laahaa perässä: lukema painaa vähän.
    const g = Math.max(1e-3, Math.min(0.1, t - this.lastAbs)) / (1 + (this.rate / 40) ** 2);
    this.lastAbs = t;
    this.seen += g;
    const pose = m[8] > 0.87 ? 0 : m[8] > 0.42 ? 1 : 2, key = pose * 100 + Math.floor(normalizeDegrees(this.rel) / SECTOR);
    let b = this.bins.get(key);
    if (!b) this.bins.set(key, b = { v: [0, 0, 0, 0, 0], w: 0, t, trust: TRUST[pose], err: null });
    b.t = t;
    b.w = Math.min(MEMORY, b.w + g);
    const x = Math.cos(c * D2R), y = Math.sin(c * D2R), k = Math.min(1, g / b.w);
    b.v = [x, y, x * m[0] + y * m[3], x * m[1] + y * m[4], x * m[2] + y * m[5]].map((n, i) => b.v[i] + (n - b.v[i]) * k);
    if (this.aligned) this.creep(b, c, g);
    else if (t - this.solved > 0.1 || this.goal === null) this.goal = this.estimate(t);
    this.offset ??= this.goal;
    this.move(t);
  }

  /** Kompassi heilahti enemmän kuin puhelimen oma liike selittää. */
  private sudden(c: number, t: number, m: Rotation): boolean {
    const b = this.before, dt = b ? t - b.t : Infinity;
    this.fast = b ? this.fast + deltaAngleDegrees(this.fast, c) * 0.1 : c;
    if (dt >= 0.5) {
      if (b && dt < 1.5) {
        const turn = angleBetween(b.m, m);
        // Kompassi laahaa, joten myös hetki sitten tehty käännös selittää muutosta.
        this.stir = Math.max(this.stir * 0.6, turn);
        // Tauon jälkeen kuunnellaan aina hetki: jatkuvasti heiluva kompassi on parempi kuin ei mitään.
        if (Math.abs(deltaAngleDegrees(b.c, this.fast)) > 6 + 0.8 * this.stir && t > this.quiet + PAUSE) this.quiet = t + PAUSE;
      }
      this.before = { m, c: this.fast, t };
    }
    return t < this.quiet;
  }

  /**
   * Magneettinen pohjoinen gyroskoopin koordinaatistossa. Kompassi näkee vaakakentän n + A b, jossa n on oikea pohjoinen, b puhelimen
   * oma kenttä ja A puhelimen asento, mutta kertoo siitä vain suunnan d. Siis d × (n + A b) = 0 jokaisessa lokerossa: haetaan
   * yksikkövektori n ja mahdollisimman pieni b, jotka toteuttavat yhtälöt parhaiten. Yhdestä suunnasta tulos on kompassin keskiarvo.
   */
  private solve(t: number): { deg: number; error: number } | null {
    const rows = [...this.bins.values()].map((b) => ({ v: b.v, k: b.trust * Math.min(1, b.w / 2) * Math.exp(-(t - b.t) / 180) }));
    if (this.walked) {
      const c = Math.atan2(this.walked.y, this.walked.x) - (this.declination + this.bias) * D2R;
      rows.push({ v: [Math.cos(c), Math.sin(c), 0, 0, 0], k: WALK_TRUST * Math.exp(-(t - this.walked.t) / 300) });
    }
    const x = rows.reduce((s, r) => s + r.k * r.v[0], 0), y = rows.reduce((s, r) => s + r.k * r.v[1], 0);
    if (x === 0 && y === 0) return null;
    let c = 0, error = UNKNOWN, fit: number[] | null = null;
    for (let round = 0; round < 3; round++) {
      const M = Array.from({ length: 5 }, () => [0, 0, 0, 0, 0]);
      for (const { v, k } of rows) {
        // Lokero, joka ei sovi muihin (auto tai aita vieressä), painaa vähän.
        const w = k / (1 + (fit ? dot(v, fit) / ODD : 0) ** 2);
        for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) M[i][j] += w * v[i] * v[j];
      }
      // Puhelimen oma kenttä pois yhtälöistä (Gaussin eliminointi): jäljelle jää 2 × 2 -matriisi pohjoiselle.
      for (let p = 4; p > 1; p--) M[p][p] += (NOISE / IRON) ** 2;
      for (let p = 4; p > 1; p--) for (let i = 0; i < p; i++) { const f = M[i][p] / M[p][p]; for (let j = 0; j < p; j++) M[i][j] -= f * M[p][j]; }
      const [[p, q], [, r]] = M, gap = Math.hypot(p - r, 2 * q);
      // Suurinta ominaisarvoa vastaa (cos c, sin c), pienintä pohjoinen (−sin c, cos c)
      c = Math.atan2(2 * q, p - r) / 2;
      if (Math.cos(c) * x + Math.sin(c) * y < 0) c += Math.PI;
      error = Math.min(UNKNOWN, Math.max(NOISE, Math.sqrt(Math.max(0, (p + r - gap) / 2))) / Math.sqrt(gap + 1e-9) / D2R);
      fit = [-Math.sin(c), Math.cos(c), 0, 0, 0];
      for (let i = 2; i < 5; i++) { let f = 0; for (let j = 0; j < i; j++) f -= M[i][j] * fit[j]; fit[i] = f / M[i][i]; }
    }
    return { deg: c / D2R, error };
  }

  /** Paras arvio gyroskoopin ja kartan erosta. */
  private estimate(t: number): number | null {
    const s = this.solve(t);
    this.solved = t;
    if (!s) return this.goal;
    this.error = s.error;
    return normalizeDegrees(s.deg + this.declination + this.bias);
  }

  /** Himmennin: siirtää suuntaa kohti arviota. */
  private move(t: number): void {
    const dt = Math.max(0, Math.min(0.1, t - this.lastMove));
    this.lastMove = t;
    if (this.aligned || this.offset === null || this.goal === null) return;
    const d = deltaAngleDegrees(this.offset, this.goal), a = Math.abs(d);
    let step = a * (1 - Math.exp(-dt / (this.seen < 1.5 ? 0.2 : 1)));
    if (this.calm) {
      // Kameranäkymässä eroa ei korjata, jos se mahtuu arvion epävarmuuteen. Muuten korjaus piiloutuu pelaajan omaan käännökseen,
      // ja paikallaan korjataan vain iso virhe, hitaasti liukuen.
      const e = Math.max(0, a - Math.max(2, 0.35 * this.error));
      step = Math.min(e / 3, (e > 5 ? e / 15 : 0) + (this.rate > 8 ? 0.1 * this.rate : 0)) * dt;
    }
    this.offset = normalizeDegrees(this.offset + Math.sign(d) * step);
  }

  /** Kohdistettu suunta: kompassi korjaa vain gyroskoopin ryömintää vertaamalla lukemaa samassa suunnassa aiemmin mitattuun virheeseen. */
  private creep(b: Bin, c: number, g: number): void {
    if (b.err === null) {
      // Virhe opitaan vasta, kun lukema on pysynyt paikallaan hetken.
      if (Math.abs(deltaAngleDegrees(angle(b.v[0], b.v[1]), c)) > 8) b.w = 0;
      else if (b.w >= 1.5) b.err = deltaAngleDegrees(this.offset!, angle(b.v[0], b.v[1]));
      return;
    }
    const d = deltaAngleDegrees(this.offset!, c - b.err);
    if (Math.abs(d) < 20) this.offset = normalizeDegrees(this.offset! + d * (1 - Math.exp(-g / 60)));
    // Iso ero ei ole ryömintää vaan häiriö (auto, aita, voimalinja): virhe opitaan alusta, eikä suunta liiku.
    else { b.err = null; b.w = 0; }
  }

  /** Kääntää katselusuuntaa käsin (° myötäpäivään). */
  turn(deg: number): void {
    this.offset = normalizeDegrees((this.offset ?? 0) + deg);
    this.lock(true);
  }

  /** Kohdistus valmis: kompassin virhe talteen seuraavaa kertaa varten. */
  align(): number {
    this.lock(true);
    return this.bias;
  }

  /** Nykyinen suunta on oikea: opetellaan, paljonko kompassi on missäkin suunnassa väärässä. */
  private lock(byHand: boolean): void {
    this.aligned = true;
    this.byHand ||= byHand;
    this.goal = this.offset;
    this.walked = null;
    for (const b of this.bins.values()) b.err = b.w >= 1 ? deltaAngleDegrees(this.offset!, angle(b.v[0], b.v[1])) : null;
    const s = this.solve(this.lastAbs);
    if (s) this.bias = deltaAngleDegrees(s.deg + this.declination, this.offset!);
  }

  /**
   * Kulkusuunta GPS:stä (°), kun pelaaja kävelee puhelin edessään. t on GPS:n oma aika, eri kello kuin antureilla.
   * Tasainen kulku on yksi mittaus muiden joukossa, mutta jos suunta on usean sekunnin ajan samalla tavalla reilusti pielessä,
   * kompassi on väärässä ja suunta käännetään heti. Palauttaa silloin true.
   */
  course(deg: number, t: number): boolean {
    if (!this.ready || this.byHand) return false;
    if (this.walk.length && t - this.walk[this.walk.length - 1].t > 4) this.walk = [];
    this.walk.push({ d: deltaAngleDegrees(this.heading, deg) * D2R, t });
    while (t - this.walk[0].t > 10) this.walk.shift();
    const n = this.walk.length;
    if (n < 5 || t - this.walk[0].t < 5) return false;
    const x = this.walk.reduce((s, w) => s + Math.cos(w.d), 0) / n, y = this.walk.reduce((s, w) => s + Math.sin(w.d), 0) / n;
    const off = angle(x, y);
    // Hajonta yli noin 25°: pelaaja kääntyilee tai katselee ympärilleen, joten erosta ei voi päätellä mitään.
    if (Math.hypot(x, y) < 0.9) return false;
    if (Math.abs(off) < 35) {
      if (this.aligned) this.offset = normalizeDegrees(this.offset! + off * 0.1);
      else {
        const c = (this.offset! + off) * D2R, k = this.walked ? 0.2 : 1, w = this.walked ?? { x: 0, y: 0 };
        this.walked = { x: w.x + (Math.cos(c) - w.x) * k, y: w.y + (Math.sin(c) - w.y) * k, t: this.lastRel };
      }
      return false;
    }
    this.offset = normalizeDegrees(this.offset! + off);
    this.walk = [];
    this.lock(false);
    return true;
  }

  /** Kompassin korjaus käsin (°). */
  setBias(deg: number): void {
    this.reset();
    this.bias = deg;
    if (this.offset !== null) this.offset = this.goal = normalizeDegrees(this.offset + deg);
  }

  /** Takaisin pelkkään kompassiin. */
  reset(): void {
    this.bias = 0;
    this.aligned = this.byHand = false;
    this.walk = [];
    this.walked = null;
    if (this.offset !== null) this.offset = this.goal = this.estimate(this.lastAbs);
  }

  /** Anturit olivat pysähdyksissä (sivu piilossa): gyroskoopin nollakohta voi olla uusi, joten suunta haetaan alusta. Kompassin korjaus säilyy. */
  lost(): void {
    this.bins.clear();
    this.rel = this.offset = this.goal = this.walked = null;
    this.aligned = this.byHand = false;
    this.walk = [];
    this.seen = this.rate = 0;
    this.lastRel = this.lastAbs = this.lastMove = this.solved = -Infinity;
    this.error = UNKNOWN;
    this.before = null;
    this.stir = 0;
    this.quiet = -Infinity;
  }
}
