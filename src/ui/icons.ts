// 3D-kuvakkeet: kaikki yhdessä kuvassa (src/assets/icons.webp, tehdään työkalulla tools/pack-icons.py).
//
// Moottorin tekstit käyttävät edelleen emojeja symboleina ('💰❌ 60💰'). Näytöllä rich() vaihtaa ne kuvakkeiksi, ja emoji jää
// elementin tekstiksi (ruudunlukija ja testit lukevat sen). Emoji, jolle ei ole kuvaketta, näkyy sellaisenaan.
import atlasUrl from '../assets/icons.webp';
import { ICON_COLS, ICON_NAMES, ICON_ROWS } from './iconNames';

export type IconName = (typeof ICON_NAMES)[number];

/** Emojin kuvake siellä, missä paikka ei kerro tarkempaa (esim. rakennuksille ja joukoille on omat kuvansa). */
const EMOJI: Record<string, IconName> = {
  '💰': 'gold', '🪙': 'gold', '🔨': 'hammer', '🌾': 'wheat', '🔮': 'mana', '💎': 'chest',
  '❤️': 'heart', '⭐': 'star', '🔥': 'flame', '⚔️': 'swords', '🛡️': 'shield', '👑': 'crown', '💀': 'skull', '☠️': 'skull', '👥': 'army',
  '📯': 'horn', '🚩': 'banner', '📍': 'pin', '🎯': 'target', '⏳': 'hourglass', '🎲': 'dice', '⚙️': 'gear', '📖': 'book', '🗺️': 'map', '🏔️': 'mountain',
  '🧭': 'compass', '◎': 'compass', '🏗️': 'build', '✨': 'wand', '🌫️': 'fog', '👁️': 'eye', '👁': 'eye', '⚡': 'bolt', '🧿': 'orb',
  '☄️': 'fireball', '💚': 'heal', '💨': 'boot', '🌪️': 'tornado', '🌩️': 'storm', '🌠': 'meteor',
  '🏰': 'castle', '🏘️': 'village', '🪵': 'lumber', '🏛️': 'hall', '🏯': 'capitol', '🔭': 'tower', '⚒️': 'smithy', '🎖️': 'warschool', '🐴': 'horse', '🏪': 'market',
  '⛩️': 'temple', '🛒': 'market', '🏴': 'keep', '🎓': 'university', '🍺': 'inn',
  '🔱': 'spear', '🗡️': 'sword', '🦅': 'eagle', '🏹': 'archer', '🗼': 'obelisk', '🐎': 'horse', '🏇': 'knight', '🧙': 'mage', '🪨': 'catapult', '🐝': 'wasp', '🗿': 'elemental',
  '🪓': 'infantry', '🪶': 'longbow', '⚜️': 'paladin', '🔯': 'warcaster', '🧨': 'pyro', '🛞': 'trebuchet', '🕯️': 'spirit', '🗻': 'giant', '🐲': 'drake', '🦎': 'dragonling',
  '👹': 'orc', '🐺': 'wolf', '🐗': 'wolf', '🧝': 'scout', '🦌': 'elfRider', '🧌': 'ogre', '🌈': 'rainbow', '🐉': 'dragon',
  '🤴': 'king', '👺': 'orcLord', '🧝‍♀️': 'elfQueen', '🚶': 'walker', '🧱': 'shieldwall', '🔺': 'wedge',
};
const PATTERN = new RegExp(`(${Object.keys(EMOJI).sort((a, b) => b.length - a.length).join('|')})`, 'u');
const INDEX = new Map<string, number>(ICON_NAMES.map((n, i) => [n, i]));

const place = (name: IconName) => {
  const i = INDEX.get(name)!;
  return `background-size:${ICON_COLS * 100}% ${ICON_ROWS * 100}%;background-position:${((i % ICON_COLS) / (ICON_COLS - 1)) * 100}% ${(Math.floor(i / ICON_COLS) / (ICON_ROWS - 1)) * 100}%`;
};

/** Yksi kuvake (koko fontin mukaan). Oma elementtinimi, ettei osu merkkien omiin i- ja span-valitsimiin. text = emoji, jonka tilalla kuvake on. */
export function iconEl(name: IconName, text = ''): HTMLElement {
  const el = document.createElement('x-ico');
  el.className = 'ico';
  el.textContent = text;
  el.style.cssText = place(name);
  return el;
}

/** Sama merkkijonona Leafletin merkkeihin. */
export const iconHtml = (name: IconName | null, text: string) => {
  const n = name ?? EMOJI[text];
  return n ? `<x-ico class="ico" style="${place(n)}">${text}</x-ico>` : text;
};

/** Teksti, jonka emojit ovat kuvakkeina. art = koko tekstin tilalle tuleva kuvake. */
export function rich(text: string, art?: IconName | null): (Node | string)[] {
  if (art) return [iconEl(art, text)];
  return text.split(PATTERN).filter(Boolean).map((t) => (t in EMOJI ? iconEl(EMOJI[t], t) : t));
}

/** Päivittää elementin tekstin vain, kun se muuttuu. */
export function setText(el: HTMLElement, text: string, art?: IconName | null): void {
  const key = `${art ?? ''}|${text}`;
  if (el.dataset.rich === key) return;
  el.dataset.rich = key;
  el.replaceChildren(...rich(text, art));
}

let atlas: HTMLImageElement | null = null;
if (typeof Image !== 'undefined') {
  atlas = new Image();
  atlas.src = atlasUrl;
}
export const iconsReady = () => !!atlas?.complete && atlas.naturalWidth > 0;

/** Kuvake piirtopinnalle keskelle pistettä (x, y). Ennen kuvan latautumista piirretään emoji nykyisellä fontilla. */
export function drawIcon(c: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, art?: IconName | null): void {
  const n = art ?? EMOJI[text];
  if (!n || !iconsReady()) { c.fillText(text, x, y); return; }
  const i = INDEX.get(n)!, w = atlas!.naturalWidth / ICON_COLS, ht = atlas!.naturalHeight / ICON_ROWS;
  c.drawImage(atlas!, (i % ICON_COLS) * w, Math.floor(i / ICON_COLS) * ht, w, ht, x - size / 2, y - size / 2, size, size);
}
