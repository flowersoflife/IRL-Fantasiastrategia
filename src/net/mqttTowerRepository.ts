import type { Tower } from '../game/tower';
import type { PubSub } from './pubsub';
import { Topics } from './topics';
import type { TowerRepository } from './towerRepository';
import { asTower, parseJson } from './validate';

/**
 * Tornit MQTT-palvelimella: jokainen torni on oma muistettu (retained) viestinsä,
 * joten myöhemmin peliin liittyvä saa kaikki tornit heti. Poisto = tyhjä muistettu viesti.
 */
export class MqttTowerRepository implements TowerRepository {
  private games = new Map<string, { towers: Map<string, Tower>; listeners: Set<(t: Tower[]) => void>; unsub: () => void }>();

  constructor(private net: PubSub) {}

  async add(gameId: string, tower: Omit<Tower, 'id'>): Promise<Tower> {
    const t: Tower = { ...tower, id: shortId() };
    this.publish(gameId, t);
    return t;
  }

  async update(gameId: string, tower: Tower): Promise<void> {
    this.publish(gameId, tower);
  }

  async remove(gameId: string, towerId: string): Promise<void> {
    this.net.publish(Topics.tower(gameId, towerId), '', true);
  }

  subscribe(gameId: string, cb: (towers: Tower[]) => void): () => void {
    const g = this.game(gameId);
    g.listeners.add(cb);
    cb([...g.towers.values()]);
    return () => {
      g.listeners.delete(cb);
      if (g.listeners.size === 0) {
        g.unsub();
        this.games.delete(gameId);
      }
    };
  }

  private publish(gameId: string, t: Tower) {
    const { id, ...body } = t;
    this.net.publish(Topics.tower(gameId, id), JSON.stringify(body), true);
  }

  private game(gameId: string) {
    let g = this.games.get(gameId);
    if (g) return g;
    const towers = new Map<string, Tower>();
    const listeners = new Set<(t: Tower[]) => void>();
    const unsub = this.net.subscribe(Topics.towers(gameId), (topic, payload) => {
      const id = Topics.last(topic);
      if (payload === '') towers.delete(id);
      else {
        const t = asTower(parseJson(payload), id);
        if (!t) return;
        towers.set(id, t);
      }
      const list = [...towers.values()];
      for (const l of listeners) l(list);
    });
    g = { towers, listeners, unsub };
    this.games.set(gameId, g);
    return g;
  }
}

function shortId(): string {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
}
