import type { GeoCoordinate } from '../core/geo';

export type TeamId = 'red' | 'blue';

/** Tornin tietomalli. Tallennetaan palvelimelle sellaisenaan. */
export interface Tower {
  id: string;
  ownerId: string;
  team: TeamId;
  pos: GeoCoordinate;
  /** Vaikutussäde metreinä (aluevaltaus). */
  radius: number;
  health: number;
  createdAt: number;
}

export const TEAM_COLORS: Record<TeamId, string> = {
  red: '#eb3833',
  blue: '#3378ff',
};

export const TEAM_NAMES: Record<TeamId, string> = {
  red: 'punainen',
  blue: 'sininen',
};
