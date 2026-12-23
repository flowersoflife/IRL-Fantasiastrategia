import type { ConnectionState, PubSub } from './pubsub';

/** Kuinka tuore vastapuolen viesti todistaa, että saman palvelimen kautta tavoittaa hänet (ms). */
const FRESH_MS = 5000;

/**
 * Usea palvelin yhtä aikaa. Kahden puhelimen on löydettävä toisensa, vaikka toisen verkko estäisi yhden palvelimen:
 * kaikkia kuunnellaan, ja lähetetään sen kautta, jolta vastapuoli viimeksi kuului (muuten kaikkien kautta).
 * Sama viesti voi tulla kahdesti, joten vastaanottaja karsii toistot (duelLink.ts).
 */
export class DualPubSub implements PubSub {
  private via = -1;
  private heard = -Infinity;
  private last: ConnectionState = 'connecting';
  private cbs: ((s: ConnectionState) => void)[] = [];

  constructor(private readonly nets: PubSub[], private readonly now: () => number = Date.now) {
    for (const n of nets) n.onState(() => {
      if (this.state === this.last) return;
      this.last = this.state;
      for (const cb of this.cbs) cb(this.last);
    });
  }

  get state(): ConnectionState {
    const all = this.nets.map((n) => n.state);
    return all.includes('online') ? 'online' : all.includes('connecting') ? 'connecting' : 'offline';
  }
  get brokerName(): string {
    return (this.nets[this.via] ?? this.nets.find((n) => n.state === 'online') ?? this.nets[0]).brokerName;
  }
  onState(cb: (s: ConnectionState) => void): void {
    this.cbs.push(cb);
  }

  publish(topic: string, payload: string, retain: boolean): void {
    for (const n of this.nets) n.publish(topic, payload, retain);
  }

  publishLive(topic: string, payload: string): void {
    const one = this.now() - this.heard < FRESH_MS ? this.nets[this.via] : null;
    for (const n of one?.state === 'online' ? [one] : this.nets) n.publishLive(topic, payload);
  }

  subscribe(filter: string, cb: (topic: string, payload: string) => void, onReady?: () => void): () => void {
    let ready = false;
    const offs = this.nets.map((n, i) => n.subscribe(filter, (t, p) => {
      this.via = i;
      this.heard = this.now();
      cb(t, p);
    }, onReady && (() => { if (!ready) { ready = true; onReady(); } })));
    return () => offs.forEach((off) => off());
  }
}
