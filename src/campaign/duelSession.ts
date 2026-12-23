// Kaveripelin kulku kahden laitteen välillä. Isäntä laskee pelin ja lähettää tilan kaksi kertaa sekunnissa, kaveri
// lähettää sijaintinsa ja käskynsä. Käskyt ja ilmoitukset lähetetään uudelleen, kunnes toinen on kuitannut ne.
// Peli etenee vain, kun molempien näyttö on auki ja yhteys toimii: kumpikaan ei voi hävitä puhelimen ollessa taskussa.
import type { GameArea } from '../core/gameArea';
import type { Vec2 } from '../core/geo';
import { DuelLink } from '../net/duelLink';
import type { PubSub } from '../net/pubsub';
import { GUEST_FID, HOST_FID, readSnapshot, readWorld, RemoteGame, runAction, short, snapshot, worldOf, type Action, type World } from './duel';
import { RACE_IDS, type Game, type RaceId } from './rules';
import type { Fx } from './visualTypes';

/** Viestien muoto: eri versiot eivät pelaa keskenään. */
const PROTO = 1;
/** Kuinka usein tila lähtee pelin aikana ja muuten (ms), ja milloin hiljaisuus tarkoittaa, että toinen on poissa. */
const SEND_MS = 500, IDLE_MS = 1000, AWAY_MS = 6000;
/** Kaverin merkki itsestään (ms), kentän uudelleenlähetyksen väli ja efektien enimmäismäärä viestissä. */
const BEAT_MS = 1000, WORLD_MS = 4000, MAX_FX = 80;
const OLD = 'Pelin versiot eroavat: päivittäkää sivu molemmilla laitteilla';

type Note = [id: number, text: string];

/** Isäntä: laskee pelin ja toteuttaa kaverin käskyt. */
export class DuelHost {
  readonly fid = HOST_FID;
  readonly guest = false as const;
  private readonly link: DuelLink;
  private game: Game | null = null;
  private world: World | null = null;
  private seen = -Infinity;
  private hid = false;
  private stale = false;
  private sentAt = -Infinity;
  private worldAt = -Infinity;
  private needsWorld = false;
  private hidden = false;
  /** Mistä lähtien peli on odottanut kaveria (0 = ei odota). */
  private since = 0;
  private fx: Fx[] = [];
  private notes: Note[] = [];
  private noteId = 0;
  /** Viimeisin toteutettu käsky: edellisen pelin myöhästynyt käsky ei saa vaikuttaa uuteen peliin. */
  private act0 = 0;
  private busy = false;

  constructor(net: PubSub, room: string, key: CryptoKey, private readonly now: () => number = Date.now) {
    this.link = new DuelLink(net, room, key, 'host', (m) => this.receive(m));
  }

  get sent() { return this.link.sent; }
  /** Kaveri on linjoilla ja hänen näyttönsä on auki. */
  get here(): boolean { return this.now() - this.seen < AWAY_MS && !this.hid; }

  /** Uusi tai jatkettu peli. */
  attach(game: Game, area: GameArea): void {
    if (this.game === game) return;
    this.game = game;
    this.world = worldOf(area, game.s);
    this.fx = [];
    this.notes = [];
    if (game.s.duel) game.s.duel.act = this.act0 = Math.max(this.act0, game.s.duel.act);
    // Peli oli kiinni: molemmat ovat voineet sillä aikaa kävellä.
    this.since = game.s.phase === 'play' ? game.s.savedAt ?? this.now() : 0;
  }

  /** Saako peli edetä nyt? Tauon jälkeen molempien komentajat saavat kävellä sen, mitä pelaajat kävelivät tauolla. */
  running(): boolean {
    const g = this.game;
    if (!g || g.s.phase !== 'play') return false;
    if (!this.here) { this.since ||= this.now(); return false; }
    if (this.since) {
      const pause = (this.now() - this.since) / 1000;
      this.since = 0;
      if (pause > 2) for (const fid of [HOST_FID, GUEST_FID]) g.catchUp(fid, pause);
    }
    return true;
  }

  /** Miksi peli odottaa (tilariville), tai null. */
  status(): string | null {
    if (this.stale) return `⚠️ ${OLD}`;
    const g = this.game;
    if (!g || g.s.phase !== 'play' || this.here) return null;
    return this.now() - this.seen < AWAY_MS ? '⏸️ Peli odottaa: kaverin näyttö on kiinni' : '⏸️ Peli odottaa: kaveriin ei ole yhteyttä';
  }

  /** Jokaisen kuvan jälkeen: uudet efektit ja ilmoitukset talteen, ja tila matkaan ajallaan. */
  frame(fx: readonly Fx[]): void {
    const g = this.game, t = this.now();
    if (fx.length) this.fx.push(...fx);
    if (this.fx.length > MAX_FX) this.fx.splice(0, this.fx.length - MAX_FX);
    if (!g || t - this.seen > AWAY_MS || this.busy || t - this.sentAt < (g.s.phase === 'play' && this.here ? SEND_MS : IDLE_MS)) return;
    this.flush();
  }

  /** Moottorin ilmoitukset ennen kuin näkymä kuluttaa ne. */
  collect(events: readonly { text: string; fid: number }[]): void {
    for (const e of events) if (e.fid === GUEST_FID || e.fid === -1) this.note(e.text);
  }

  private note(text: string): void {
    this.noteId = Math.max(this.now(), this.noteId + 1);
    this.notes.push([this.noteId, text]);
    if (this.notes.length > 12) this.notes.shift();
  }

  setHidden(on: boolean): void {
    this.hidden = on;
    if (on && this.game?.s.phase === 'play') this.since ||= this.now();
    if (this.now() - this.seen < AWAY_MS) this.flush();
  }

  private flush(): void {
    const g = this.game, t = this.now();
    if (!g) return;
    this.sentAt = t;
    // Asetuksia valitseva isäntä ei ole vielä perustanut linnaansa: kaveri odottaa.
    const ready = !!g.s.duel && (g.s.phase !== 'setup' || !!g.castleOf(HOST_FID));
    const withWorld = this.needsWorld && t - this.worldAt > WORLD_MS;
    if (withWorld) { this.worldAt = t; this.needsWorld = false; }
    this.busy = true;
    void this.link.send({
      p: PROTO, hid: this.hidden, state: ready ? snapshot(g.s) : null, ack: g.s.duel?.act ?? 0, lag: ready ? g.lagging(GUEST_FID) : null, fx: this.fx, notes: this.notes,
      ...(withWorld ? { world: this.world } : {}),
    }, short).then(() => { this.busy = false; });
    this.fx = [];
  }

  private receive(m: Record<string, unknown>): void {
    if (typeof m.who !== 'string' || !m.who || m.who.length > 64) return;
    this.stale = m.p !== PROTO;
    const g = this.game, d = g?.s.duel;
    // Kolmas laite näkee tilasta, että peli on täynnä.
    if (d?.guest && d.guest !== m.who) { if (m.need === true) this.needsWorld = true; return this.flush(); }
    this.seen = this.now();
    this.hid = m.hid === true;
    if (m.need === true) this.needsWorld = true;
    if (typeof m.note === 'number') this.notes = this.notes.filter(([id]) => id > (m.note as number));
    if (this.stale || !g || !d || !g.castleOf(HOST_FID)) return;
    const pos = m.pos as Vec2 | null, at = pos && Number.isFinite(pos.x) && Number.isFinite(pos.y) ? { x: pos.x, y: pos.y } : null;
    g.paceOf.set(GUEST_FID, m.desk === true ? 1.8 : 1);
    if (at) { if (g.s.phase === 'setup') g.moveCommander(GUEST_FID, at); else if (d.guest) g.followPlayer(GUEST_FID, at); }
    let did = false;
    for (const item of Array.isArray(m.acts) ? m.acts.slice(0, 50) : []) {
      const [n, a] = Array.isArray(item) ? item as [unknown, unknown] : [];
      if (typeof n !== 'number' || !Number.isFinite(n) || n <= d.act) continue;
      d.act = this.act0 = n;
      did = true;
      const why = this.act(g, m.who, a as Action, m.desk === true);
      if (why) this.note(why);
    }
    if (did) this.flush();
  }

  private act(g: Game, who: string, a: Action, desk: boolean): string | null {
    if (a?.a !== 'join') return g.s.duel!.guest === who ? runAction(g, GUEST_FID, a) : '❓';
    if (g.s.phase !== 'setup' || g.castleOf(GUEST_FID)) return null;
    if (!RACE_IDS.includes(a.race as RaceId) || !Number.isFinite(a.x) || !Number.isFinite(a.y)) return '❓';
    // Tietokoneella pelaava aloittaa valitsemastaan paikasta, kävelijä käskyn kantaman sisältä.
    if (desk) g.moveCommander(GUEST_FID, a);
    const why = g.whyNotBuild(GUEST_FID, 'castle', a);
    if (why) return why;
    g.s.duel!.guest = who;
    g.setRace(GUEST_FID, a.race as RaceId);
    return g.build(GUEST_FID, 'castle', { x: a.x, y: a.y });
  }
}

/** Mitä kaverin laitteella tapahtui: näkymä ja kartta kuuntelevat näitä. */
export interface GuestEvents {
  /** Kenttä saapui. */
  area(a: GameArea): void;
  /** Uusi peli, pelin alku tai hylätty linnan paikka: näkymä rakennetaan uudelleen. */
  game(g: RemoteGame): void;
}

/** Kaveri: näyttää isännän pelin ja lähettää omat käskyt. */
export class DuelGuest {
  readonly fid = GUEST_FID;
  readonly guest = true as const;
  private readonly link: DuelLink;
  private game: RemoteGame | null = null;
  private world: World | null = null;
  private seen = -Infinity;
  private started = false;
  private hostHid = false;
  private full = false;
  private stale = false;
  private hidden = false;
  private pos: Vec2 | null = null;
  private desk = false;
  private acts: [number, Action][] = [];
  private n = 0;
  private lastNote = 0;
  private fresh = false;
  private joining = 0;
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(net: PubSub, room: string, key: CryptoKey, private readonly me: string, private readonly on: GuestEvents, private readonly now: () => number = Date.now) {
    this.link = new DuelLink(net, room, key, 'guest', (m) => this.receive(m));
    this.timer = setInterval(() => this.beat(), BEAT_MS);
    this.beat();
  }

  /** Linnan paikka on lähetetty, ja isännän vastaus puuttuu. */
  get waiting(): boolean { return this.joining > 0; }

  update(pos: Vec2 | null, desk: boolean): void {
    this.pos = pos;
    this.desk = desk;
  }

  setHidden(on: boolean): void {
    this.hidden = on;
    this.beat();
  }

  /** Oliko uusi tila tullut edellisen kysymyksen jälkeen? */
  take(): boolean {
    const f = this.fresh;
    this.fresh = false;
    return f;
  }

  status(): string | null {
    if (this.full) return '🚫 Pelissä on jo kaksi pelaajaa. Pyydä uusi kutsu.';
    if (this.stale) return `⚠️ ${OLD}`;
    if (!this.started) return null;
    if (this.now() - this.seen > AWAY_MS) return '⏸️ Peli odottaa: kaveriin ei ole yhteyttä';
    return this.hostHid && this.game?.s.phase === 'play' ? '⏸️ Peli odottaa: kaverin näyttö on kiinni' : null;
  }

  /** Teksti odotusruutuun ennen peliä. */
  hint(): string {
    if (this.now() - this.seen > AWAY_MS) return 'Yhdistetään kaverin peliin. Pyydä kaveria pitämään peli auki.';
    return this.world ? 'Yhteys toimii. Kaveri valitsee vielä asetuksia.' : 'Yhteys toimii. Kenttä latautuu.';
  }

  dispose(): void {
    clearInterval(this.timer);
    this.link.dispose();
  }

  private send = (a: Action): number => {
    this.n = Math.max(this.now(), this.n + 1);
    this.acts.push([this.n, a]);
    if (a.a === 'join') this.joining = this.n;
    this.beat();
    return this.n;
  };

  private beat(): void {
    void this.link.send({ p: PROTO, who: this.me, pos: this.pos, desk: this.desk, hid: this.hidden, need: !this.world, note: this.lastNote, acts: this.acts }, short);
  }

  private receive(m: Record<string, unknown>): void {
    this.stale = m.p !== PROTO;
    if (this.stale) return;
    if (this.full) return;
    this.seen = this.now();
    this.started = true;
    this.hostHid = m.hid === true;
    const s = readSnapshot(m.state);
    if (s?.duel!.guest && s.duel!.guest !== this.me) { this.full = true; return; }
    if (!this.world) {
      const w = readWorld(m.world);
      if (!w) return;
      this.world = w.world;
      this.on.area(w.area);
    }
    if (!s) return;   // isäntä valitsee vielä asetuksia; edellisen pelin loppuruutu jää näkyviin
    const ack = typeof m.ack === 'number' ? m.ack : 0;
    this.acts = this.acts.filter(([n]) => n > ack);
    const old = this.game, was = old?.s.phase;
    if (!old || old.s.duel?.run !== s.duel!.run) {
      this.game = new RemoteGame(this.world, s, this.send);
      this.joining = 0;
    } else old.receive(s, ack, readLag(m.lag));
    const g = this.game!;
    for (const x of Array.isArray(m.notes) ? m.notes as Note[] : []) {
      if (!Array.isArray(x) || typeof x[0] !== 'number' || typeof x[1] !== 'string' || x[0] <= this.lastNote) continue;
      this.lastNote = x[0];
      g.events.push({ text: x[1], fid: GUEST_FID });
    }
    if (Array.isArray(m.fx)) g.fx.push(...(m.fx as Fx[]).filter((f) => f && typeof f.kind === 'string' && Number.isFinite(f.x) && Number.isFinite(f.y) && Number.isInteger(f.side)).slice(0, MAX_FX));
    this.fresh = true;
    const refused = this.joining > 0 && ack >= this.joining && !g.castleOf(GUEST_FID);
    if (ack >= this.joining) this.joining = 0;
    if (g !== old || was === 'setup' && g.s.phase !== 'setup' || refused) this.on.game(g);
  }
}

function readLag(v: unknown): ReturnType<Game['lagging']> {
  const l = v as ReturnType<Game['lagging']>, ok = (p: Vec2 | undefined) => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
  return l && ok(l.to) && Array.isArray(l.route) && l.route.every(ok) && Number.isFinite(l.left) ? l : null;
}
