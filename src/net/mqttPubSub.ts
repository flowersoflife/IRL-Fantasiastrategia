import mqtt, { type MqttClient } from 'mqtt';
import { topicMatches, type ConnectionState, type PubSub } from './pubsub';

/** Julkiset MQTT-palvelimet (WebSocket + TLS). Ensimmäinen ensisijainen, muut varalla. */
export const BROKERS = [
  { name: 'HiveMQ', url: 'wss://broker.hivemq.com:8884/mqtt' },
  { name: 'EMQX', url: 'wss://broker.emqx.io:8084/mqtt' },
];

/** Kuinka kauan muistettuja viestejä odotetaan tilauksen kuittauksen jälkeen. */
const RETAINED_GRACE_MS = 1200;

/**
 * Yhteys julkiseen MQTT-palvelimeen. Jos ensisijainen ei vastaa, vaihdetaan seuraavaan.
 * Tilaukset muistetaan ja tehdään uudelleen palvelimen vaihtuessa tai yhteyden palatessa.
 */
export class MqttPubSub implements PubSub {
  state: ConnectionState = 'connecting';
  brokerName = BROKERS[0].name;

  private client: MqttClient | null = null;
  private brokerIndex = 0;
  private failures = 0;
  private stateCbs: ((s: ConnectionState) => void)[] = [];
  private subs = new Set<{ filter: string; cb: (topic: string, payload: string) => void; onReady?: () => void }>();

  constructor(private brokers = BROKERS) {
    this.connect();
  }

  onState(cb: (s: ConnectionState) => void): void {
    this.stateCbs.push(cb);
  }

  publish(topic: string, payload: string, retain: boolean): void {
    // mqtt.js jonottaa viestit, jos yhteys on hetken poikki.
    this.client?.publish(topic, payload, { qos: 1, retain });
  }

  publishLive(topic: string, payload: string): void {
    if (this.client?.connected) this.client.publish(topic, payload, { qos: 0, retain: false });
  }

  subscribe(filter: string, cb: (topic: string, payload: string) => void, onReady?: () => void): () => void {
    const sub = { filter, cb, onReady };
    this.subs.add(sub);
    if (this.client?.connected) this.doSubscribe(sub);
    return () => {
      this.subs.delete(sub);
      if (![...this.subs].some((s) => s.filter === filter)) this.client?.unsubscribe(filter);
    };
  }

  private connect() {
    const b = this.brokers[this.brokerIndex];
    this.brokerName = b.name;
    this.setState('connecting');
    const client = mqtt.connect(b.url, {
      clientId: 'tornipeli_' + Math.random().toString(36).slice(2, 10),
      clean: true,
      keepalive: 30,
      connectTimeout: 8000,
      reconnectPeriod: 3000,
    });
    this.client = client;

    client.on('connect', () => {
      this.failures = 0;
      this.setState('online');
      for (const s of this.subs) this.doSubscribe(s);
    });
    client.on('message', (topic, buf) => {
      const payload = buf.toString();
      for (const s of this.subs) if (topicMatches(s.filter, topic)) s.cb(topic, payload);
    });
    client.on('offline', () => this.setState('offline'));
    client.on('error', (e) => console.warn('MQTT-virhe', b.name, e.message));
    client.on('reconnect', () => {
      this.setState('connecting');
      // Kaksi epäonnistunutta yritystä peräkkäin -> kokeillaan seuraavaa palvelinta.
      if (++this.failures >= 2 && this.brokers.length > 1) this.switchBroker();
    });
  }

  private switchBroker() {
    const old = this.client;
    this.client = null;
    old?.end(true);
    this.brokerIndex = (this.brokerIndex + 1) % this.brokers.length;
    this.failures = 0;
    this.connect();
  }

  private doSubscribe(sub: { filter: string; onReady?: () => void }) {
    this.client?.subscribe(sub.filter, { qos: 1 }, (err) => {
      if (err) console.warn('Tilaus epäonnistui', sub.filter, err.message);
      else if (sub.onReady) setTimeout(sub.onReady, RETAINED_GRACE_MS);
    });
  }

  private setState(s: ConnectionState) {
    if (this.state === s) return;
    this.state = s;
    for (const cb of this.stateCbs) cb(s);
  }
}
