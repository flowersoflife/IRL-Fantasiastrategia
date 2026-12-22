import { normalizeDegrees } from '../core/geo';
import { angleBetween, attitudeOf, rotation, turned, yawBetween, type Angles, type Rotation } from './attitude';
import { NO_GYRO, Steady, WITH_GYRO } from './steady';
import { YawFuser } from './yawFuser';

type Compass = { webkitCompassHeading?: number; webkitCompassAccuracy?: number };

const screenAngle = () => screen.orientation?.angle ?? 0;

/**
 * Puhelimen asento ja suunta selaimen DeviceOrientation-tapahtumista, sama kartalle ja kameranäkymälle.
 * - Android/Chrome: 'deviceorientation' (gyroskooppi) ja 'deviceorientationabsolute' (kompassi).
 * - iOS/Safari: 'deviceorientation' ja siinä webkitCompassHeading (vaatii luvan napautuksesta).
 *
 * Chrome lähettää tapahtuman vain, kun jokin kulma muuttuu 0,1°, eikä lainkaan, kun sivu on jumissa. Hiljaisuus ei siis kerro, että
 * gyroskooppi puuttuisi tai sen nollakohta olisi vaihtunut: suunta haetaan alusta vain, kun sivu on ollut piilossa.
 */
export class Orientation {
  readonly yaw = new YawFuser();
  /** Takakameran kallistus (°) ja ruudun yläreunan nousu (−1–1), ks. Attitude. */
  pitch = -90;
  up = 0;
  /** Kompassin viimeisin lukema magneettisesta pohjoisesta (°). */
  raw = 0;
  /** Gyroskooppi on käytössä. Ilman sitä kaikki liike tulee kompassista. */
  gyro = false;
  /** Kutsutaan joka lukemasta (aika sekunteina). */
  onUpdate: ((t: number) => void) | null = null;
  private readonly steady = new Steady();
  private running = false;
  private rel: Rotation | null = null;
  private lastRel = -Infinity;
  private firstAbs: number | null = null;
  /** Kompassin asento viimeisen gyroskoopin lukeman aikaan ja niiden ero. */
  private abs: Rotation | null = null;
  private mark: Rotation | null = null;
  private gap: number | null = null;

  start(): void {
    if (this.running) return;
    this.running = true;
    window.addEventListener('deviceorientation', this.onRelative as EventListener);
    window.addEventListener('deviceorientationabsolute', this.onAbsolute as EventListener);
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  stop(): void {
    this.running = false;
    window.removeEventListener('deviceorientation', this.onRelative as EventListener);
    window.removeEventListener('deviceorientationabsolute', this.onAbsolute as EventListener);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.lost();
  }

  /** Tasoitettu asento piirtoa varten (now sekunteina). Suunta on gyroskoopin omassa koordinaatistossa: lisää yaw.yaw. */
  view(now: number): Angles | null {
    return this.steady.view(now);
  }

  private onVisibility = () => { if (document.hidden) this.lost(); };

  private lost(): void {
    this.yaw.lost();
    this.steady.reset();
    this.rel = this.abs = this.mark = null;
    this.gap = this.firstAbs = null;
    this.lastRel = -Infinity;
    this.gyro = false;
  }

  private onRelative = (e: DeviceOrientationEvent & Compass) => {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    const m = rotation(e.alpha, e.beta, e.gamma), t = e.timeStamp / 1000;
    // Puhelimessa ei ole gyroskooppia: Chrome antaa kompassin asennon tässäkin.
    if (e.absolute) return this.withoutGyro(m, t);
    // Kompassi ehti ensin, ja sen asento oli jo käytössä.
    if (!this.gyro && this.rel) this.lost();
    this.gyro = true;
    this.lastRel = t;
    this.mark = this.abs;
    this.feed(m, t);
    if (typeof e.webkitCompassHeading === 'number' && !((e.webkitCompassAccuracy ?? 0) < 0)) {
      this.raw = normalizeDegrees(e.webkitCompassHeading + screenAngle());
      // iOS vaihtaa kompassin vertailusuuntaa, kun puhelin nousee pystyyn: lukema kelpaa vain kallellaan.
      if (this.pitch < -35 || !this.yaw.ready) this.yaw.compass(this.raw - attitudeOf(m, screenAngle()).heading, t, m);
    }
    this.onUpdate?.(t);
  };

  private onAbsolute = (e: DeviceOrientationEvent) => {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    const m = rotation(e.alpha, e.beta, e.gamma), t = e.timeStamp / 1000;
    this.firstAbs ??= t;
    this.abs = m;
    if (!this.gyro) {
      // Gyroskooppia odotetaan hetki, ettei suunta ala väärästä koordinaatistosta.
      if (t - this.firstAbs > 1) this.withoutGyro(m, t);
      return;
    }
    this.raw = attitudeOf(m, screenAngle()).heading;
    const moved = t - this.lastRel > 0.2 && this.mark ? angleBetween(this.mark, m) : 0;
    if (t - this.lastRel > 1 && this.gap !== null && moved > 10) {
      // Puhelin on kääntynyt, mutta gyroskooppi on jumissa: liike luetaan kompassista entisen eron läpi, joten suunta ei hyppää.
      this.feed(turned(m, -this.gap), t);
    } else {
      const c = this.rel && yawBetween(this.rel, m);
      // Gyroskoopin lukema on vanha, jos kompassi on sen jälkeen liikkunut.
      if (c === null || moved > 2) return;
      this.gap = c;
      this.yaw.compass(c, t, this.rel!);
    }
    this.onUpdate?.(t);
  };

  private withoutGyro(m: Rotation, t: number): void {
    if (this.gyro) return;
    this.feed(m, t);
    this.raw = attitudeOf(m, screenAngle()).heading;
    this.yaw.compass(0, t, m);
    this.onUpdate?.(t);
  }

  private feed(m: Rotation, t: number): void {
    const a = attitudeOf(m, screenAngle());
    this.rel = m;
    this.pitch = a.pitch;
    this.up = a.up;
    this.yaw.relative(a.heading, t);
    this.steady.tuning = this.gyro ? WITH_GYRO : NO_GYRO;
    this.steady.push(m, t);
  }
}
