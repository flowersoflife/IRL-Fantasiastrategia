/** MQTT-aiheet. Versio polussa, jotta tietomuodon voi myöhemmin vaihtaa rikkomatta vanhoja pelejä. */
const ROOT = 'irl-tornipeli/v1';

export const Topics = {
  towers: (game: string) => `${ROOT}/${game}/towers/+`,
  tower: (game: string, id: string) => `${ROOT}/${game}/towers/${id}`,
  area: (game: string) => `${ROOT}/${game}/area`,
  players: (game: string) => `${ROOT}/${game}/players/+`,
  player: (game: string, id: string) => `${ROOT}/${game}/players/${id}`,
  /** Viimeinen aihetaso (esim. tornin id). */
  last: (topic: string) => topic.slice(topic.lastIndexOf('/') + 1),
};
