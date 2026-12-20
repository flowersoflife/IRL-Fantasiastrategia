import { Storage } from '../location/storage';
import type { TeamId } from './tower';

/** Pelaajan tunniste ja joukkue laitteella. */
export class Player {
  constructor(public id: string, public team: TeamId) {}

  static loadOrCreate(): Player {
    const p = Storage.loadPlayer();
    if (p && p.id) return new Player(p.id, p.team === 'blue' ? 'blue' : 'red');
    const np = new Player(crypto.randomUUID(), 'red');
    np.save();
    return np;
  }

  save(): void {
    Storage.savePlayer({ id: this.id, team: this.team });
  }
}
