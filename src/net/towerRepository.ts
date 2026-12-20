import type { Tower } from '../game/tower';

/**
 * Tornien tallennus ja reaaliaikainen kuuntelu. Toteutukset: paikallinen (tämä tiedosto)
 * ja MQTT (mqttTowerRepository.ts). Peli ei tiedä, kumpi on käytössä.
 */
export interface TowerRepository {
  add(gameId: string, tower: Omit<Tower, 'id'>): Promise<Tower>;
  update(gameId: string, tower: Tower): Promise<void>;
  remove(gameId: string, towerId: string): Promise<void>;
  /** Kutsutaan heti nykyisellä listalla ja aina kun lista muuttuu. Palauttaa peruutusfunktion. */
  subscribe(gameId: string, cb: (towers: Tower[]) => void): () => void;
}

/**
 * Paikallinen toteutus: localStorage + BroadcastChannel. Tornit säilyvät sivun uudelleenlatauksessa,
 * ja saman selaimen välilehdet näkevät toistensa muutokset (moninpelin testaus yhdellä koneella).
 */
export class LocalTowerRepository implements TowerRepository {
  private channel: BroadcastChannel | null;
  private listeners = new Map<string, Set<(t: Tower[]) => void>>();

  constructor(private store: Pick<Storage, 'getItem' | 'setItem'> = localStorage, shareBetweenTabs = true) {
    this.channel = shareBetweenTabs && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('tornipeli-towers') : null;
    this.channel?.addEventListener('message', (e: MessageEvent<string>) => this.notify(e.data, false));
  }

  async add(gameId: string, tower: Omit<Tower, 'id'>): Promise<Tower> {
    const t: Tower = { ...tower, id: crypto.randomUUID() };
    this.write(gameId, [...this.read(gameId), t]);
    return t;
  }

  async update(gameId: string, tower: Tower): Promise<void> {
    this.write(gameId, this.read(gameId).map((t) => (t.id === tower.id ? tower : t)));
  }

  async remove(gameId: string, towerId: string): Promise<void> {
    this.write(gameId, this.read(gameId).filter((t) => t.id !== towerId));
  }

  subscribe(gameId: string, cb: (towers: Tower[]) => void): () => void {
    let set = this.listeners.get(gameId);
    if (!set) this.listeners.set(gameId, (set = new Set()));
    set.add(cb);
    cb(this.read(gameId));
    return () => set!.delete(cb);
  }

  private key(gameId: string) {
    return `tornipeli.towers.${gameId}`;
  }

  private read(gameId: string): Tower[] {
    try {
      return JSON.parse(this.store.getItem(this.key(gameId)) ?? '[]') as Tower[];
    } catch {
      return [];
    }
  }

  private write(gameId: string, towers: Tower[]) {
    this.store.setItem(this.key(gameId), JSON.stringify(towers));
    this.notify(gameId, true);
  }

  private notify(gameId: string, broadcast: boolean) {
    const towers = this.read(gameId);
    for (const cb of this.listeners.get(gameId) ?? []) cb(towers);
    if (broadcast) this.channel?.postMessage(gameId);
  }
}
