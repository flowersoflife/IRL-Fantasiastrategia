// Kartan rakennukset ja kohteet pieninä kuvituksina: musteääriviiva ja valo vasemmalta kuten pergamenttikartassa,
// katot ja liput valtakunnan värissä. Kuva piirretään kerran per rakennus, väri ja taso ja näytetään sen jälkeen
// tavallisena <img>-kuvana, joten kartta ei piirrä niitä uudelleen pelin aikana.
import type { BuildingType } from './content';

const INK = '#2e1c12', STONE = '#cbbd9f', STONE_LIT = '#ece0c2', STONE_DARK = '#8f8068';
const WOOD = '#8a5a30', WOOD_LIT = '#b98250', WOOD_DARK = '#5c3a1e', GLOW = '#ffd76a', GOLD = '#f2c14a', GRASS = '#7f9a48';
/** Piirtoalue on 100 × 100, maanpinta korkeudella 84. */
const BOX = 100, GROUND = 84, PIXELS = 224;

type C = CanvasRenderingContext2D;
type P = [number, number];

/** Väri kohti mustaa (k < 0) tai valkoista (k > 0). */
export function shade(hex: string, k: number): string {
  const v = parseInt(hex.slice(1), 16), to = k < 0 ? 0 : 255, a = Math.abs(k);
  return '#' + [16, 8, 0].map((s) => Math.round(((v >> s) & 255) * (1 - a) + to * a).toString(16).padStart(2, '0')).join('');
}

function poly(c: C, pts: P[], fill: string, ink = true): void {
  c.beginPath();
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
  c.fillStyle = fill;
  c.fill();
  if (ink) c.stroke();
}
function oval(c: C, x: number, y: number, rx: number, ry: number, fill: string, ink = true): void {
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  c.fillStyle = fill;
  c.fill();
  if (ink) c.stroke();
}
const rect = (c: C, x: number, y: number, w: number, h: number, fill: string, ink = true) => poly(c, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], fill, ink);
function line(c: C, x1: number, y1: number, x2: number, y2: number, color = INK, w = 1.4): void {
  const old = c.lineWidth, ink = c.strokeStyle;
  c.strokeStyle = color;
  c.lineWidth = w;
  c.beginPath();
  c.moveTo(x1, y1);
  c.lineTo(x2, y2);
  c.stroke();
  c.lineWidth = old;
  c.strokeStyle = ink;
}
/** Maa rakennuksen alla: varjo oikealle ja ruohoinen tontti. */
function ground(c: C, rx: number, y = GROUND): void {
  oval(c, 52.5, y + 3, rx + 1, rx * 0.28, 'rgba(35,20,8,.35)', false);
  oval(c, 50, y, rx, rx * 0.27, GRASS, false);
  oval(c, 47, y - 1, rx * 0.8, rx * 0.18, '#a3b562', false);
}
/** Kiviseinä: valoisa vasen reuna, varjo oikealla ja muutama kivi. */
function wall(c: C, x: number, y: number, w: number, h: number, body = STONE, lit = STONE_LIT, dark = STONE_DARK): void {
  rect(c, x, y, w, h, body, false);
  rect(c, x, y, w * 0.3, h, lit, false);
  rect(c, x + w * 0.72, y, w * 0.28, h, dark, false);
  if (body === STONE) for (let i = 0; i < (w * h) / 60; i++) {
    const px = x + 1.5 + ((i * 7.3) % Math.max(1, w - 5)), py = y + 3 + ((i * 11.7) % Math.max(1, h - 5));
    line(c, px, py, px + 3, py, 'rgba(70,50,30,.45)', 0.9);
  }
  c.beginPath();
  c.rect(x, y, w, h);
  c.stroke();
}
function battlements(c: C, x: number, y: number, w: number, n: number): void {
  const d = w / (2 * n - 1);
  for (let i = 0; i < n; i++) rect(c, x + i * 2 * d, y - 3.4, d, 4.4, i < n / 2 ? STONE_LIT : STONE);
}
function cone(c: C, x: number, y: number, r: number, h: number, color: string): void {
  const pts: P[] = [[x, y - h], [x + r, y], [x, y + r * 0.28], [x - r, y]];
  poly(c, pts, color, false);
  poly(c, [[x, y - h], [x - r * 0.1, y + r * 0.27], [x - r, y]], shade(color, 0.35), false);
  poly(c, [[x, y - h], [x + r, y], [x + r * 0.4, y + r * 0.2]], shade(color, -0.35), false);
  poly(c, pts, 'transparent');
}
function tower(c: C, x: number, base: number, w: number, h: number, color: string, roof = h * 0.55): void {
  wall(c, x - w / 2, base - h, w, h);
  rect(c, x - 1.3, base - h * 0.72, 2.6, 4.6, GLOW);
  cone(c, x, base - h, w * 0.76, roof, color);
}
function flag(c: C, x: number, y: number, h: number, color: string): void {
  line(c, x, y, x, y - h, WOOD_DARK, 1.8);
  c.beginPath();
  c.moveTo(x, y - h);
  c.quadraticCurveTo(x + 5, y - h - 3, x + 13, y - h + 1.5);
  c.lineTo(x + 10, y - h + 4.5);
  c.lineTo(x + 13, y - h + 8);
  c.quadraticCurveTo(x + 5, y - h + 5, x, y - h + 8);
  c.closePath();
  c.fillStyle = color;
  c.fill();
  c.stroke();
}
/** Harjakattoinen talo viistosti: pääty vasemmalla, lape oikealla. */
function house(c: C, x: number, base: number, w: number, h: number, color: string, stone = false): void {
  const g = w * 0.36, top = base - h, ridge = top - h * 0.72, slip = w * 0.12;
  wall(c, x + g, top + 1, w - g, h - 1, stone ? STONE : '#d6b67c', stone ? STONE_LIT : '#e6cc94', stone ? STONE_DARK : '#a98650');
  poly(c, [[x, base], [x, top], [x + g / 2, ridge + 2], [x + g, top], [x + g, base]], stone ? STONE_LIT : '#f1dcaa');
  if (!stone) { line(c, x + 1, top + h * 0.4, x + g - 1, top + h * 0.4, WOOD_DARK); line(c, x + g / 2, ridge + 5, x + g / 2, top + h * 0.4, WOOD_DARK); }
  poly(c, [[x + g / 2, ridge], [x + w - slip, ridge], [x + w + 2, top + 2.5], [x + g + 1, top + 2.5]], color);
  for (let i = 1; i < 3; i++) line(c, x + g / 2 + (g / 2) * (i / 3) + 1, ridge + ((top - ridge) * i) / 3, x + w - slip + (slip * i) / 3, ridge + ((top - ridge) * i) / 3, shade(color, -0.4), 0.9);
  poly(c, [[x - 2, top + 2.5], [x + g / 2, ridge], [x + g / 2 + 2.6, ridge], [x + 1.4, top + 3.5]], shade(color, 0.35));
  rect(c, x + g / 2 - 2.2, base - h * 0.5, 4.4, h * 0.5, WOOD_DARK);
  const win = x + g + (w - g) * 0.45;
  rect(c, win, top + h * 0.38, 4.4, 4.4, GLOW);
}
function crystal(c: C, x: number, base: number, w: number, h: number, lean: number, color: string): void {
  const top: P = [x + lean, base - h], pts: P[] = [[x - w / 2, base - h * 0.12], [x - w / 2 + lean * 0.8, base - h * 0.74], top, [x + w / 2 + lean * 0.8, base - h * 0.7], [x + w / 2, base - h * 0.1], [x, base]];
  poly(c, pts, color, false);
  poly(c, [pts[0], pts[1], top, [x + lean * 0.6, base - h * 0.6], [x, base]], shade(color, 0.5), false);
  poly(c, pts, 'transparent');
}
function glow(c: C, x: number, y: number, r: number, color: string): void {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = g;
  c.fillRect(x - r, y - r, 2 * r, 2 * r);
}
function rock(c: C, x: number, base: number, r: number, body = '#9a9085'): void {
  poly(c, [[x - r, base], [x - r * 0.8, base - r * 0.7], [x - r * 0.15, base - r * 1.1], [x + r * 0.6, base - r * 0.85], [x + r, base]], body);
  poly(c, [[x - r * 0.8, base - r * 0.65], [x - r * 0.15, base - r * 1.05], [x + r * 0.05, base - r * 0.55], [x - r * 0.45, base - r * 0.25]], shade(body, 0.4), false);
}

function castle(c: C, color: string, lvl: number): void {
  ground(c, 46);
  const up = lvl > 1 ? 7 : 0, roof = lvl > 2 ? GOLD : color;
  tower(c, 24, 62, 13, 30 + up, color);
  tower(c, 76, 62, 13, 30 + up, color);
  wall(c, 24, 48, 52, 22);
  // Päätorni
  wall(c, 37, 30 - up, 26, 42 + up);
  battlements(c, 35.5, 30 - up, 29, 4);
  cone(c, 50, 28 - up, 13, 19, color);
  rect(c, 43, 38 - up, 4, 7, GLOW);
  rect(c, 53, 38 - up, 4, 7, GLOW);
  if (lvl > 2) { tower(c, 38, 44, 8, 26, roof, 13); tower(c, 62, 44, 8, 26, roof, 13); }
  flag(c, 50, 11 - up, lvl > 2 ? 4 : 9, lvl > 2 ? GOLD : color);
  // Etumuuri ja portti
  wall(c, 16, 62, 68, 20);
  battlements(c, 16, 62, 68, 8);
  tower(c, 14, 86, 15, 32, color, 18);
  tower(c, 86, 86, 15, 32, color, 18);
  c.beginPath();
  c.moveTo(42, 84); c.lineTo(42, 73); c.arc(50, 73, 8, Math.PI, 0); c.lineTo(58, 84); c.closePath();
  c.fillStyle = WOOD_DARK;
  c.fill();
  c.stroke();
  for (const x of [46, 50, 54]) line(c, x, 67, x, 84, GOLD, 0.9);
  poly(c, [[29, 66], [36, 66], [36, 77], [32.5, 80], [29, 77]], color);
  poly(c, [[64, 66], [71, 66], [71, 77], [67.5, 80], [64, 77]], color);
}

const ART: Record<BuildingType, (c: C, color: string, lvl: number) => void> = {
  castle,
  village(c, color) {
    ground(c, 45);
    house(c, 50, 62, 32, 15, color);
    house(c, 12, 66, 34, 16, shade(color, -0.12));
    house(c, 34, 84, 40, 19, color);
    oval(c, 84, 78, 6, 3.4, STONE);
    oval(c, 84, 77, 3.6, 1.8, '#4b8f98');
    line(c, 80, 76, 80, 66); line(c, 88, 76, 88, 66);
    poly(c, [[77, 67], [84, 60], [91, 67]], color);
  },
  farm(c, color) {
    ground(c, 45);
    house(c, 34, 62, 42, 21, color);
    for (let i = 0; i < 4; i++) {
      const y = 68 + i * 5;
      line(c, 10 + i, y, 90 - i, y, '#7a4e1c', 3.4);
      for (let x = 13 + (i % 2) * 3; x < 88; x += 6) { line(c, x, y, x + 1, y - 7, '#d99a1e', 2); oval(c, x + 1.2, y - 7.5, 1.8, 2.8, '#ffd65c', false); }
    }
  },
  lumber(c, color) {
    ground(c, 44);
    house(c, 14, 74, 46, 21, color);
    for (const [x, y] of [[66, 80], [78, 80], [90, 80], [72, 70], [84, 70], [78, 60]]) { oval(c, x, y, 6, 6, WOOD); oval(c, x, y, 4.2, 4.2, '#e6bd80', false); oval(c, x, y, 1.6, 1.6, WOOD_LIT, false); }
    oval(c, 34, 84, 7, 4, WOOD_LIT);
    line(c, 34, 82, 44, 66, WOOD_DARK, 2.6);
    poly(c, [[32, 83], [29, 74], [37, 77]], '#dfe6ea');
  },
  mine(c, color) {
    ground(c, 45);
    poly(c, [[6, 84], [16, 56], [30, 46], [42, 24], [56, 34], [70, 30], [84, 58], [95, 84]], '#8d8276');
    poly(c, [[6, 84], [16, 56], [30, 46], [42, 24], [46, 50], [34, 62], [28, 84]], '#b9ad9b', false);
    poly(c, [[70, 30], [84, 58], [95, 84], [78, 84], [72, 58]], '#655b52', false);
    poly(c, [[33, 84], [36, 58], [64, 58], [67, 84]], '#1d1410');
    rect(c, 32, 54, 36, 6, WOOD_LIT); rect(c, 32, 58, 5, 26, WOOD); rect(c, 63, 58, 5, 26, WOOD);
    poly(c, [[44, 88], [42, 76], [62, 76], [60, 88]], WOOD_DARK);
    for (const [x, y] of [[46, 75], [52, 72], [58, 75], [52, 76]]) oval(c, x, y, 4, 3.4, GOLD);
    for (const [x, y] of [[22, 66], [78, 68], [56, 42], [26, 76]]) oval(c, x, y, 2.6, 2, GOLD);
    flag(c, 42, 26, 14, color);
  },
  barracks(c, color, lvl) {
    ground(c, 45);
    wall(c, 14, 44, 72, 36);
    battlements(c, 14, 44, 72, 8);
    poly(c, [[36, 44], [50, 24], [64, 44]], color);
    poly(c, [[36, 44], [50, 24], [47, 44]], shade(color, 0.35), false);
    rect(c, 43, 60, 14, 22, WOOD_DARK);
    for (const x of [28, 72]) { oval(c, x, 60, 8, 8, '#dfe6ea'); oval(c, x, 60, 6, 6, color); oval(c, x, 60, 2, 2, GOLD); }
    flag(c, 18, 42, 22, color);
    if (lvl > 1) flag(c, 80, 42, 22, GOLD);
  },
  range(c, color) {
    ground(c, 44);
    house(c, 8, 70, 42, 20, color);
    line(c, 62, 86, 72, 50, WOOD_DARK, 3); line(c, 86, 86, 76, 50, WOOD_DARK, 3);
    for (const [r, f] of [[18, '#f4e9cc'], [13.5, '#c63d2f'], [9, '#f4e9cc'], [4.6, '#c63d2f']] as const) oval(c, 74, 58, r, r, f);
    line(c, 74, 58, 92, 44, WOOD_DARK, 2); poly(c, [[90, 42], [97, 38], [95, 46]], color);
    line(c, 70, 63, 52, 52, WOOD_DARK, 2); poly(c, [[54, 50], [46, 48], [51, 56]], color);
  },
  stable(c, color) {
    ground(c, 45);
    house(c, 14, 72, 70, 26, color);
    rect(c, 46, 54, 18, 18, INK);
    poly(c, [[62, 73], [63, 60], [59, 51], [57.5, 46], [55, 50], [51, 54], [45, 63], [47, 67], [51, 66], [54, 64], [53, 73]], '#b57a42');
    poly(c, [[57.5, 46], [63, 52], [64, 73], [61, 73], [60, 60]], '#5c3a1e');
    oval(c, 53, 57, 1.3, 1.3, INK, false);
    for (let x = 6; x <= 94; x += 11) line(c, x, 88, x, 74, WOOD, 3);
    line(c, 4, 78, 96, 78, WOOD_LIT, 2.4); line(c, 4, 84, 96, 84, WOOD_LIT, 2.4);
  },
  mages(c, color) {
    ground(c, 30);
    glow(c, 50, 14, 26, 'rgba(190,120,255,.85)');
    wall(c, 38, 44, 24, 40);
    wall(c, 33, 38, 34, 9);
    cone(c, 50, 38, 21, 24, color);
    rect(c, 46, 54, 8, 10, '#d9a6ff');
    rect(c, 45, 72, 10, 12, WOOD_DARK);
    crystal(c, 50, 17, 9, 14, 0, '#b46cff');
    for (const [x, y] of [[24, 30], [76, 26], [70, 10], [28, 14]]) oval(c, x, y, 1.8, 1.8, '#f0d8ff', false);
  },
  workshop(c, color) {
    ground(c, 45);
    house(c, 6, 70, 48, 24, color);
    // Heittokone pihalla
    line(c, 56, 78, 94, 78, WOOD, 5);
    line(c, 66, 78, 76, 56, WOOD_LIT, 4); line(c, 86, 78, 76, 56, WOOD_LIT, 4);
    line(c, 60, 40, 88, 68, WOOD_DARK, 4);
    oval(c, 60, 38, 6.5, 6.5, '#8d8276');
    for (const x of [62, 88]) { oval(c, x, 82, 7, 7, WOOD); oval(c, x, 82, 2.4, 2.4, GOLD); }
  },
  hive(c, color) {
    ground(c, 34);
    for (const [y, r] of [[76, 25], [64, 27], [52, 24], [41, 18], [32, 10]]) { oval(c, 50, y, r, 9, '#d99a2c'); oval(c, 50 - r * 0.35, y - 2, r * 0.4, 4, '#ffd070', false); }
    oval(c, 50, 68, 8, 7, INK);
    line(c, 27, 58, 73, 58, color, 3.4);
    for (const [x, y] of [[18, 38], [80, 30], [84, 60]]) { oval(c, x - 2, y - 4, 4, 2.4, 'rgba(240,250,255,.9)'); oval(c, x, y, 4.6, 3, '#ffcf3f'); line(c, x, y - 2.6, x, y + 2.6, INK, 1.6); }
  },
  smithy(c, color) {
    ground(c, 44);
    glow(c, 34, 66, 26, 'rgba(255,130,30,.6)');
    rect(c, 62, 22, 10, 26, '#6c625a');
    for (const [x, y, r] of [[68, 16, 5], [74, 9, 6.5], [83, 4, 5]]) oval(c, x, y, r, r * 0.8, 'rgba(235,228,216,.85)', false);
    house(c, 14, 74, 58, 26, color, true);
    rect(c, 44, 60, 14, 14, '#ff8a26'); oval(c, 51, 71, 4, 4, '#ffe27a', false);
    poly(c, [[66, 76], [92, 76], [84, 81], [84, 88], [74, 88], [74, 81]], '#59616b');
    line(c, 78, 74, 90, 62, WOOD, 3); rect(c, 85, 57, 10, 7, '#aeb8c2');
  },
  warschool(c, color, lvl) {
    ground(c, 45);
    rect(c, 12, 76, 76, 7, STONE_LIT);
    for (const x of [18, 34, 58, 74]) wall(c, x, 48, 8, 28);
    rect(c, 44, 54, 12, 22, WOOD_DARK);
    rect(c, 13, 42, 74, 7, STONE);
    poly(c, [[10, 42], [50, 20], [90, 42]], color);
    poly(c, [[10, 42], [50, 20], [46, 42]], shade(color, 0.3), false);
    line(c, 42, 38, 58, 28, '#eef3f6', 2.6); line(c, 58, 38, 42, 28, '#eef3f6', 2.6);
    flag(c, 50, 22, 14, lvl > 1 ? GOLD : color);
  },
  circle(c, color) {
    ground(c, 45);
    glow(c, 50, 66, 34, 'rgba(110,220,255,.75)');
    const stone = (x: number, y: number, h: number) => { poly(c, [[x - 6, y], [x - 5, y - h], [x + 1, y - h - 4], [x + 6, y - h + 2], [x + 6, y]], '#8f8a86'); poly(c, [[x - 6, y], [x - 5, y - h], [x, y - h - 3], [x - 1, y]], '#c4beb4', false); line(c, x + 1, y - h * 0.7, x + 1, y - h * 0.3, '#8ef0ff', 1.8); };
    stone(34, 60, 24); stone(66, 60, 24); stone(50, 56, 30);
    oval(c, 50, 72, 20, 8, color); oval(c, 50, 72, 14, 5, '#bdf5ff');
    stone(16, 76, 26); stone(84, 76, 26); stone(30, 88, 18); stone(70, 88, 18);
  },
  hall(c, color) {
    ground(c, 45);
    tower(c, 50, 54, 16, 26, color, 20);
    house(c, 8, 80, 84, 30, color, true);
    rect(c, 72, 60, 7, 8, GLOW);
    flag(c, 50, 10, 6, GOLD);
  },
  capitol(c, color) {
    ground(c, 46);
    tower(c, 18, 82, 14, 40, color, 20); tower(c, 82, 82, 14, 40, color, 20);
    wall(c, 22, 50, 56, 34);
    battlements(c, 22, 50, 56, 7);
    wall(c, 34, 30, 32, 26);
    c.beginPath(); c.arc(50, 30, 16, Math.PI, 0); c.closePath(); c.fillStyle = GOLD; c.fill(); c.stroke();
    c.beginPath(); c.arc(46, 26, 8, Math.PI, Math.PI * 1.6); c.strokeStyle = '#fff3c0'; c.stroke(); c.strokeStyle = INK;
    flag(c, 50, 14, 11, color);
    for (const x of [30, 62]) rect(c, x, 58, 8, 11, GLOW);
    rect(c, 43, 64, 14, 20, WOOD_DARK);
    for (const x of [40, 57]) rect(c, x, 34, 4, 8, GLOW);
  },
  tower(c, color) {
    ground(c, 28);
    wall(c, 38, 34, 24, 50);
    wall(c, 33, 26, 34, 10);
    battlements(c, 33, 26, 34, 5);
    line(c, 38, 24, 38, 12, WOOD_DARK, 2.4); line(c, 62, 24, 62, 12, WOOD_DARK, 2.4);
    cone(c, 50, 13, 19, 12, color);
    glow(c, 50, 19, 12, 'rgba(255,190,70,.95)');
    rect(c, 47, 46, 6, 9, GLOW); rect(c, 45, 72, 10, 12, WOOD_DARK);
  },
};

const SITE_ART: Record<string, (c: C) => void> = {
  obelisk(c) {
    glow(c, 50, 40, 46, 'rgba(255,214,120,.75)');
    oval(c, 50, 90, 30, 7, 'rgba(35,20,8,.4)', false);
    rect(c, 24, 84, 52, 8, '#5f5868'); rect(c, 31, 77, 38, 8, '#8f8a9c'); rect(c, 36, 73, 28, 5, GOLD);
    poly(c, [[39, 73], [43, 20], [57, 20], [61, 73]], '#a49fb2');
    poly(c, [[52, 73], [51, 20], [57, 20], [61, 73]], '#77718a', false);
    poly(c, [[43, 20], [50, 5], [57, 20]], GOLD);
    for (const [x, y, w, t] of [[45, 28, 7, 2.6], [47, 36, 2.6, 7], [44, 48, 8, 2.6], [46.5, 56, 2.6, 8]]) rect(c, x, y, w, t, '#8fe0ff', false);
  },
  mana(c) {
    glow(c, 50, 54, 48, 'rgba(90,150,255,.8)');
    oval(c, 50, 82, 34, 9, '#6d7f86');
    crystal(c, 30, 82, 15, 34, -9, '#4f8dff'); crystal(c, 70, 82, 15, 38, 9, '#7a6cff');
    crystal(c, 50, 86, 22, 66, 0, '#5cc3ff');
    crystal(c, 38, 88, 11, 22, -5, '#9a7bff'); crystal(c, 64, 88, 10, 20, 5, '#5cc3ff');
  },
  gold(c) {
    glow(c, 50, 58, 44, 'rgba(255,200,70,.7)');
    rock(c, 30, 84, 22); rock(c, 70, 84, 22); rock(c, 50, 82, 32, '#8a7f73');
    for (const [x, y, r] of [[42, 58, 7], [58, 66, 8], [34, 74, 5.5], [70, 74, 6], [52, 78, 5]]) { poly(c, [[x - r, y], [x - r * 0.3, y - r * 0.8], [x + r * 0.8, y - r * 0.5], [x + r, y + r * 0.4], [x - r * 0.2, y + r * 0.8]], GOLD); poly(c, [[x - r * 0.6, y - r * 0.1], [x - r * 0.2, y - r * 0.6], [x + r * 0.3, y - r * 0.4]], '#fff0b0', false); }
  },
  horse(c) {
    ground(c, 46);
    for (let x = 12; x <= 88; x += 19) line(c, x, 60, x, 44, WOOD, 3);
    line(c, 8, 49, 92, 49, WOOD_LIT, 2.4);
    const body = '#b57a42';
    for (const x of [36, 42, 60, 66]) line(c, x, 64, x - 1, 82, '#7a4e28', 4);
    line(c, 70, 56, 78, 72, '#4a2c18', 5);
    oval(c, 52, 59, 20, 11, body); oval(c, 48, 55, 11, 4, shade(body, 0.3), false);
    poly(c, [[30, 60], [28, 38], [24, 32], [27, 28], [20, 32], [11, 42], [13, 47], [22, 44], [38, 62]], body);
    poly(c, [[27, 28], [34, 36], [42, 52], [36, 52], [28, 38]], '#4a2c18');
    oval(c, 20, 38, 1.4, 1.4, INK, false);
    for (let x = 6; x <= 94; x += 22) line(c, x, 92, x, 76, WOOD, 3.4);
    line(c, 2, 83, 98, 83, WOOD_LIT, 2.8);
  },
  treasure(c) {
    glow(c, 50, 50, 44, 'rgba(255,214,90,.85)');
    oval(c, 52, 84, 34, 8, 'rgba(35,20,8,.4)', false);
    poly(c, [[20, 52], [24, 26], [76, 26], [80, 52]], WOOD);
    poly(c, [[24, 50], [28, 31], [72, 31], [76, 50]], WOOD_DARK);
    for (const [x, y] of [[30, 52], [40, 47], [50, 45], [60, 47], [70, 52], [45, 52], [56, 52]]) { oval(c, x, y, 7, 5.4, GOLD); oval(c, x - 2, y - 1.6, 2.6, 1.6, '#fff0b0', false); }
    rect(c, 18, 54, 64, 28, WOOD); rect(c, 18, 54, 64, 7, WOOD_LIT);
    for (const x of [24, 70]) rect(c, x, 54, 6, 28, GOLD);
    rect(c, 45, 56, 10, 12, GOLD); oval(c, 50, 62, 2, 2.6, INK, false);
  },
};

const cache = new Map<string, string>();
function render(key: string, draw: ((c: C) => void) | undefined): string {
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  // Testiympäristössä ei ole canvasia: silloin näkyy pelkkä kuvake.
  if (!draw || /jsdom/i.test(navigator.userAgent)) return '';
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = PIXELS;
  const c = canvas.getContext('2d');
  if (!c) return '';
  c.scale(PIXELS / BOX, PIXELS / BOX);
  c.strokeStyle = INK;
  c.lineWidth = 1.9;
  c.lineJoin = c.lineCap = 'round';
  draw(c);
  const url = canvas.toDataURL();
  cache.set(key, url);
  return url;
}

/** Rakennuksen kuva (data-URL), tai tyhjä, jos kuvaa ei voi piirtää. */
export function buildingArt(type: BuildingType, color: string, lvl: number): string {
  return render(`${type}|${color}|${lvl}`, ART[type] && ((c) => ART[type](c, color, lvl)));
}
/** Kohteen kuva, tai tyhjä, jos kohteelle ei ole omaa kuvaa. */
export function siteArt(kind: string): string {
  return render(`kohde|${kind}`, SITE_ART[kind]);
}
