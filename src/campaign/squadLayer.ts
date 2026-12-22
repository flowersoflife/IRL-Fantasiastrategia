// Joukkojen piirtokerros: jokainen moottorin joukko (yksi laskettava kappale) piirretään useana pikkuhahmona,
// jotka marssivat muodostelmassa. Laskenta pysyy joukkokohtaisena, vain piirto monistuu.
// Hahmot piirretään canvas-poluilla ilman kuvia. Samanväriset osat kaikista hahmoista kootaan yhteen polkuun
// (yksi fill per väri per kerros), jotta 3000 hahmoa jaksaa liikkua puhelimellakin.
import { drawIcon, iconsReady } from '../ui/icons';
import L from 'leaflet';
import type { Vec2 } from '../core/geo';
import type { FigureKind, FormationId, SquadSprite } from './visualTypes';

const TAU = Math.PI * 2;
/** Kartta on suoraan ylhäältä, mutta muodostelman syvyys litistetään hieman, jolloin hahmot näyttävät seisovan maassa. */
const TILT = 0.8;
/** Tätä pienemmällä mittakaavalla (px/m) joukot näytetään lippuina. Zoom 16.5 leveysasteella 60 ≈ 1.18 px/m. */
export const LOD_PPM = 1.18;
/** Yhden joukon hahmojen enimmäismäärä piirrossa (suuremmat joukot skaalataan tähän). */
export const MAX_DRAW = 16;
/** Aallon pomo piirretään näin paljon tavallista isompana: 3D:ssä ja kartalla, jossa hahmot ovat muuten pikkuruisia. */
export const BOSS_SIZE = 1.7;
const BOSS_FLAT = 2.8;
/** Kuinka kauan kaatuneen joukon häivytys ja ilmestyminen kestävät (ms). */
const FADE_OUT = 650, FADE_IN = 300;
/** Tätä pidempi hyppy (m) näytetään siirtona eikä liukumana. */
const SNAP = 120;

// ---------------------------------------------------------------------------------------------
// Puhtaat osat: muodostelmat, liukuma, mittakaava (testattavissa ilman canvasia)
// ---------------------------------------------------------------------------------------------

/** Kilven paikka muodostelmassa. */
export const SH_NONE = 0, SH_SIDE = 1, SH_FRONT = 2, SH_LEFT = 3, SH_ROOF = 4, SH_RIGHT = 5, SH_BACK = 6;

/** Deterministinen kohina 0..1 kokonaisluvusta (sama hahmo saa aina saman heilahduksen). */
export function hash(n: number): number {
  n = (n ^ 61) ^ (n >>> 16);
  n = Math.imul(n, 0x27d4eb2d);
  n ^= n >>> 15;
  n = Math.imul(n, 0x165667b1);
  n ^= n >>> 13;
  return (n >>> 0) / 4294967296;
}

/**
 * Muodostelman paikat count hahmolle: [eteen, oikealle, kilpi] per hahmo, yksikkönä löysän rivin hahmoväli.
 * Järjestys on edestä taakse, joten kaatuneet poistuvat takaa ja hahmot pysyvät paikoillaan.
 * Keskipiste on hahmojen painopisteessä.
 */
export function formationSlots(form: FormationId, count: number): Float32Array {
  const out = new Float32Array(count * 3);
  let i = 0;
  const put = (f: number, r: number, code: number) => { out[i * 3] = f; out[i * 3 + 1] = r; out[i * 3 + 2] = code; i++; };
  if (form === 'shieldwall') {
    // Yksi tiivis etulinja limittäisin kilvin, takarivit nostavat kilvet suojaksi nuolilta.
    const front = count <= 10 ? count : Math.ceil(count / 2), sx = 0.42;
    for (let k = 0; i < count; k++) {
      const inRow = Math.min(front, count - i), shift = k % 2 ? sx / 2 : 0;
      for (let j = 0; j < inRow; j++) put(-k * 0.5, (j - (inRow - 1) / 2) * sx + shift, k === 0 ? SH_FRONT : SH_ROOF);
    }
  } else if (form === 'legion') {
    // Tiivis neliö, kilvet ulospäin joka sivulla ja sisällä katoksena (kilpikonna).
    const cols = Math.max(2, Math.ceil(Math.sqrt(count))), rows = Math.ceil(count / cols), sp = 0.5;
    for (let k = 0; i < count; k++) {
      const inRow = Math.min(cols, count - i);
      for (let j = 0; j < inRow; j++) {
        const code = k === 0 ? SH_FRONT : j === 0 ? SH_LEFT : j === inRow - 1 ? SH_RIGHT : k === rows - 1 ? SH_BACK : SH_ROOF;
        put(-k * sp, (j - (inRow - 1) / 2) * sp, code);
      }
    }
  } else if (form === 'wedge') {
    // Kiila: kärki edessä, jokainen rivi yhtä leveämpi.
    for (let k = 0; i < count; k++) {
      const inRow = Math.min(k + 1, count - i);
      for (let j = 0; j < inRow; j++) put(-k * 0.75, (j - (inRow - 1) / 2) * 0.8, SH_SIDE);
    }
  } else {
    // Löysä parvi: 1–3 riviä, rivit lomittain ja hahmot hieman sikin sokin.
    const rows = count <= 3 ? 1 : count <= 8 ? 2 : 3, cols = Math.ceil(count / rows);
    for (let k = 0; i < count; k++) {
      const inRow = Math.min(cols, count - i), shift = k % 2 ? 0.45 : 0;
      for (let j = 0; j < inRow; j++) {
        const jf = (hash(i * 7 + 1) - 0.5) * 0.36, jr = (hash(i * 13 + 5) - 0.5) * 0.36;
        put(-k * 0.9 + jf, (j - (inRow - 1) / 2) + shift + jr, SH_SIDE);
      }
    }
  }
  let mf = 0, mr = 0;
  for (let j = 0; j < count; j++) { mf += out[j * 3]; mr += out[j * 3 + 1]; }
  mf /= count || 1; mr /= count || 1;
  for (let j = 0; j < count; j++) { out[j * 3] -= mf; out[j * 3 + 1] -= mr; }
  return out;
}

const FORMS: FormationId[] = ['loose', 'shieldwall', 'legion', 'wedge'];
const FORM_CODE: Record<FormationId, number> = { loose: 0, shieldwall: 1, legion: 2, wedge: 3 };
/** Valmiiksi lasketut muodostelmat: TABLES[muodostelma][määrä]. */
const TABLES: Float32Array[][] = FORMS.map((f) => Array.from({ length: MAX_DRAW + 1 }, (_, n) => formationSlots(f, n)));
/** Muodostelman säde yksiköinä (karsintaa ja napautusta varten). */
const RADIUS: number[][] = TABLES.map((row) => row.map((t) => {
  let r = 0;
  for (let j = 0; j < t.length; j += 3) r = Math.max(r, Math.hypot(t[j], t[j + 1]));
  return r;
}));

/** Lyhin kiertosuunta kulmasta a kulmaan b, osuus t. */
export function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  else if (d < -Math.PI) d += TAU;
  return a + d * t;
}

/** Edellinen (p), nykyinen (c) ja liukuman väliarvo (i) yhdelle joukolle. */
export interface Motion {
  px: number; py: number; ph: number;
  cx: number; cy: number; ch: number;
  ix: number; iy: number; ih: number;
  t0: number; dur: number;
}

export function newMotion(x: number, y: number, hd: number, now: number): Motion {
  return { px: x, py: y, ph: hd, cx: x, cy: y, ch: hd, ix: x, iy: y, ih: hd, t0: now, dur: 0 };
}

/** Laskee väliarvon hetkellä now; palauttaa liukuman osuuden 0..1. */
export function sampleMotion(m: Motion, now: number): number {
  const a = m.dur > 0 ? Math.min(1, Math.max(0, (now - m.t0) / m.dur)) : 1;
  m.ix = m.px + (m.cx - m.px) * a;
  m.iy = m.py + (m.cy - m.py) * a;
  m.ih = lerpAngle(m.ph, m.ch, a);
  return a;
}

/** Uusi kohde: liukuma jatkuu siitä, missä joukko nyt näkyy, joten mikään ei hyppää. Palauttaa matkan (m). */
export function retargetMotion(m: Motion, x: number, y: number, hd: number, now: number, dur: number): number {
  sampleMotion(m, now);
  const dist = Math.hypot(x - m.ix, y - m.iy);
  if (dist > SNAP) { m.ix = x; m.iy = y; m.ih = hd; }
  m.px = m.ix; m.py = m.iy; m.ph = m.ih;
  m.cx = x; m.cy = y; m.ch = hd;
  m.t0 = now; m.dur = dur;
  return dist;
}

/** Hahmon korkeus pikseleinä mittakaavasta (px/m). Liioiteltu: oikea 1.8 m mies olisi zoomilla 17 vain 3 px. */
export function figureHeightPx(ppm: number): number {
  return Math.min(46, Math.max(8, 11 * Math.pow(ppm / 1.674, 0.6)));
}

/** Miltä kukin laji näyttää: piirrettävien hahmojen katto, väli, koko, lentokorkeus (hahmon korkeuksina), kilpi, askelpituus (m). */
interface Look { cap: number; spacing: number; size: number; lift: number; shield: 0 | 1 | 2; stride: number }
export const LOOKS: Record<FigureKind, Look> = {
  spear: { cap: 12, spacing: 1, size: 1, lift: 0, shield: 1, stride: 1.4 },
  sword: { cap: 12, spacing: 1, size: 1, lift: 0, shield: 1, stride: 1.4 },
  legion: { cap: 12, spacing: 1, size: 1, lift: 0, shield: 2, stride: 1.4 },
  archer: { cap: 12, spacing: 1, size: 1, lift: 0, shield: 0, stride: 1.4 },
  rider: { cap: 8, spacing: 1.5, size: 1, lift: 0, shield: 0, stride: 3 },
  knight: { cap: 8, spacing: 1.55, size: 1, lift: 0, shield: 0, stride: 3 },
  mage: { cap: 6, spacing: 1.1, size: 1, lift: 0, shield: 0, stride: 1.3 },
  catapult: { cap: 3, spacing: 2.3, size: 1, lift: 0, shield: 0, stride: 2 },
  wasp: { cap: 10, spacing: 1.05, size: 1, lift: 1.25, shield: 0, stride: 1 },
  elemental: { cap: 3, spacing: 1.9, size: 1.6, lift: 0, shield: 0, stride: 2.2 },
  infantry: { cap: 12, spacing: 0.95, size: 0.94, lift: 0, shield: 1, stride: 1.4 },
  longbow: { cap: 12, spacing: 1, size: 1.04, lift: 0, shield: 0, stride: 1.4 },
  paladin: { cap: 8, spacing: 1.6, size: 1.12, lift: 0, shield: 0, stride: 3 },
  warcaster: { cap: 6, spacing: 1.2, size: 1.1, lift: 0, shield: 0, stride: 1.3 },
  pyro: { cap: 6, spacing: 1.3, size: 1.2, lift: 0, shield: 0, stride: 1.3 },
  trebuchet: { cap: 3, spacing: 2.6, size: 1.3, lift: 0, shield: 0, stride: 2 },
  spirit: { cap: 10, spacing: 1, size: 0.95, lift: 0, shield: 0, stride: 1.3 },
  giant: { cap: 1, spacing: 2.4, size: 2.7, lift: 0, shield: 0, stride: 3 },
  drake: { cap: 1, spacing: 2.6, size: 1.35, lift: 2, shield: 0, stride: 3 },
  dragonling: { cap: 4, spacing: 1.9, size: 0.62, lift: 2.2, shield: 0, stride: 2 },
  goblin: { cap: 14, spacing: 0.85, size: 0.74, lift: 0, shield: 0, stride: 1 },
  orc: { cap: 12, spacing: 1.05, size: 0.98, lift: 0, shield: 0, stride: 1.5 },
  wolf: { cap: 8, spacing: 1.35, size: 1, lift: 0, shield: 0, stride: 2.5 },
  ogre: { cap: 3, spacing: 2, size: 1.65, lift: 0, shield: 0, stride: 2.4 },
  rainbow: { cap: 4, spacing: 1.8, size: 1.1, lift: 1.6, shield: 0, stride: 2 },
  dragon: { cap: 1, spacing: 2.6, size: 1.2, lift: 2, shield: 0, stride: 3 },
  commander: { cap: 5, spacing: 1.3, size: 1.3, lift: 0, shield: 0, stride: 1.6 },
};

/** Muodostelman koko piirrossa (täysi joukko) ja montako hahmoa siitä on elossa. */
/** Ratsailla oleva komentaja piirretään ratsastajana. */
const figure = (sp: SquadSprite): FigureKind => (sp.mounted ? 'knight' : sp.kind);
export function drawnMax(kind: FigureKind, max: number): number {
  return Math.max(1, Math.min(LOOKS[kind].cap, Math.round(max) || 1));
}
export function drawnCount(kind: FigureKind, n: number, max: number): number {
  if (n <= 0) return 0;
  const full = Math.max(max, n), m = drawnMax(kind, full);
  if (full <= m) return Math.min(Math.ceil(n), m);
  return Math.max(1, Math.min(m, Math.round((n * m) / full)));
}

// ---------------------------------------------------------------------------------------------
// Piirtoprimitiivit. Kaikki muodot kierretään samaan suuntaan (myötäpäivään ruudulla),
// jotta päällekkäiset osat samassa polussa eivät puhkaise toisiinsa reikiä (nonzero-sääntö).
// ---------------------------------------------------------------------------------------------

let g: CanvasRenderingContext2D;
let probing = false, touched = false;

function circ(x: number, y: number, r: number) {
  if (probing) { touched = true; return; }
  // Pikkuruinen ympyrä näyttää samalta neliönä, ja neliö on rasteroinnissa paljon halvempi.
  if (r < 1.6) { const e = r * 0.9; g.rect(x - e, y - e, 2 * e, 2 * e); return; }
  g.moveTo(x + r, y);
  g.arc(x, y, r, 0, TAU);
}
function ell(x: number, y: number, rx: number, ry: number, rot = 0) {
  if (probing) { touched = true; return; }
  if (ry < 1.3 && rot === 0) { const ex = rx * 0.85, ey = ry * 0.85; g.rect(x - ex, y - ey, 2 * ex, 2 * ey); return; }
  g.moveTo(x + rx * Math.cos(rot), y + rx * Math.sin(rot));
  g.ellipse(x, y, rx, ry, rot, 0, TAU);
}
function box(x: number, y: number, w: number, h: number) {
  if (probing) { touched = true; return; }
  g.rect(x, y, w, h);
}
/** Puolikiekko (kypärä, aurinko): yläpuoli. */
function dome(x: number, y: number, r: number) {
  if (probing) { touched = true; return; }
  g.moveTo(x - r, y);
  g.arc(x, y, r, Math.PI, TAU);
  // Ei closePathia: fill sulkee osapolut itse, ja Chromen closePath on hidas tuhansien osapolkujen polussa.
}
function tri(ax: number, ay: number, bx: number, by: number, cx: number, cy: number) {
  if (probing) { touched = true; return; }
  g.moveTo(ax, ay);
  if ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax) >= 0) { g.lineTo(bx, by); g.lineTo(cx, cy); }
  else { g.lineTo(cx, cy); g.lineTo(bx, by); }
}
function quad(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number) {
  if (probing) { touched = true; return; }
  const area = (ax * by - bx * ay) + (bx * cy - cx * by) + (cx * dy - dx * cy) + (dx * ay - ax * dy);
  g.moveTo(ax, ay);
  if (area >= 0) { g.lineTo(bx, by); g.lineTo(cx, cy); g.lineTo(dx, dy); }
  else { g.lineTo(dx, dy); g.lineTo(cx, cy); g.lineTo(bx, by); }
}
/** Paksu viiva täytettynä nelikulmiona (leveys skaalautuu hahmon mukana, toisin kuin lineWidth). */
function seg(x1: number, y1: number, x2: number, y2: number, w: number, minW = 0.9) {
  const dx = x2 - x1, dy = y2 - y1, l = Math.hypot(dx, dy) || 1, k = Math.max(w, minW) / (2 * l), nx = -dy * k, ny = dx * k;
  quad(x1 + nx, y1 + ny, x2 + nx, y2 + ny, x2 - nx, y2 - ny, x1 - nx, y1 - ny);
}
/** Kuunsirppi (jousi): kaari keskipisteen ympäri suuntaan dir, kulma ±span. */
function crescent(cx: number, cy: number, r: number, w: number, dir: number, span: number) {
  if (probing) { touched = true; return; }
  const a0 = dir - span, a1 = dir + span;
  g.moveTo(cx + r * Math.cos(a0), cy + r * Math.sin(a0));
  g.arc(cx, cy, r, a0, a1);
  g.arc(cx, cy, r - w, a1, a0, true);
}

// ---------------------------------------------------------------------------------------------
// Kerrokset (piirtojärjestys) ja niiden värit
// ---------------------------------------------------------------------------------------------

const SHADOW = 0, HORSE = 1, GREY = 2, FUR = 3, FRAME = 4, OGRE = 5, STONE = 6, WASP = 7, LEGS = 8, TEAMD = 9, TEAM = 10,
  LEATHER = 11, SKIN = 12, ORC = 13, GOB = 14, WOOD = 15, STEEL = 16, TEAM2 = 17, GOLD = 18, WHITE = 19, GLOW = 20,
  EMBER = 21, WING = 22, BLACK = 23, RB1 = 24, RB2 = 25, RB3 = 26, NP = 27;
const STYLE: string[] = [
  'rgba(0,0,0,0.26)', '#7a4a26', '#d8d2c6', '#6e6863', '#8c6034', '#9c8a66', '#857b72', '#f0bf2e', '#2a221d', '', '',
  '#6a4a2c', '#f0c79c', '#5e8a37', '#93bd45', '#8a6239', '#d4dbe2', '', '#f2c443', '#f7f3ea', 'rgba(150,215,255,0.55)',
  'rgba(255,140,40,0.9)', 'rgba(240,248,255,0.62)', '#1c1916', '#e5483b', '#f4c534', '#3f9de8',
];
/** Kerrokset, jotka piirretään jokaisella valtakunnan värillä erikseen (tumma, perus, vaalea). */
const TEAM_PASS = new Uint8Array(NP);
TEAM_PASS[TEAMD] = 1; TEAM_PASS[TEAM] = 2; TEAM_PASS[TEAM2] = 3;

const KIND_LIST: FigureKind[] = ['spear', 'sword', 'legion', 'archer', 'rider', 'knight', 'mage', 'catapult', 'wasp',
  'elemental', 'goblin', 'orc', 'wolf', 'ogre', 'rainbow', 'dragon', 'commander',
  'infantry', 'longbow', 'paladin', 'warcaster', 'pyro', 'trebuchet', 'spirit', 'giant', 'drake', 'dragonling'];
const KIND_CODE = Object.fromEntries(KIND_LIST.map((k, i) => [k, i])) as Record<FigureKind, number>;
const K_SPEAR = 0, K_SWORD = 1, K_LEGION = 2, K_ARCHER = 3, K_RIDER = 4, K_KNIGHT = 5, K_MAGE = 6, K_CATAPULT = 7, K_WASP = 8,
  K_ELEMENTAL = 9, K_GOBLIN = 10, K_ORC = 11, K_WOLF = 12, K_OGRE = 13, K_RAINBOW = 14, K_DRAGON = 15, K_COMMANDER = 16,
  K_INFANTRY = 17, K_LONGBOW = 18, K_PALADIN = 19, K_WARCASTER = 20, K_PYRO = 21, K_TREBUCHET = 22, K_SPIRIT = 23, K_GIANT = 24, K_DRAKE = 25, K_DRAGONLING = 26;
const LOOK_BY_CODE = KIND_LIST.map((k) => LOOKS[k]);

// Piirrettävän hahmon tila (ladataan puskureista ennen jokaista hahmoa).
// AN = lajin oma toistuva liike 0..1 (siivet, lippu, heittovarsi, sauvan hehku), LIFT = lentäjän korkeus maasta (px).
// Hahmot eivät lue kelloa itse, joten samat asennot voidaan piirtää valmiiksi kuviksi.
let X = 0, Y = 0, GY = 0, S = 10, D = 1, SW = 0, MOV = 0, FIGHT = 0, ATK = 0, T = 0, FI = 0, SHS = 0, SHX = 0, SHY = 0, AN = 0, LIFT = 0;

// ---------------------------------------------------------------------------------------------
// Hahmot. Koordinaatit: (X, Y) = jalat, S = hahmon korkeus, D = katsesuunta ruudulla (+1 oikealle, -1 vasemmalle).
// Jokainen funktio lisää polkuun vain kerroksen p osat.
// ---------------------------------------------------------------------------------------------

function legs(p: number, x: number, y: number, s: number, w = 0.1) {
  if (p !== LEGS) return;
  const hy = y - 0.42 * s, sw = SW * 0.13 * s;
  seg(x - 0.05 * s, hy, x - 0.08 * s + sw, y, w * s);
  seg(x + 0.05 * s, hy, x + 0.08 * s - sw, y, w * s);
}
function torso(x: number, y: number, s: number, w: number) {
  quad(x - 0.15 * s * w, y - 0.8 * s, x + 0.15 * s * w, y - 0.8 * s, x + 0.2 * s * w, y - 0.36 * s, x - 0.2 * s * w, y - 0.36 * s);
}
/** Pieni ihminen (katapultin miehistö). */
function mini(p: number, x: number, y: number, s: number, d: number) {
  if (p === SHADOW) return ell(x, y, 0.22 * s, 0.07 * s);
  legs(p, x, y, s);
  if (p === TEAM) { torso(x, y, s, 1); seg(x + d * 0.05 * s, y - 0.74 * s, x + d * 0.24 * s, y - 0.5 * s, 0.09 * s); }
  else if (p === SKIN) circ(x, y - 0.9 * s, 0.12 * s);
}
/** Keihäs: pysyssä marssiessa, laskettuna ja pistäen taistelussa. */
function spear(p: number, hx: number, hy: number, s: number, d: number, len: number) {
  if (p !== WOOD && p !== STEEL) return;
  const th = FIGHT ? 1.2 + 0.2 * ATK : 0.12, ux = d * Math.sin(th), uy = -Math.cos(th), push = FIGHT ? (ATK - 0.4) * 0.18 * s : 0;
  const bx = hx + ux * (push - 0.4 * len * s), by = hy + uy * (push - 0.4 * len * s);
  const tx = hx + ux * (push + 0.62 * len * s), ty = hy + uy * (push + 0.62 * len * s);
  if (p === WOOD) seg(bx, by, tx, ty, 0.05 * s, 0.8);
  else tri(tx + ux * 0.17 * s, ty + uy * 0.17 * s, tx - uy * 0.05 * s, ty + ux * 0.05 * s, tx + uy * 0.05 * s, ty - ux * 0.05 * s);
}
/** Miekka tai kirves (axe = kirves): heilahtaa eteen ja alas taistelussa. */
function blade(p: number, hx: number, hy: number, s: number, d: number, len: number, axe = false) {
  const th = FIGHT ? -0.25 + 2 * ATK : 0.45, ux = d * Math.sin(th), uy = -Math.cos(th);
  const ex = hx + ux * len * s, ey = hy + uy * len * s;
  if (axe) {
    if (p === WOOD) seg(hx - ux * 0.1 * s, hy - uy * 0.1 * s, ex, ey, 0.06 * s);
    else if (p === STEEL) {
      const nx = -uy * d, ny = ux * d;
      quad(ex, ey, ex - ux * 0.17 * s, ey - uy * 0.17 * s, ex - ux * 0.2 * s + nx * 0.14 * s, ey - uy * 0.2 * s + ny * 0.14 * s,
        ex + ux * 0.03 * s + nx * 0.15 * s, ey + uy * 0.03 * s + ny * 0.15 * s);
    }
  } else if (p === STEEL) seg(hx, hy, ex, ey, 0.075 * s);
  else if (p === GOLD) seg(hx - uy * 0.07 * s, hy + ux * 0.07 * s, hx + uy * 0.07 * s, hy - ux * 0.07 * s, 0.05 * s, 0.6);
}
/** Kilpi muodostelman mukaan: sivulla, iso etukilpi, scutum tai katos pään päällä. */
function shield(p: number, x: number, y: number, s: number) {
  if (!SHS || (p !== STEEL && p !== TEAM2 && p !== GOLD)) return;
  const cx = x + SHX * s, cy = y - 0.53 * s + SHY * s;
  switch (SHS) {
    case 1: if (p === GOLD) circ(cx, cy, 0.05 * s); else circ(cx, cy, 0.16 * s * (p === STEEL ? 1.18 : 1)); break;
    case 5: if (p === GOLD) circ(cx, cy, 0.06 * s); else circ(cx, cy - 0.04 * s, 0.25 * s * (p === STEEL ? 1.12 : 1)); break;
    case 2: case 3: {
      const w = (SHS === 2 ? 0.26 : 0.46) * s, h = (SHS === 2 ? 0.44 : 0.56) * s, e = p === STEEL ? 0.035 * s : 0;
      if (p === GOLD) circ(cx, cy, 0.055 * s);
      else box(cx - w / 2 - e, cy - h / 2 - e, w + 2 * e, h + 2 * e);
      break;
    }
    case 4: {
      const e = p === STEEL ? 0.03 * s : 0;
      if (p !== GOLD) box(x - 0.26 * s - e, y - 1.16 * s - e, 0.52 * s + 2 * e, 0.11 * s + 2 * e);
      break;
    }
  }
}

/** Pelkkä kilpi valmiiksi kuvaksi (origo jalkapisteessä). */
function shieldOnly(p: number, s: number) { shield(p, 0, 0, s); }

/** Jalkamies: 0 = keihäs, 1 = miekka, 2 = gladius (legioona). */
function soldier(p: number, weapon: number, helm: boolean) {
  const x = X, y = Y, s = S, d = D;
  if (p === SHADOW) return ell(x, GY, 0.26 * s, 0.08 * s);
  legs(p, x, y, s);
  const hx = x + d * 0.2 * s, hy = y - 0.55 * s;
  if (p === TEAM) { torso(x, y, s, 1); seg(x + d * 0.06 * s, y - 0.74 * s, hx, hy, 0.09 * s); }
  else if (p === SKIN) { circ(x, y - 0.9 * s, 0.12 * s); circ(hx, hy, 0.045 * s); }
  else if (p === STEEL && helm) dome(x, y - 0.92 * s, 0.135 * s);
  else if (p === TEAM2 && weapon === 2) box(x - 0.03 * s, y - 1.12 * s, 0.06 * s, 0.1 * s);
  if (weapon === 0) spear(p, hx, hy, s, d, 1.15);
  else blade(p, hx, hy, s, d, weapon === 2 ? 0.3 : 0.4);
  shield(p, x, y, s);
}

function archer(p: number) {
  const x = X, y = Y, s = S, d = D;
  if (p === SHADOW) return ell(x, GY, 0.26 * s, 0.08 * s);
  legs(p, x, y, s);
  const hx = x + d * 0.24 * s, hy = y - 0.6 * s;
  if (p === TEAM) { torso(x, y, s, 0.95); seg(x + d * 0.06 * s, y - 0.74 * s, hx, hy, 0.085 * s); }
  else if (p === SKIN) { circ(x, y - 0.9 * s, 0.12 * s); circ(hx, hy, 0.045 * s); }
  else if (p === LEATHER) { box(x - d * 0.16 * s - 0.045 * s, y - 0.86 * s, 0.09 * s, 0.32 * s); dome(x, y - 0.93 * s, 0.13 * s); }
  else if (p === WOOD || p === STEEL) {
    const cx = hx - d * 0.2 * s, r = 0.32 * s, dir = d > 0 ? 0 : Math.PI, span = 1.05;
    const tx = cx + r * Math.cos(dir), ty1 = hy - r * Math.sin(span), ty2 = hy + r * Math.sin(span), tx2 = cx + r * Math.cos(dir) * Math.cos(span);
    if (p === WOOD) {
      crescent(cx, hy, r, Math.max(0.06 * s, 0.9), dir, span);
      if (FIGHT && ATK > 0.25) seg(tx2 - d * 0.18 * s * ATK, hy, tx + d * 0.12 * s, hy, 0.035 * s, 0.6);
    } else {
      const pull = FIGHT ? tx2 - d * 0.2 * s * ATK : tx2;
      seg(tx2, ty1, pull, hy, 0.02 * s, 0.5);
      seg(pull, hy, tx2, ty2, 0.02 * s, 0.5);
    }
  }
}

function mage(p: number) {
  const x = X, y = Y, s = S, d = D;
  if (p === SHADOW) return ell(x, GY, 0.26 * s, 0.08 * s);
  const sx = x + d * 0.25 * s, top = y - 1.18 * s, glow = FIGHT ? 0.17 + 0.1 * ATK : 0.12 + 0.025 * Math.sin(AN * TAU);
  if (p === LEGS) { seg(x - 0.06 * s + SW * 0.05 * s, y - 0.12 * s, x - 0.07 * s + SW * 0.08 * s, y, 0.1 * s); seg(x + 0.06 * s, y - 0.12 * s, x + 0.07 * s - SW * 0.08 * s, y, 0.1 * s); }
  else if (p === TEAM) {
    quad(x - 0.14 * s, y - 0.8 * s, x + 0.14 * s, y - 0.8 * s, x + 0.24 * s, y - 0.06 * s, x - 0.24 * s, y - 0.06 * s);
    seg(x + d * 0.06 * s, y - 0.74 * s, sx, y - 0.62 * s, 0.09 * s);
  } else if (p === SKIN) { circ(x, y - 0.9 * s, 0.12 * s); circ(sx, y - 0.62 * s, 0.045 * s); }
  else if (p === WHITE) { tri(x - 0.08 * s + d * 0.04 * s, y - 0.86 * s, x + 0.08 * s + d * 0.04 * s, y - 0.86 * s, x + d * 0.05 * s, y - 0.66 * s); circ(sx, top, 0.045 * s); }
  else if (p === TEAM2) { tri(x - 0.2 * s, y - 0.97 * s, x + 0.2 * s, y - 0.97 * s, x - d * 0.1 * s, y - 1.38 * s); box(x - 0.22 * s, y - 1.0 * s, 0.44 * s, 0.05 * s); }
  else if (p === WOOD) seg(sx, y - 0.02 * s, sx, top, 0.055 * s);
  else if (p === GLOW) { circ(sx, top, glow * s); if (FIGHT) circ(sx, top, glow * 1.7 * s); }
}

function goblin(p: number) {
  const x = X, y = Y, s = S, d = D;
  if (p === SHADOW) return ell(x, GY, 0.24 * s, 0.08 * s);
  legs(p, x, y, s, 0.12);
  const hx = x + d * 0.22 * s, hy = y - 0.52 * s;
  if (p === LEATHER) { torso(x, y, s, 1.05); seg(x + d * 0.06 * s, y - 0.72 * s, hx, hy, 0.1 * s); }
  else if (p === TEAM) { seg(x - 0.15 * s, y - 0.78 * s, x + 0.17 * s, y - 0.42 * s, 0.09 * s); box(x - 0.2 * s, y - 0.44 * s, 0.4 * s, 0.07 * s); }
  else if (p === GOB) {
    circ(x, y - 0.88 * s, 0.16 * s); circ(hx, hy, 0.05 * s);
    tri(x - 0.12 * s, y - 0.92 * s, x - 0.32 * s, y - 1.02 * s, x - 0.12 * s, y - 0.84 * s);
    tri(x + 0.12 * s, y - 0.92 * s, x + 0.32 * s, y - 1.02 * s, x + 0.12 * s, y - 0.84 * s);
  } else if (p === BLACK) circ(x + d * 0.07 * s, y - 0.9 * s, 0.03 * s);
  spear(p, hx, hy, s, d, 0.85);
}

function orc(p: number) {
  const x = X, y = Y, s = S, d = D;
  if (p === SHADOW) return ell(x, GY, 0.3 * s, 0.09 * s);
  legs(p, x, y, s, 0.13);
  const hx = x + d * 0.26 * s, hy = y - 0.54 * s;
  if (p === LEATHER) torso(x, y, s, 1.3);
  else if (p === TEAM) { circ(x - 0.18 * s, y - 0.78 * s, 0.085 * s); circ(x + 0.18 * s, y - 0.78 * s, 0.085 * s); box(x - 0.25 * s, y - 0.47 * s, 0.5 * s, 0.08 * s); }
  else if (p === ORC) { circ(x + d * 0.02 * s, y - 0.9 * s, 0.13 * s); seg(x + d * 0.1 * s, y - 0.74 * s, hx, hy, 0.11 * s); circ(hx, hy, 0.055 * s); }
  else if (p === WHITE) { tri(x + d * 0.05 * s, y - 0.86 * s, x + d * 0.09 * s, y - 0.86 * s, x + d * 0.07 * s, y - 0.95 * s); }
  blade(p, hx, hy, s, d, 0.48, true);
}

function commander(p: number) {
  const x = X, y = Y, s = S, d = D;
  if (p === SHADOW) return ell(x, GY, 0.3 * s, 0.09 * s);
  legs(p, x, y, s);
  const hx = x + d * 0.2 * s, hy = y - 0.55 * s, px = x - d * 0.24 * s, wave = Math.sin(AN * TAU) * 0.05 * s;
  if (p === TEAMD) {
    const fl = (MOV ? 0.08 : 0.03) * s * Math.sin(AN * TAU + 1);
    quad(x + d * 0.12 * s, y - 0.82 * s, x - d * 0.15 * s, y - 0.82 * s, x - d * (0.34 * s + fl), y - 0.1 * s, x + d * 0.04 * s, y - 0.14 * s);
  } else if (p === TEAM) {
    torso(x, y, s, 1.05); seg(x + d * 0.06 * s, y - 0.74 * s, hx, hy, 0.09 * s);
    // Lippu liehuu tangosta taaksepäin.
    quad(px, y - 1.95 * s, px - d * 0.62 * s, y - 1.92 * s + wave, px - d * 0.6 * s, y - 1.52 * s + wave, px, y - 1.55 * s);
  } else if (p === SKIN) { circ(x, y - 0.9 * s, 0.12 * s); circ(hx, hy, 0.045 * s); circ(px, y - 0.6 * s, 0.045 * s); }
  else if (p === STEEL) quad(x - 0.13 * s, y - 0.78 * s, x + 0.13 * s, y - 0.78 * s, x + 0.11 * s, y - 0.52 * s, x - 0.11 * s, y - 0.52 * s);
  else if (p === GOLD) {
    box(x - 0.11 * s, y - 1.05 * s, 0.22 * s, 0.05 * s);
    tri(x - 0.11 * s, y - 1.0 * s, x - 0.04 * s, y - 1.0 * s, x - 0.11 * s, y - 1.13 * s);
    tri(x - 0.05 * s, y - 1.0 * s, x + 0.05 * s, y - 1.0 * s, x, y - 1.15 * s);
    tri(x + 0.04 * s, y - 1.0 * s, x + 0.11 * s, y - 1.0 * s, x + 0.11 * s, y - 1.13 * s);
    circ(px, y - 1.98 * s, 0.05 * s);
  } else if (p === WOOD) seg(px, y - 0.05 * s, px, y - 1.98 * s, 0.05 * s);
  else if (p === WHITE) circ(px - d * 0.3 * s, y - 1.74 * s + wave, 0.08 * s);
  blade(p, hx, hy, s, d, 0.42);
}

/** Ratsumies tai ritari (knight: harmaa hevonen, loimi, peitset ja kilpi). */
function rider(p: number, knight: boolean) {
  const x = X, y = Y, s = S, d = D;
  if (p === SHADOW) return ell(x, GY, 0.5 * s, 0.1 * s);
  const body = knight ? GREY : HORSE;
  if (p === body) {
    ell(x, y - 0.52 * s, 0.4 * s, 0.16 * s);
    quad(x + d * 0.22 * s, y - 0.6 * s, x + d * 0.38 * s, y - 0.52 * s, x + d * 0.5 * s, y - 0.86 * s, x + d * 0.38 * s, y - 0.92 * s);
    seg(x + d * 0.44 * s, y - 0.88 * s, x + d * 0.66 * s, y - 0.76 * s, 0.12 * s);
    tri(x + d * 0.4 * s, y - 0.92 * s, x + d * 0.46 * s, y - 0.93 * s, x + d * 0.42 * s, y - 1.02 * s);
  } else if (p === LEGS) {
    const a = SW * 0.14 * s, ly = y - 0.45 * s;
    seg(x + d * 0.3 * s, ly, x + d * 0.3 * s + a, y, 0.075 * s);
    seg(x + d * 0.2 * s, ly, x + d * 0.2 * s - a, y, 0.075 * s);
    seg(x - d * 0.24 * s, ly, x - d * 0.24 * s - a, y, 0.075 * s);
    seg(x - d * 0.32 * s, ly, x - d * 0.32 * s + a, y, 0.075 * s);
    seg(x - d * 0.38 * s, y - 0.58 * s, x - d * 0.54 * s, y - 0.3 * s, 0.07 * s);
    seg(x - d * 0.02 * s, y - 0.62 * s, x + d * 0.04 * s, y - 0.4 * s, 0.07 * s);
  } else if (p === TEAM) {
    quad(x - d * 0.16 * s, y - 0.98 * s, x + d * 0.08 * s, y - 0.98 * s, x + d * 0.1 * s, y - 0.62 * s, x - d * 0.18 * s, y - 0.62 * s);
    if (knight) quad(x - 0.4 * s, y - 0.6 * s, x + 0.36 * s, y - 0.6 * s, x + 0.38 * s, y - 0.36 * s, x - 0.42 * s, y - 0.36 * s);
    else box(x - 0.17 * s, y - 0.64 * s, 0.32 * s, 0.14 * s);
  } else if (p === SKIN && !knight) circ(x - d * 0.03 * s, y - 1.09 * s, 0.11 * s);
  else if (p === STEEL && knight) { circ(x - d * 0.03 * s, y - 1.09 * s, 0.115 * s); }
  else if (p === TEAM2 && knight) {
    tri(x - d * 0.03 * s, y - 1.2 * s, x - d * 0.2 * s, y - 1.28 * s, x - d * 0.06 * s, y - 1.12 * s);
  }
  const hx = x + d * 0.14 * s, hy = y - 0.78 * s;
  if (knight) {
    const th = FIGHT ? 1.3 : 0.28, ux = d * Math.sin(th), uy = -Math.cos(th), push = FIGHT ? ATK * 0.15 * s : 0;
    const tx = hx + ux * (1.0 * s + push), ty = hy + uy * (1.0 * s + push);
    if (p === WOOD) seg(hx - ux * 0.35 * s, hy - uy * 0.35 * s, tx, ty, 0.06 * s);
    else if (p === TEAM2) tri(tx - ux * 0.12 * s, ty - uy * 0.12 * s, tx - ux * 0.3 * s, ty - uy * 0.3 * s, tx - ux * 0.2 * s - d * 0.16 * s, ty - uy * 0.2 * s + 0.05 * s);
    else if (p === STEEL) tri(tx + ux * 0.14 * s, ty + uy * 0.14 * s, tx - uy * 0.04 * s, ty + ux * 0.04 * s, tx + uy * 0.04 * s, ty - ux * 0.04 * s);
    // Kilpi kyljessä.
    if (p === STEEL) circ(x + d * 0.04 * s, y - 0.78 * s, 0.15 * s);
    else if (p === TEAM2) circ(x + d * 0.04 * s, y - 0.78 * s, 0.12 * s);
  } else spear(p, hx, hy, s, d, 1.0);
}

function wolf(p: number) {
  const x = X, y = Y, s = S, d = D;
  if (p === SHADOW) return ell(x, GY, 0.42 * s, 0.08 * s);
  if (p === FUR) {
    ell(x, y - 0.33 * s, 0.34 * s, 0.13 * s);
    circ(x + d * 0.33 * s, y - 0.44 * s, 0.11 * s);
    tri(x + d * 0.38 * s, y - 0.49 * s, x + d * 0.58 * s, y - 0.41 * s, x + d * 0.38 * s, y - 0.37 * s);
    tri(x + d * 0.26 * s, y - 0.5 * s, x + d * 0.34 * s, y - 0.52 * s, x + d * 0.27 * s, y - 0.64 * s);
    seg(x - d * 0.3 * s, y - 0.37 * s, x - d * 0.55 * s, y - 0.5 * s, 0.08 * s);
    const a = SW * 0.13 * s;
    seg(x + d * 0.22 * s, y - 0.3 * s, x + d * 0.22 * s + a, y, 0.07 * s);
    seg(x + d * 0.14 * s, y - 0.3 * s, x + d * 0.14 * s - a, y, 0.07 * s);
    seg(x - d * 0.2 * s, y - 0.3 * s, x - d * 0.2 * s - a, y, 0.07 * s);
    seg(x - d * 0.27 * s, y - 0.3 * s, x - d * 0.27 * s + a, y, 0.07 * s);
  } else if (p === TEAM) quad(x - d * 0.13 * s, y - 0.78 * s, x + d * 0.04 * s, y - 0.78 * s, x + d * 0.07 * s, y - 0.44 * s, x - d * 0.15 * s, y - 0.44 * s);
  else if (p === GOB) circ(x - d * 0.04 * s, y - 0.86 * s, 0.1 * s);
  else if (p === BLACK) circ(x + d * 0.37 * s, y - 0.46 * s, 0.025 * s);
  else if (p === WOOD || p === STEEL) spear(p, x + d * 0.1 * s, y - 0.66 * s, s, d, 0.75);
}

function catapult(p: number) {
  const x = X, y = Y, s = S, d = D;
  if (p === SHADOW) ell(x, GY, 0.75 * s, 0.13 * s);
  // Heittovarsi: lepää takaviistossa, laukaistaessa iskee eteen ja kelataan hitaasti takaisin.
  let a = -0.35;
  let loaded = true;
  if (FIGHT) {
    const u = AN;
    if (u < 0.1) { a = -0.35 + (u / 0.1) * 2.25; loaded = false; } else if (u < 0.5) { a = 1.9 - ((u - 0.1) / 0.4) * 2.25; loaded = false; }
  }
  const pvx = x, pvy = y - 0.74 * s, ux = -d * Math.cos(a), uy = -Math.sin(a);
  const ex = pvx + ux * 0.85 * s, ey = pvy + uy * 0.85 * s;
  if (p === FRAME) {
    box(x - 0.62 * s, y - 0.32 * s, 1.24 * s, 0.11 * s);
    seg(x - 0.22 * s, y - 0.3 * s, x, y - 0.8 * s, 0.09 * s);
    seg(x + 0.22 * s, y - 0.3 * s, x, y - 0.8 * s, 0.09 * s);
  } else if (p === LEGS) {
    circ(x - 0.42 * s, y - 0.15 * s, 0.15 * s); circ(x + 0.42 * s, y - 0.15 * s, 0.15 * s);
    circ(ex, ey, 0.08 * s);
  } else if (p === WOOD) seg(pvx - ux * 0.25 * s, pvy - uy * 0.25 * s, ex, ey, 0.085 * s);
  else if (p === STONE && loaded) circ(ex, ey - 0.06 * s, 0.075 * s);
  else if (p === TEAM) box(x - 0.2 * s, y - 0.32 * s, 0.4 * s, 0.11 * s);
  const cs = 0.78 * s;
  if (p === SHADOW || p === LEGS || p === TEAM || p === SKIN) {
    mini(p, x - d * 0.82 * s, y + 0.04 * s, cs, d);
    mini(p, x + d * 0.72 * s, y + 0.1 * s, cs, -d);
  }
}

function wasp(p: number) {
  const x = X, s = S, d = D, by = GY - LIFT;
  if (p === SHADOW) return ell(x, GY, 0.2 * s, 0.075 * s);
  if (p === LEGS) {
    seg(x, by + 0.06 * s, x - d * 0.06 * s, by + 0.2 * s, 0.03 * s, 0.6);
    seg(x + d * 0.06 * s, by + 0.05 * s, x + d * 0.1 * s, by + 0.18 * s, 0.03 * s, 0.6);
  } else if (p === WASP) ell(x - d * 0.2 * s, by + 0.03 * s, 0.21 * s, 0.12 * s, d * 0.25);
  else if (p === TEAM) circ(x + d * 0.03 * s, by - 0.01 * s, 0.085 * s);
  else if (p === BLACK) {
    box(x - d * 0.15 * s - 0.025 * s, by - 0.07 * s, 0.05 * s, 0.19 * s);
    box(x - d * 0.27 * s - 0.025 * s, by - 0.05 * s, 0.05 * s, 0.17 * s);
    circ(x + d * 0.16 * s, by - 0.02 * s, 0.07 * s);
    tri(x - d * 0.38 * s, by + 0.06 * s, x - d * 0.52 * s, by + 0.14 * s, x - d * 0.37 * s, by + 0.12 * s);
  } else if (p === WING) {
    // Siivet välkkyvät joka kuvassa eri asentoon.
    if (AN < 0.5) { ell(x - d * 0.06 * s, by - 0.17 * s, 0.22 * s, 0.09 * s, -d * 0.5); ell(x + d * 0.02 * s, by - 0.14 * s, 0.16 * s, 0.06 * s, -d * 0.9); }
    else { ell(x - d * 0.08 * s, by - 0.08 * s, 0.23 * s, 0.05 * s, -d * 0.1); ell(x, by - 0.1 * s, 0.17 * s, 0.07 * s, d * 0.3); }
  }
}

function dragon(p: number) {
  const x = X, s = S, d = D, flap = Math.sin(AN * TAU), by = GY - LIFT;
  if (p === SHADOW) return ell(x, GY, 0.9 * s, 0.17 * s);
  const tipY = by - 0.95 * s * flap, sway = Math.sin(AN * TAU + 1.5) * 0.08 * s;
  if (p === TEAMD) {
    quad(x + d * 0.18 * s, by - 0.06 * s, x - d * 0.25 * s, tipY - 0.15 * s, x - d * 0.72 * s, by - 0.3 * s * flap - 0.05 * s, x - d * 0.2 * s, by + 0.02 * s);
    quad(x + d * 0.3 * s, by - 0.04 * s, x + d * 0.05 * s, tipY, x - d * 0.45 * s, by - 0.2 * s * flap, x - d * 0.05 * s, by + 0.05 * s);
  } else if (p === TEAM) {
    ell(x, by, 0.45 * s, 0.16 * s);
    seg(x + d * 0.32 * s, by - 0.04 * s, x + d * 0.6 * s, by - 0.34 * s, 0.14 * s);
    ell(x + d * 0.7 * s, by - 0.36 * s, 0.14 * s, 0.08 * s, d * 0.2);
    seg(x - d * 0.38 * s, by + 0.02 * s, x - d * 0.78 * s, by + 0.12 * s + sway, 0.11 * s);
    seg(x - d * 0.78 * s, by + 0.12 * s + sway, x - d * 1.05 * s, by - 0.02 * s - sway, 0.06 * s);
    tri(x - d * 1.03 * s, by - 0.07 * s - sway, x - d * 1.18 * s, by - 0.06 * s - sway, x - d * 1.06 * s, by + 0.05 * s - sway);
  } else if (p === GOLD) {
    ell(x + d * 0.03 * s, by + 0.08 * s, 0.3 * s, 0.05 * s);
    if (FIGHT) tri(x + d * 0.82 * s, by - 0.36 * s, x + d * (1.2 + 0.2 * ATK) * s, by - 0.3 * s, x + d * (1.2 + 0.2 * ATK) * s, by - 0.2 * s);
  } else if (p === WHITE) tri(x + d * 0.64 * s, by - 0.42 * s, x + d * 0.6 * s, by - 0.56 * s, x + d * 0.7 * s, by - 0.43 * s);
  else if (p === BLACK) circ(x + d * 0.72 * s, by - 0.39 * s, 0.025 * s);
  else if (p === EMBER && FIGHT) {
    const len = (0.6 + 0.45 * ATK) * s;
    tri(x + d * 0.8 * s, by - 0.36 * s, x + d * (0.8 * s + len), by - 0.5 * s, x + d * (0.8 * s + len), by - 0.08 * s);
  }
}

function rainbow(p: number) {
  const x = X, s = S, d = D, flap = Math.sin(AN * TAU), by = GY - LIFT;
  if (p === SHADOW) return ell(x, GY, 0.45 * s, 0.1 * s);
  const k = p === RB1 ? 0 : p === RB2 ? 1 : p === RB3 ? 2 : -1;
  if (k >= 0) {
    const sc = 1 - k * 0.2;
    tri(x - d * 0.05 * s, by - 0.04 * s, x - d * (0.5 * sc) * s, by - (0.75 * sc) * s * flap - 0.05 * s, x - d * (0.62 * sc) * s, by - 0.06 * s);
    seg(x - d * 0.25 * s, by + 0.02 * s + k * 0.05 * s, x - d * 0.95 * s, by + 0.12 * s + k * 0.07 * s + Math.sin(AN * TAU + k) * 0.05 * s, 0.06 * s);
  } else if (p === WHITE) {
    ell(x, by, 0.32 * s, 0.13 * s, d * -0.1);
    circ(x + d * 0.32 * s, by - 0.13 * s, 0.11 * s);
  } else if (p === GOLD) tri(x + d * 0.4 * s, by - 0.16 * s, x + d * 0.56 * s, by - 0.1 * s, x + d * 0.4 * s, by - 0.08 * s);
  else if (p === TEAM) box(x - 0.08 * s, by - 0.13 * s, 0.16 * s, 0.24 * s);
  else if (p === TEAM2) tri(x + d * 0.28 * s, by - 0.2 * s, x + d * 0.36 * s, by - 0.22 * s, x + d * 0.24 * s, by - 0.36 * s);
  else if (p === BLACK) circ(x + d * 0.35 * s, by - 0.15 * s, 0.025 * s);
}

function ogre(p: number) {
  const x = X, y = Y, s = S, d = D;
  if (p === SHADOW) return ell(x, GY, 0.32 * s, 0.09 * s);
  const hx = x + d * 0.3 * s, hy = y - 0.5 * s;
  if (p === OGRE) {
    const sw = SW * 0.1 * s;
    seg(x - 0.1 * s, y - 0.4 * s, x - 0.12 * s + sw, y, 0.13 * s);
    seg(x + 0.1 * s, y - 0.4 * s, x + 0.12 * s - sw, y, 0.13 * s);
    ell(x, y - 0.6 * s, 0.25 * s, 0.26 * s);
    circ(x + d * 0.06 * s, y - 0.92 * s, 0.11 * s);
    seg(x + d * 0.18 * s, y - 0.76 * s, hx, hy, 0.11 * s);
    seg(x - d * 0.18 * s, y - 0.76 * s, x - d * 0.28 * s, y - 0.44 * s, 0.1 * s);
  } else if (p === LEATHER) quad(x - 0.22 * s, y - 0.46 * s, x + 0.22 * s, y - 0.46 * s, x + 0.15 * s, y - 0.3 * s, x - 0.15 * s, y - 0.3 * s);
  else if (p === TEAM) box(x - 0.24 * s, y - 0.5 * s, 0.48 * s, 0.06 * s);
  else if (p === WHITE) { tri(x + d * 0.1 * s, y - 0.86 * s, x + d * 0.14 * s, y - 0.86 * s, x + d * 0.12 * s, y - 0.95 * s); }
  else if (p === BLACK) circ(x + d * 0.11 * s, y - 0.94 * s, 0.022 * s);
  else if (p === WOOD) {
    const th = FIGHT ? -0.3 + 2.1 * ATK : 0.35, ux = d * Math.sin(th), uy = -Math.cos(th);
    seg(hx - ux * 0.08 * s, hy - uy * 0.08 * s, hx + ux * 0.5 * s, hy + uy * 0.5 * s, 0.08 * s);
    circ(hx + ux * 0.5 * s, hy + uy * 0.5 * s, 0.075 * s);
  }
}

function elemental(p: number) {
  const x = X, y = Y, s = S, d = D;
  if (p === SHADOW) return ell(x, GY, 0.34 * s, 0.09 * s);
  if (p === STONE) {
    const sw = SW * 0.08 * s, raise = FIGHT ? ATK * 0.35 * s : 0;
    seg(x - 0.11 * s, y - 0.42 * s, x - 0.12 * s + sw, y, 0.15 * s);
    seg(x + 0.11 * s, y - 0.42 * s, x + 0.12 * s - sw, y, 0.15 * s);
    quad(x - 0.28 * s, y - 0.84 * s, x + 0.29 * s, y - 0.86 * s, x + 0.21 * s, y - 0.4 * s, x - 0.2 * s, y - 0.42 * s);
    quad(x - 0.11 * s, y - 1.06 * s, x + 0.13 * s, y - 1.04 * s, x + 0.11 * s, y - 0.84 * s, x - 0.1 * s, y - 0.86 * s);
    seg(x - d * 0.28 * s, y - 0.8 * s, x - d * 0.36 * s, y - 0.42 * s, 0.13 * s);
    seg(x + d * 0.28 * s, y - 0.8 * s, x + d * 0.4 * s, y - 0.44 * s - raise, 0.13 * s);
    circ(x - d * 0.36 * s, y - 0.38 * s, 0.1 * s);
    circ(x + d * 0.4 * s, y - 0.4 * s - raise, 0.1 * s);
  } else if (p === EMBER) {
    circ(x + d * 0.03 * s - 0.04 * s, y - 0.97 * s, 0.026 * s);
    circ(x + d * 0.03 * s + 0.04 * s, y - 0.97 * s, 0.026 * s);
    seg(x - 0.05 * s, y - 0.78 * s, x + 0.05 * s, y - 0.56 * s, 0.025 * s, 0.6);
  } else if (p === TEAM2) quad(x, y - 0.76 * s, x + 0.07 * s, y - 0.66 * s, x, y - 0.56 * s, x - 0.07 * s, y - 0.66 * s);
}

/** Paladiini: ritari kultaisin kypärin ja olkapäin. */
function paladin(p: number) {
  rider(p, true);
  if (p === GOLD) { circ(X - D * 0.03 * S, Y - 1.12 * S, 0.1 * S); ell(X, Y - 0.84 * S, 0.15 * S, 0.05 * S); }
}
/** Tulivelho: velho, jonka ympärillä liekehtii. */
function pyro(p: number) {
  mage(p);
  if (p === EMBER) for (let i = 0; i < 3; i++) {
    const a = AN * TAU + i * 2.1, x = X + Math.cos(a) * 0.32 * S, y = Y - (0.55 + 0.1 * i) * S;
    tri(x - 0.06 * S, y, x + 0.06 * S, y, x, y - 0.2 * S);
  }
}
/** Tulihenki: liekki, jolla on kasvot. */
function spirit(p: number) {
  const x = X, y = Y - 0.08 * S, s = S, w = Math.sin(AN * TAU) * 0.06 * s;
  if (p === SHADOW) return ell(x, GY, 0.22 * s, 0.07 * s);
  if (p === EMBER) {
    ell(x, y - 0.3 * s, 0.25 * s, 0.28 * s);
    tri(x - 0.24 * s, y - 0.36 * s, x + 0.1 * s, y - 0.42 * s, x - 0.08 * s + w, y - 0.95 * s);
    tri(x - 0.06 * s, y - 0.4 * s, x + 0.24 * s, y - 0.34 * s, x + 0.12 * s - w, y - 0.78 * s);
  } else if (p === GOLD) { ell(x, y - 0.26 * s, 0.14 * s, 0.17 * s); tri(x - 0.1 * s, y - 0.34 * s, x + 0.1 * s, y - 0.34 * s, x + w, y - 0.64 * s); }
  else if (p === BLACK) { circ(x + D * 0.05 * s - 0.05 * s, y - 0.32 * s, 0.028 * s); circ(x + D * 0.05 * s + 0.05 * s, y - 0.32 * s, 0.028 * s); }
}

function emit(k: number, p: number) {
  switch (k) {
    case K_SPEAR: return soldier(p, 0, false);
    case K_SWORD: return soldier(p, 1, true);
    case K_LEGION: return soldier(p, 2, true);
    case K_ARCHER: return archer(p);
    case K_RIDER: return rider(p, false);
    case K_KNIGHT: return rider(p, true);
    case K_MAGE: return mage(p);
    case K_CATAPULT: return catapult(p);
    case K_WASP: return wasp(p);
    case K_ELEMENTAL: return elemental(p);
    case K_GOBLIN: return goblin(p);
    case K_ORC: return orc(p);
    case K_WOLF: return wolf(p);
    case K_OGRE: return ogre(p);
    case K_RAINBOW: return rainbow(p);
    case K_DRAGON: return dragon(p);
    case K_COMMANDER: return commander(p);
    case K_INFANTRY: return soldier(p, 1, false);
    case K_LONGBOW: return archer(p);
    case K_PALADIN: return paladin(p);
    case K_WARCASTER: return mage(p);
    case K_PYRO: return pyro(p);
    case K_TREBUCHET: return catapult(p);
    case K_SPIRIT: return spirit(p);
    case K_GIANT: return elemental(p);
    case K_DRAKE: case K_DRAGONLING: return dragon(p);
  }
}

/** Mitkä kerrokset kukin laji käyttää: selvitetään kerran kokeilemalla, ettei turhia kierroksia tehdä. */
const USES = new Uint8Array(KIND_LIST.length * NP);
const PASS_KINDS = new Uint32Array(NP);
probing = true;
for (let k = 0; k < KIND_LIST.length; k++) for (let p = 0; p < NP; p++) {
  touched = false;
  for (let v = 0; v < 12; v++) { FIGHT = v & 1; ATK = 0.05; SHS = v >> 1; AN = (v & 1) * 0.5; MOV = 1; emit(k, p); }
  if (touched) { USES[k * NP + p] = 1; PASS_KINDS[p] |= 1 << k; }
}
probing = false;
FIGHT = 0; SHS = 0;

// ---------------------------------------------------------------------------------------------
// Hahmopuskurit (jaettu kaikille kerroksille; ei varauksia kuvaa kohden)
// ---------------------------------------------------------------------------------------------

let CAP = 4096;
let FX = new Float32Array(CAP), FY = new Float32Array(CAP), FS = new Float32Array(CAP), FW = new Float32Array(CAP), FA = new Float32Array(CAP),
  FSX = new Float32Array(CAP), FSY = new Float32Array(CAP), FAN = new Float32Array(CAP), FAL = new Float32Array(CAP), FLF = new Float32Array(CAP),
  FK = new Uint8Array(CAP), FC = new Uint8Array(CAP), FF = new Uint8Array(CAP), FSH = new Uint8Array(CAP), FD = new Int8Array(CAP), FIX = new Int32Array(CAP);
function grow() {
  CAP *= 2;
  const f = (a: Float32Array) => { const b = new Float32Array(CAP); b.set(a); return b; };
  const u = (a: Uint8Array) => { const b = new Uint8Array(CAP); b.set(a); return b; };
  FX = f(FX); FY = f(FY); FS = f(FS); FW = f(FW); FA = f(FA); FSX = f(FSX); FSY = f(FSY); FAN = f(FAN); FAL = f(FAL); FLF = f(FLF);
  FK = u(FK); FC = u(FC); FF = u(FF); FSH = u(FSH);
  const d = new Int8Array(CAP); d.set(FD); FD = d;
  const i = new Int32Array(CAP); i.set(FIX); FIX = i;
}
/** Hahmon ja kilven valmiin kuvan indeksi (vain kuvatilassa). */
let FSP = new Int32Array(CAP), FSS = new Int32Array(CAP);
let frameNo = 0;
/** Lataa hahmon f piirtotilaan: askeleen keinahdus, joutilaan huojunta ja iskun syöksähdys siirtävät koko hahmoa. */
function load(f: number) {
  X = FX[f]; GY = Y = FY[f]; S = FS[f]; D = FD[f]; FI = FIX[f];
  const fl = FF[f];
  MOV = fl & 1; FIGHT = (fl >> 1) & 1;
  const w = FW[f] * TAU;
  if (MOV) { SW = Math.sin(w); Y -= Math.abs(Math.cos(w)) * 0.05 * S; }
  else { SW = 0; X += Math.sin(T * 1.3 + FI * 1.7) * 0.02 * S; }
  ATK = FA[f];
  if (FIGHT) X += D * ATK * 0.05 * S;
  SHS = FSH[f]; SHX = FSX[f]; SHY = FSY[f];
  AN = FAN[f]; LIFT = FLF[f];
}

/** Lajin toistuvan liikkeen (AN) nopeus kierroksina sekunnissa ja valmiiksi piirrettävien vaiheiden määrä. */
const AN_RATE = new Float32Array(KIND_LIST.length), AN_STEPS = new Uint8Array(KIND_LIST.length).fill(1);
AN_RATE[K_DRAGON] = 0.5; AN_STEPS[K_DRAGON] = 8;
AN_RATE[K_RAINBOW] = 0.65; AN_STEPS[K_RAINBOW] = 8;
AN_RATE[K_COMMANDER] = 0.5; AN_STEPS[K_COMMANDER] = 6;
AN_RATE[K_MAGE] = 0.5; AN_STEPS[K_MAGE] = 4;
AN_RATE[K_CATAPULT] = 1 / 2.6; AN_STEPS[K_CATAPULT] = 16;
AN_STEPS[K_WASP] = 2;
AN_RATE[K_WARCASTER] = 0.5; AN_STEPS[K_WARCASTER] = 4;
AN_RATE[K_PYRO] = 0.5; AN_STEPS[K_PYRO] = 6;
AN_RATE[K_TREBUCHET] = 1 / 2.6; AN_STEPS[K_TREBUCHET] = 16;
AN_RATE[K_SPIRIT] = 0.9; AN_STEPS[K_SPIRIT] = 6;
AN_RATE[K_DRAKE] = 0.6; AN_STEPS[K_DRAKE] = 8;
AN_RATE[K_DRAGONLING] = 1; AN_STEPS[K_DRAGONLING] = 8;
/** Valmiin kuvan rajat hahmon korkeuksina jalkapisteestä (lentäjillä rungosta): puolileveys, ylös, alas. */
const BOUNDS: number[][] = [
  [1.05, 1.5, 0.15], [0.75, 1.3, 0.15], [0.7, 1.3, 0.15], [0.75, 1.25, 0.15], [1.35, 1.95, 0.15], [1.45, 1.95, 0.15],
  [0.6, 1.45, 0.15], [1.15, 1.7, 0.25], [0.65, 0.45, 0.3], [0.6, 1.15, 0.15], [0.9, 1.2, 0.15], [0.85, 1.2, 0.15],
  [0.85, 1.05, 0.15], [0.95, 1.3, 0.15], [1.05, 0.95, 0.35], [1.65, 1.25, 0.4], [1.0, 2.1, 0.15],
  [0.75, 1.3, 0.15], [0.75, 1.25, 0.15], [1.45, 1.95, 0.15], [0.6, 1.45, 0.15], [0.6, 1.45, 0.15], [1.15, 1.7, 0.25], [0.45, 1.15, 0.15], [0.6, 1.15, 0.15], [1.65, 1.25, 0.4], [1.65, 1.25, 0.4],
];
const SHIELD_BOUNDS = [0.4, 1.3, 0.05];
/** Tätä suuremmat hahmot (px) piirretään suoraan poluilla; pienemmät valmiista kuvista. */
const SPRITE_MAX = 18;
/** Atlassivuja enintään (2048² ≈ 16 Mt kukin); tavallisesti riittää yksi. */
const ATLAS_PAGES = 3;
/** Montako uutta valmista kuvaa enintään piirretään yhden ruudunpäivityksen aikana. */
const SPRITE_BUDGET = 48;

// Kaatuneiden pölypilvet: rengaspuskuri.
const PUFFS = 256;
const PWX = new Float32Array(PUFFS), PWY = new Float32Array(PUFFS), POX = new Float32Array(PUFFS), POY = new Float32Array(PUFFS),
  PT = new Float64Array(PUFFS), PS = new Float32Array(PUFFS);
let puffHead = 0;
const PUFF_MS = 550;

// ---------------------------------------------------------------------------------------------
// Kerros
// ---------------------------------------------------------------------------------------------

/** Yhden joukon piirtotila. */
interface SquadState extends Motion {
  id: number; k: number; kind: FigureKind; n: number; max: number; color: string; c: number; icon: string;
  form: number; formPrev: number; formT0: number;
  fighting: boolean; fly: boolean; selected: boolean;
  face: number; moving: boolean; w0: number; wseg: number; alpha: number;
  born: number; dead: number; gen: number; scrY: number;
  /** Pomon kunto 0–1, tai −1. */
  boss: number;
}

/** Jaettu palettiindeksi: sama väri saa saman numeron. */
interface Paint { base: string; dark: string; light: string }
function shade(hex: string, k: number, toward: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const v = m ? parseInt(m[1], 16) : 0x888888;
  const ch = (s: number) => Math.round(((v >> s) & 255) * (1 - k) + toward * k);
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}

/**
 * Joukkojen piirtokerros omalla canvasillaan (overlayPanen yläpuolella, merkkien alapuolella).
 * setSquads() jokaisen simulaatioaskeleen jälkeen; kerros liu'uttaa joukot edellisestä paikasta uuteen.
 */
export class SquadLayer extends L.Layer {
  private m: L.Map | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private readonly byId = new Map<number, SquadState>();
  private all: SquadState[] = [];
  /** Samat joukot ruudun pystysuunnassa järjestettynä (kaukaa lähelle); pidetään lähes järjestyksessä. */
  private readonly order: SquadState[] = [];
  private orderDirty = true;
  private gen = 0;
  private lastSet = 0;
  private iv = 250;
  private raf = 0;
  private animating = false;
  private movePending = false;
  private idleOnly = false;
  private lastDraw = 0;
  // Paikallisista metreistä layer-pikseleihin: x' = x0 + ax·x + bx·y, y' = y0 + ay·x + by·y.
  private x0 = 0; private y0 = 0; private ax = 1; private ay = 0; private bx = 0; private by = -1;
  private ppm = 1;
  private ox = 0; private oy = 0;
  private w = 0; private h = 0; private dpr = 1;
  private vCenter: L.LatLng | null = null;
  private vZoom = 0;
  private readonly paints: Paint[] = [];
  private readonly paintIdx = new Map<string, number>();
  private readonly sprites = new Map<string, HTMLCanvasElement>();
  private kindMask = 0;
  private palMask = 0;
  private readonly rings = new Float32Array(3 * 128);
  private nRings = 0;
  private readonly fights = new Float32Array(2 * 512);
  private nFights = 0;
  /** Viimeksi piirrettyjen hahmojen määrä (mittausta varten). */
  figures = 0;

  /** Onko paikallinen piste (m) maajoukoille kulkematon (talo, vesi)? Hahmot eivät piirry sellaisen päälle. */
  blocked: ((x: number, y: number) => boolean) | null = null;

  constructor(private readonly toLatLng: (p: Vec2) => L.LatLng) {
    super();
  }

  onAdd(map: L.Map): this {
    this.m = map;
    const pane = map.getPane('squadPane') ?? map.createPane('squadPane');
    pane.style.zIndex = '450';
    pane.style.pointerEvents = 'none';
    const c = (this.canvas = L.DomUtil.create('canvas', 'squad-layer', pane));
    c.style.position = 'absolute';
    c.style.pointerEvents = 'none';
    if ((map as unknown as { _zoomAnimated?: boolean })._zoomAnimated) c.classList.add('leaflet-zoom-animated');
    // jsdomissa ei ole canvasia: kerros pitää silti kirjaa joukoista (hitTest toimii).
    const fake = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
    this.ctx = fake ? null : c.getContext('2d');
    map.on('move', this.onMove, this);
    map.on('zoom', this.onZoom, this);
    map.on('viewreset', this.onReset, this);
    map.on('moveend', this.onMoveEnd, this);
    map.on('resize', this.onResize, this);
    map.on('zoomanim', this.onZoomAnim, this);
    map.on('zoomend', this.onZoomEnd, this);
    document.addEventListener('visibilitychange', this.onVisibility);
    map.whenReady(() => { this.resize(); this.reset(); });
    return this;
  }

  onRemove(map: L.Map): this {
    map.off('move', this.onMove, this);
    map.off('zoom', this.onZoom, this);
    map.off('viewreset', this.onReset, this);
    map.off('moveend', this.onMoveEnd, this);
    map.off('resize', this.onResize, this);
    map.off('zoomanim', this.onZoomAnim, this);
    map.off('zoomend', this.onZoomEnd, this);
    document.removeEventListener('visibilitychange', this.onVisibility);
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.canvas?.remove();
    this.canvas = null;
    this.ctx = null;
    this.m = null;
    return this;
  }

  /** Uudet joukot simulaatioaskeleen jälkeen. stepSeconds = askeleen peliaika (kävelyn tahti). */
  setSquads(list: SquadSprite[], stepSeconds: number): void {
    const now = performance.now();
    if (this.lastSet > 0) {
      const dt = now - this.lastSet;
      if (dt < 1500) this.iv = this.iv * 0.7 + dt * 0.3;
    }
    this.lastSet = now;
    const dur = Math.min(800, Math.max(16, this.iv)), gen = ++this.gen, step = Math.max(0.01, stepSeconds);
    for (const sp of list) {
      let s = this.byId.get(sp.id);
      if (!s) {
        s = this.create(sp, now);
        this.byId.set(sp.id, s);
        this.all.push(s);
        this.orderDirty = true;
      } else this.update(s, sp, now, dur, step);
      s.gen = gen;
    }
    for (const s of this.all) if (s.gen !== gen && !s.dead) {
      s.dead = now;
      sampleMotion(s, now);
      s.px = s.cx = s.ix; s.py = s.cy = s.iy; s.ph = s.ch = s.ih;
      s.moving = false;
      this.casualties(s, drawnCount(s.kind, s.n, s.max), 0, now);
    }
    this.compact(now);
    this.request();
  }

  /** Joukon tunnus napautuskohdassa, tai null. */
  hitTest(latlng: L.LatLng): number | null {
    const map = this.m;
    if (!map || !this.vCenter) return null;
    const p = map.latLngToLayerPoint(latlng), now = performance.now(), lod = this.ppm < LOD_PPM, base = figureHeightPx(this.ppm);
    let best: number | null = null, bestD = Infinity;
    for (const s of this.all) {
      if (s.dead || s.n <= 0) continue;
      sampleMotion(s, now);
      const look = LOOK_BY_CODE[s.k];
      const lx = this.x0 + this.ax * s.ix + this.bx * s.iy, ly = this.y0 + this.ay * s.ix + this.by * s.iy;
      let cx = lx, cy = ly, r: number;
      if (lod) { cy -= 22; r = 22; }
      else {
        const maxD = drawnMax(s.kind, Math.max(s.max, s.n));
        r = RADIUS[s.fly ? 0 : s.form][maxD] * base * 1.3 * look.spacing + base * look.size * 0.8;
        cy -= base * look.size * (0.5 + look.lift);
      }
      const d = Math.hypot(p.x - cx, p.y - cy) / (r + 10);
      if (d < 1 && d < bestD) { bestD = d; best = s.id; }
    }
    return best;
  }

  // -------------------------------------------------------------------------------------------

  private create(sp: SquadSprite, now: number): SquadState {
    const m = newMotion(sp.x, sp.y, sp.hd, now), form = FORM_CODE[sp.formation] ?? 0;
    return Object.assign(m, {
      id: sp.id, k: KIND_CODE[figure(sp)] ?? 0, kind: figure(sp), n: sp.n, max: sp.max, color: sp.color, c: this.paint(sp.color), icon: sp.icon,
      form, formPrev: form, formT0: 0, fighting: sp.fighting, fly: sp.fly, selected: !!sp.selected,
      face: Math.cos(sp.hd) < 0 ? -1 : 1, moving: false, w0: hash(sp.id) * 4, wseg: 0, alpha: 1, born: now, dead: 0, gen: 0, scrY: 0, boss: sp.boss ?? -1,
    });
  }

  private update(s: SquadState, sp: SquadSprite, now: number, dur: number, step: number) {
    if (s.dead) { s.dead = 0; s.born = now - FADE_IN / 2; }
    const before = drawnCount(s.kind, s.n, s.max);
    const kind = figure(sp);
    if (kind !== s.kind) { s.kind = kind; s.k = KIND_CODE[kind] ?? 0; }
    const a = sampleMotion(s, now), walk = s.w0 + s.wseg * a;
    const form = FORM_CODE[sp.formation] ?? 0;
    if (form !== s.form) { s.formPrev = s.form; s.form = form; s.formT0 = now; }
    const dist = retargetMotion(s, sp.x, sp.y, sp.hd, now, dur);
    s.moving = dist < SNAP && dist / step > 0.15;
    s.w0 = walk % 1000;
    s.wseg = s.moving ? Math.min(dist / LOOKS[s.kind].stride, (dur / 1000) * 4) : 0;
    const c = Math.cos(sp.hd);
    if (c > 0.2) s.face = 1; else if (c < -0.2) s.face = -1;
    s.n = sp.n; s.max = sp.max; s.icon = sp.icon; s.fighting = sp.fighting; s.fly = sp.fly; s.selected = !!sp.selected; s.boss = sp.boss ?? -1;
    if (sp.color !== s.color) { s.color = sp.color; s.c = this.paint(sp.color); }
    const after = drawnCount(s.kind, s.n, s.max);
    if (after < before) this.casualties(s, before, after, now);
  }

  /** Pölypilvet kaatuneiden hahmojen kohdalle (takaa alkaen). */
  private casualties(s: SquadState, from: number, to: number, now: number) {
    const look = LOOK_BY_CODE[s.k], maxD = drawnMax(s.kind, Math.max(s.max, s.n, from)), tab = TABLES[s.fly ? 0 : s.form][maxD];
    const c = Math.cos(s.ih), sn = Math.sin(s.ih), u = 1.3 * look.spacing;
    for (let i = to; i < from && i < maxD; i++) {
      const f = tab[i * 3], r = tab[i * 3 + 1], j = puffHead++ % PUFFS;
      PWX[j] = s.ix; PWY[j] = s.iy;
      POX[j] = (f * c + r * sn) * u;
      POY[j] = (-f * sn * TILT + r * c * TILT) * u - look.lift * look.size;
      PT[j] = now; PS[j] = look.size;
    }
  }

  private compact(now: number) {
    let j = 0;
    for (let i = 0; i < this.all.length; i++) {
      const s = this.all[i];
      if (s.dead && now - s.dead > FADE_OUT) { this.byId.delete(s.id); this.orderDirty = true; continue; }
      this.all[j++] = s;
    }
    this.all.length = j;
  }

  private paint(color: string): number {
    let i = this.paintIdx.get(color);
    if (i === undefined) {
      i = this.paints.length;
      if (i >= 255) return 0;
      this.paints.push({ base: shade(color, 0, 0), dark: shade(color, 0.38, 0), light: shade(color, 0.42, 255) });
      this.paintIdx.set(color, i);
    }
    return i;
  }

  // --- Leafletin tapahtumat -------------------------------------------------------------------

  // Siirto tehdään vasta piirrettäessä, jotta canvasin paikka ja sisältö vaihtuvat samassa kuvassa (ei nykimistä raahatessa).
  private onMove() { if (!this.animating) { this.movePending = true; this.request(); } }
  private onZoom() { this.affine(); if (!this.animating) { this.movePending = true; this.request(); } }
  private onReset() { this.reset(); }
  private onMoveEnd() { this.affine(); this.place(); this.request(); }
  private onResize() { this.resize(); this.place(); this.request(); }
  private onZoomEnd() { this.animating = false; this.reset(); }
  private onZoomAnim(e: L.ZoomAnimEvent) {
    const map = this.m, c = this.canvas;
    if (!map || !c || !this.vCenter) return;
    this.animating = true;
    const getOrigin = (map as unknown as { _getNewPixelOrigin?: (c: L.LatLng, z: number) => L.Point })._getNewPixelOrigin;
    if (!getOrigin) { c.style.visibility = 'hidden'; return; }
    // Sama temppu kuin Leafletin omissa vektorikerroksissa: skaalataan valmista kuvaa animaation ajan.
    const scale = map.getZoomScale(e.zoom, this.vZoom);
    const offset = map.getSize().multiplyBy(0.5 * -scale).add(map.project(this.vCenter, e.zoom)).subtract(getOrigin.call(map, e.center, e.zoom));
    L.DomUtil.setTransform(c, offset, scale);
  }
  private readonly onVisibility = () => {
    if (document.hidden) { if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0; }
    else this.request();
  };

  private reset() {
    if (this.canvas) this.canvas.style.visibility = '';
    this.affine();
    this.place();
    this.request();
  }

  private resize() {
    const map = this.m, c = this.canvas;
    if (!map || !c) return;
    const size = map.getSize();
    this.dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
    this.w = size.x; this.h = size.y;
    c.width = Math.max(1, Math.round(size.x * this.dpr));
    c.height = Math.max(1, Math.round(size.y * this.dpr));
    c.style.width = size.x + 'px';
    c.style.height = size.y + 'px';
    this.sprites.clear();
    this.spriteBase = 0; // valmiit kuvat piirretään uudelleen (pikselitiheys voi muuttua)
  }

  /** Canvas kattaa aina kartan näkyvän osan. */
  private place() {
    const map = this.m, c = this.canvas;
    if (!map || !c || !(map as unknown as { _loaded?: boolean })._loaded) return;
    const tl = map.containerPointToLayerPoint([0, 0]);
    L.DomUtil.setPosition(c, tl);
    this.ox = tl.x; this.oy = tl.y;
    this.vCenter = map.getCenter();
    this.vZoom = map.getZoom();
  }

  /** Paikallisten metrien muunnos layer-pikseleiksi, linearisoituna näkymän keskelle (virhe < 0.1 px). */
  private affine() {
    const map = this.m;
    if (!map || !(map as unknown as { _loaded?: boolean })._loaded) return;
    let cx = 0, cy = 0;
    for (let iter = 0; iter < 2; iter++) {
      const o = map.latLngToLayerPoint(this.toLatLng({ x: cx, y: cy }));
      const e = map.latLngToLayerPoint(this.toLatLng({ x: cx + 50, y: cy }));
      const n = map.latLngToLayerPoint(this.toLatLng({ x: cx, y: cy + 50 }));
      this.ax = (e.x - o.x) / 50; this.ay = (e.y - o.y) / 50;
      this.bx = (n.x - o.x) / 50; this.by = (n.y - o.y) / 50;
      this.x0 = o.x - this.ax * cx - this.bx * cy;
      this.y0 = o.y - this.ay * cx - this.by * cy;
      const det = this.ax * this.by - this.ay * this.bx;
      if (iter || !det) break;
      const c = map.latLngToLayerPoint(map.getCenter()), qx = c.x - this.x0, qy = c.y - this.y0;
      const mx = (this.by * qx - this.bx * qy) / det, my = (this.ax * qy - this.ay * qx) / det;
      if (Math.hypot(mx - cx, my - cy) < 150) break;
      cx = mx; cy = my;
    }
    this.ppm = Math.sqrt(Math.abs(this.ax * this.by - this.ay * this.bx));
  }

  // --- Piirtosilmukka -------------------------------------------------------------------------

  private request() {
    if (this.raf || !this.ctx || !this.m || (typeof document !== 'undefined' && document.hidden)) return;
    this.raf = requestAnimationFrame(this.tick);
  }

  private readonly tick = () => {
    this.raf = 0;
    if (!this.m || !this.ctx || this.animating) return;
    const now = performance.now();
    // Kun mikään ei liu'u (vain huojuntaa ja aseiden heiluntaa), riittää noin 30 kuvaa sekunnissa.
    if (this.idleOnly && !this.movePending && now - this.lastDraw < 30) { this.request(); return; }
    this.lastDraw = now;
    const r = this.draw(now);
    this.idleOnly = r === 2;
    if (r) this.request();
  };

  /** Piirtää yhden kuvan. Palauttaa 0 = valmis, 1 = jotain liukuu, 2 = vain joutilasta elämää. */
  private draw(now: number): number {
    const ctx = this.ctx!;
    g = ctx;
    frameNo++;
    T = now / 1000;
    if (this.movePending) { this.movePending = false; this.place(); }
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    this.compact(now);
    const interp = now - this.lastSet < Math.min(800, Math.max(16, this.iv)) + 20;
    const live = now - this.lastSet < Math.max(1500, this.iv * 4);
    let fades = false, anim = false;
    for (const s of this.all) {
      s.alpha = sampleMotion(s, now);
      s.scrY = this.sy(s);
      if (s.dead || now - s.born < FADE_IN) fades = true;
    }
    this.sortOrder();
    if (this.ppm < LOD_PPM) anim = this.drawBanners(now);
    else anim = this.drawFigures(now, figureHeightPx(this.ppm));
    this.drawBosses(now);
    const puffs = this.drawPuffs(now);
    return interp || fades || puffs ? 1 : live && anim ? 2 : 0;
  }

  /** Lisäyslajittelu: joukot liikkuvat vähän kuvien välillä, joten tämä on lähes lineaarinen. */
  private sortOrder() {
    const o = this.order;
    if (this.orderDirty) {
      o.length = 0;
      for (const s of this.all) o.push(s);
      this.orderDirty = false;
    }
    for (let i = 1; i < o.length; i++) {
      const s = o[i], y = s.scrY;
      let j = i - 1;
      while (j >= 0 && o[j].scrY > y) { o[j + 1] = o[j]; j--; }
      o[j + 1] = s;
    }
  }

  private fadeOf(s: SquadState, now: number): number {
    if (s.dead) return Math.max(0, 1 - (now - s.dead) / FADE_OUT);
    return Math.min(1, (now - s.born) / FADE_IN);
  }

  private sx(s: SquadState) { return this.x0 + this.ax * s.ix + this.bx * s.iy - this.ox; }
  private sy(s: SquadState) { return this.y0 + this.ay * s.ix + this.by * s.iy - this.oy; }

  /** Lähikuva: jokainen joukko hahmoina. Tiheässä näkymässä valmiista kuvista, lähellä suoraan poluilla. */
  private drawFigures(now: number, base: number): boolean {
    const ctx = g, sprites = base <= SPRITE_MAX;
    let nf = 0, anim = false, nr = 0;
    this.kindMask = 0; this.palMask = 0; this.nRings = 0;
    // Kuvina: maajoukot ja lentäjät etäältä lähelle järjestettynä, häivytys hahmokohtaisesti.
    // Poluilla: maajoukot, lentäjät, sitten häipyvät neljässä läpinäkyvyysluokassa (yksi polku per luokka).
    const phases = sprites ? 2 : 6, ranges = RANGES;
    for (let phase = 0; phase < phases; phase++) {
      const start = nf;
      for (const s of this.order) {
        const fade = this.fadeOf(s, now);
        if (fade <= 0) continue;
        if (phase < 2) { if ((phase === 1) !== s.fly || (!sprites && fade < 1)) continue; }
        else if (fade >= 1 || Math.min(3, Math.floor(fade * 4)) !== phase - 2) continue;
        const r = this.emitSquad(s, base, now, nf, fade);
        if (r < 0) continue;
        nf = r;
        anim = true; // näkyvät hahmot huojuvat, heiluvat ja lepattavat aina pelin käydessä
      }
      ranges[nr++] = start; ranges[nr++] = nf;
    }
    this.figures = nf;
    // Valintarenkaat hahmojen alle.
    if (this.nRings) {
      const pulse = 0.6 + 0.4 * Math.sin(T * 5);
      ctx.beginPath();
      for (let i = 0; i < this.nRings; i++) {
        const x = this.rings[i * 3], y = this.rings[i * 3 + 1], r = this.rings[i * 3 + 2];
        ctx.moveTo(x + r, y);
        ctx.ellipse(x, y, r, r * TILT * 0.75, 0, 0, TAU);
      }
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.stroke();
      ctx.lineWidth = 2; ctx.strokeStyle = `rgba(255,226,80,${pulse.toFixed(2)})`; ctx.stroke();
    }
    if (sprites) {
      this.pipeline(0, nf, SHADOW, SHADOW + 1);
      this.blitSprites(0, nf, base);
    } else for (let i = 0; i < phases; i++) {
      const a = ranges[i * 2], b = ranges[i * 2 + 1];
      if (a === b) continue;
      ctx.globalAlpha = i < 2 ? 1 : (i - 2 + 0.5) / 4;
      this.pipeline(a, b, 0, NP);
    }
    ctx.globalAlpha = 1;
    return anim;
  }

  /** Lisää joukon hahmot puskuriin. Palauttaa uuden pituuden tai -1, jos joukko ei näy. */
  private emitSquad(s: SquadState, base: number, now: number, nf: number, alpha: number): number {
    const look = LOOK_BY_CODE[s.k], cnt = drawnCount(s.kind, s.n, s.max);
    if (!cnt) return -1;
    const maxD = drawnMax(s.kind, Math.max(s.max, s.n)), form = s.fly ? 0 : s.form;
    const tab = TABLES[form][maxD], size = base * look.size * (s.boss >= 0 ? BOSS_FLAT : 1), unit = base * 1.3 * look.spacing;
    const cx = this.sx(s), cy = this.sy(s), R = RADIUS[form][maxD] * unit + size * 1.3, lift = look.lift * size;
    if (cx < -R || cx > this.w + R || cy + R < 0 || cy - R - lift - size > this.h) return -1;
    if (s.selected && this.nRings < 128) {
      const k = this.nRings++ * 3;
      this.rings[k] = cx; this.rings[k + 1] = cy; this.rings[k + 2] = R * 0.95;
    }
    const c = Math.cos(s.ih), sn = Math.sin(s.ih), fwx = c, fwy = -sn * TILT, rtx = sn, rty = c * TILT;
    // Näytön siirtymä -> paikalliset metrit (käänteinen affiininen kuvaus ilman siirtoa).
    const blocked = this.blocked, det = this.ax * this.by - this.bx * this.ay || 1;
    const iax = this.ax / det, iay = this.ay / det, ibx = this.bx / det, iby = this.by / det;
    let e = 1, prev: Float32Array | null = null;
    if (s.formPrev !== s.form && !s.fly) {
      e = Math.min(1, (now - s.formT0) / 700);
      if (e < 1) { prev = TABLES[s.formPrev][maxD]; e = e * e * (3 - 2 * e); }
    }
    const loose = (form === 0 ? 1 : 0.12) * (prev ? e : 1) + (prev && s.formPrev === 0 ? 1 - e : 0);
    const walk = s.w0 + s.wseg * s.alpha, moving = s.moving && s.alpha < 1, shieldKind = look.shield;
    const flags = (moving ? 1 : 0) | (s.fighting ? 2 : 0), anRate = AN_RATE[s.k] * (s.k === K_COMMANDER && moving ? 2.2 : 1);
    // Ruudulla alempana (lähempänä katsojaa) oleva rivi piirretään viimeisenä.
    const rev = fwy > 0;
    for (let j = 0; j < cnt; j++) {
      const i = rev ? cnt - 1 - j : j;
      if (nf >= CAP) grow();
      let f = tab[i * 3], r = tab[i * 3 + 1];
      const code = tab[i * 3 + 2];
      if (prev) { f = prev[i * 3] + (f - prev[i * 3]) * e; r = prev[i * 3 + 1] + (r - prev[i * 3 + 1]) * e; }
      const v = s.id * 977 + i * 131, hv = hash(v + 4);
      f += (hash(v) - 0.5) * 0.32 * loose;
      r += (hash(v + 1) - 0.5) * 0.32 * loose;
      let ox = (f * fwx + r * rtx) * unit, oy = (f * fwy + r * rty) * unit;
      // Talon tai veden päälle osuva hahmo vedetään joukon keskustaa kohti (talot ovat kuin kallioita).
      if (blocked && !s.fly) {
        for (let k = 0; k < 3 && blocked(s.ix + (iby * ox - ibx * oy), s.iy + (-iay * ox + iax * oy)); k++) { ox *= 0.5; oy *= 0.5; }
      }
      FX[nf] = cx + ox;
      FY[nf] = cy + oy;
      FS[nf] = size * (0.96 + hash(v + 2) * 0.08);
      FK[nf] = s.k; FC[nf] = s.c; FD[nf] = s.face; FF[nf] = flags; FIX[nf] = v & 0xffff; FAL[nf] = alpha;
      FW[nf] = moving ? walk + hash(v + 3) * 0.6 : 0;
      if (s.fighting) {
        const u = (T * 1.6 + hv) % 1;
        FA[nf] = u < 0.3 ? u / 0.3 : 1 - (u - 0.3) / 0.7;
      } else FA[nf] = 0;
      FAN[nf] = s.k === K_WASP ? ((frameNo + i) & 1) * 0.5 : s.k === K_CATAPULT && !s.fighting ? 0 : (T * anRate + hv) % 1;
      FLF[nf] = lift ? lift * (0.85 + hash(v + 5) * 0.3) + Math.sin(T * 2.2 + hv * 6) * 0.08 * size : 0;
      // Kilpi: muoto lajin ja paikan mukaan, sijainti kilven suunnan mukaan.
      let shape = 0, sx = 0, sy = 0;
      if (shieldKind) {
        const sc = prev && e < 0.5 ? prev[i * 3 + 2] : code;
        if (sc === SH_ROOF) shape = 4;
        else if (sc === SH_SIDE) { shape = shieldKind === 2 ? 2 : 1; sx = s.face * 0.17; }
        else {
          const a = s.ih + (sc === SH_LEFT ? Math.PI / 2 : sc === SH_RIGHT ? -Math.PI / 2 : sc === SH_BACK ? Math.PI : 0);
          shape = sc === SH_FRONT ? (shieldKind === 2 ? 3 : 5) : shieldKind === 2 ? 2 : 1;
          sx = Math.cos(a) * (sc === SH_FRONT ? 0.1 : 0.19);
          sy = -Math.sin(a) * 0.08;
        }
      }
      FSH[nf] = shape; FSX[nf] = sx; FSY[nf] = sy;
      nf++;
    }
    this.kindMask |= 1 << s.k;
    this.palMask |= s.c < 31 ? 1 << s.c : 0x80000000;
    return nf;
  }

  /** Kerrokset [p0, p1) hahmoille [a, b): yksi polku ja yksi fill per väri. */
  private pipeline(a: number, b: number, p0: number, p1: number) {
    const ctx = g;
    for (let p = p0; p < p1; p++) {
      if (!(PASS_KINDS[p] & this.kindMask)) continue;
      const team = TEAM_PASS[p];
      const colors = team ? this.paints.length : 1;
      for (let c = 0; c < colors; c++) {
        if (team && !(c < 31 ? this.palMask & (1 << c) : this.palMask & 0x80000000)) continue;
        let any = false;
        for (let f = a; f < b; f++) {
          const k = FK[f];
          if (!USES[k * NP + p] || (team && FC[f] !== c)) continue;
          if (!any) { ctx.beginPath(); any = true; }
          load(f);
          emit(k, p);
        }
        if (!any) continue;
        const paint = this.paints[c];
        ctx.fillStyle = team === 1 ? paint.dark : team === 2 ? paint.base : team === 3 ? paint.light : STYLE[p];
        ctx.fill();
      }
    }
  }

  // --- Valmiit kuvat ----------------------------------------------------------------------------
  // Jokainen asento (laji, väri, suunta, askel- tai iskuvaihe, siiven asento) piirretään kerran samoilla
  // polkufunktioilla atlakseen ja sen jälkeen vain kopioidaan. Tuhannet drawImaget ovat GPU:lle halpoja,
  // kun taas koko ruudun kokoiset monimutkaiset polut maksavat rasteroinnissa joka kuvalla.

  private readonly atlas: HTMLCanvasElement[] = [];
  private readonly atlasCtx: CanvasRenderingContext2D[] = [];
  private readonly spriteIdx = new Map<number, number>();
  /** Per kuva: sivu, x, y, leveys, korkeus, ankkuri x, ankkuri y (laitepikseleinä). */
  private spr = new Float32Array(7 * 1024);
  private nSpr = 0;
  private spriteBase = 0;
  private budget = 0;
  private clears = 0;
  private shelfX = 0; private shelfY = 0; private shelfH = 0; private page = -1;

  private clearAtlas() {
    this.clears++;
    this.spriteIdx.clear();
    this.nSpr = 0; this.page = -1;
  }

  /** Hakee tai piirtää kuvan; palauttaa indeksin spr-taulukkoon tai -1. */
  private sprite(key: number, k: number, c: number, face: number, pose: number, an: number, shield: number): number {
    const hit = this.spriteIdx.get(key);
    if (hit !== undefined) return hit;
    const dpr = this.dpr, base = this.spriteBase, look = LOOK_BY_CODE[k], s = shield ? base : base * look.size;
    const bd = shield ? SHIELD_BOUNDS : BOUNDS[k];
    const sw = Math.ceil(2 * bd[0] * s * dpr) + 4, sh = Math.ceil((bd[1] + bd[2]) * s * dpr) + 4;
    const size = this.atlasSize();
    if (sw > size || sh > size) return -1;
    // Hyllypakkaus: rivi kerrallaan, uusi sivu kun edellinen täyttyy, ja kaikki alusta kun sivut loppuvat.
    if (this.page < 0 || this.shelfX + sw > size) { this.shelfX = 0; this.shelfY += this.shelfH; this.shelfH = 0; }
    if (this.page < 0 || this.shelfY + sh > size) {
      if (this.page + 1 >= ATLAS_PAGES) { this.clearAtlas(); return -2; }
      this.page++;
      this.shelfX = 0; this.shelfY = 0; this.shelfH = 0;
      if (!this.atlas[this.page] || this.atlas[this.page].width !== size) {
        const cv = document.createElement('canvas');
        cv.width = cv.height = size;
        const cx = cv.getContext('2d');
        if (!cx) return -1;
        this.atlas[this.page] = cv; this.atlasCtx[this.page] = cx;
      }
      this.atlasCtx[this.page].clearRect(0, 0, size, size);
    }
    const a = this.atlasCtx[this.page], px = this.shelfX, py = this.shelfY, ax = sw / 2, ay = 2 + bd[1] * s * dpr;
    this.shelfX += sw; this.shelfH = Math.max(this.shelfH, sh);
    if (this.nSpr * 7 + 7 > this.spr.length) { const n = new Float32Array(this.spr.length * 2); n.set(this.spr); this.spr = n; }
    const idx = this.nSpr++, o = idx * 7;
    this.spr[o] = this.page; this.spr[o + 1] = px; this.spr[o + 2] = py; this.spr[o + 3] = sw; this.spr[o + 4] = sh;
    this.spr[o + 5] = ax; this.spr[o + 6] = ay;
    this.spriteIdx.set(key, idx);
    // Piirretään asento samoilla funktioilla, origona jalat (lentäjillä runko).
    const main = g;
    g = a;
    a.save();
    a.beginPath(); a.rect(px, py, sw, sh); a.clip();
    a.setTransform(dpr, 0, 0, dpr, px + ax, py + ay);
    X = 0; Y = 0; GY = 0; LIFT = 0; S = s; D = face; FI = 0; SHX = 0; SHY = 0; SHS = 0;
    MOV = pose >= 1 && pose <= 5 ? 1 : 0; FIGHT = pose >= 6 ? 1 : 0;
    SW = MOV ? (pose - 3) / 2 : 0;
    ATK = FIGHT ? (pose - 6) / 5 : 0;
    AN = an / AN_STEPS[k];
    const paint = this.paints[c] ?? this.paints[0];
    for (let p = SHADOW + 1; p < NP; p++) {
      if (shield) { if (p !== STEEL && p !== TEAM2 && p !== GOLD) continue; }
      else if (!USES[k * NP + p]) continue;
      const team = TEAM_PASS[p];
      a.beginPath();
      if (shield) { SHS = shield; shieldOnly(p, s); } else emit(k, p);
      a.fillStyle = team === 1 ? paint.dark : team === 2 ? paint.base : team === 3 ? paint.light : STYLE[p];
      a.fill();
    }
    a.restore();
    g = main;
    return idx;
  }

  private atlasSize() { return this.dpr > 1.5 ? 2048 : 1024; }

  /** Hakee hahmon kuvan, tai piirtää sen, jos budjettia on jäljellä (muuten seisova asento). */
  private resolve(key: number, k: number, c: number, d: number, pose: number, an: number): number {
    let idx = this.spriteIdx.get(key);
    if (idx !== undefined) return idx;
    const idle = k | (c << 5) | ((d > 0 ? 1 : 0) << 13);
    if (this.budget <= 0 && key !== idle) {
      idx = this.spriteIdx.get(idle);
      if (idx !== undefined) return idx;
      key = idle; pose = 0; an = 0;
    }
    this.budget--;
    let r = this.sprite(key, k, c, d, pose, an, 0);
    if (r === -2) r = this.sprite(key, k, c, d, pose, an, 0);
    return r;
  }

  /**
   * Kopioi hahmot [a, b) valmiista kuvista järjestyksessä (kaukaa lähelle).
   * Ensin haetaan ja tarvittaessa piirretään kaikki kuvat, vasta sitten kopioidaan: atlakseen piirtäminen
   * kopioinnin välissä pakottaisi selaimen ottamaan atlaksesta kopion joka kerta.
   */
  private blitSprites(a: number, b: number, base: number) {
    const ctx = g, q = Math.pow(2, Math.round(Math.log2(base) * 6) / 6);
    if (q !== this.spriteBase) { this.spriteBase = q; this.clearAtlas(); }
    this.budget = SPRITE_BUDGET;
    if (FSP.length < CAP) { FSP = new Int32Array(CAP); FSS = new Int32Array(CAP); }
    const clears = this.clears;
    for (let f = a; f < b; f++) {
      load(f);
      const k = FK[f], c = FC[f], face = D > 0 ? 1 : 0;
      // Asento: 0 = seisoo, 1–5 = askeleen vaihe (jalkojen heilahdus), 6–11 = iskun vaihe.
      const pose = FIGHT ? 6 + Math.round(ATK * 5) : MOV ? 3 + Math.round(SW * 2) : 0;
      const steps = AN_STEPS[k], an = steps > 1 ? Math.floor(AN * steps) % steps : 0;
      FSP[f] = this.resolve(k | (c << 5) | (face << 13) | (pose << 14) | (an << 18), k, c, D, pose, an);
      if (SHS) {
        const skey = 31 | (c << 5) | (SHS << 14);
        let si = this.spriteIdx.get(skey);
        if (si === undefined) { si = this.sprite(skey, k, c, 1, 0, 0, SHS); if (si === -2) si = this.sprite(skey, k, c, 1, 0, 0, SHS); }
        FSS[f] = si;
      } else FSS[f] = -1;
    }
    // Atlas tyhjeni kesken (sivut loppuivat): aiemmin haetut indeksit eivät enää päde, piirretään ensi kuvalla.
    if (this.clears !== clears) { this.request(); return; }
    const scale = base / q / this.dpr, sp = this.spr;
    let alpha = 1;
    for (let f = a; f < b; f++) {
      const idx = FSP[f];
      if (idx < 0) continue;
      load(f);
      if (FAL[f] !== alpha) { alpha = FAL[f]; ctx.globalAlpha = alpha; }
      const sz = (FS[f] / (base * LOOK_BY_CODE[FK[f]].size)) * scale, o = idx * 7, bx = X, by = Y - LIFT;
      ctx.drawImage(this.atlas[sp[o]], sp[o + 1], sp[o + 2], sp[o + 3], sp[o + 4], bx - sp[o + 5] * sz, by - sp[o + 6] * sz, sp[o + 3] * sz, sp[o + 4] * sz);
      const si = FSS[f];
      if (si >= 0) {
        const so = si * 7, ss = (FS[f] / base) * scale;
        ctx.drawImage(this.atlas[sp[so]], sp[so + 1], sp[so + 2], sp[so + 3], sp[so + 4],
          bx + SHX * FS[f] - sp[so + 5] * ss, by + SHY * FS[f] - sp[so + 6] * ss, sp[so + 3] * ss, sp[so + 4] * ss);
      }
    }
    ctx.globalAlpha = 1;
  }

  /** Kaukokuva: yksi lippu per joukko (kuvake ja hahmomäärä), valmiiksi piirretyistä kuvista. */
  private drawBanners(now: number): boolean {
    const ctx = g;
    // Hyvin kaukaa liput pienenevät, jotta tiheä rintama ei peity yhdeksi läiskäksi.
    const k = 0.7 + 0.3 * Math.min(1, Math.max(0, (this.ppm - 0.3) / (LOD_PPM - 0.3)));
    const bw = BANNER_W * k, bh = BANNER_H * k, fx = BANNER_FOOT_X * k;
    let anim = false;
    this.nRings = 0; this.nFights = 0;
    ctx.beginPath();
    for (const s of this.order) {
      if (s.n <= 0 && !s.dead) continue;
      const x = this.sx(s), y = s.scrY;
      if (x < -40 || x > this.w + 40 || y < -10 || y > this.h + 60) continue;
      ctx.moveTo(x + 7 * k, y);
      ctx.ellipse(x, y, 7 * k, 2.6 * k, 0, 0, TAU);
    }
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.fill();
    for (const s of this.order) {
      if (s.n <= 0 && !s.dead) continue;
      const x = this.sx(s), y = s.scrY;
      if (x < -40 || x > this.w + 40 || y < -10 || y > this.h + 60) continue;
      const fade = this.fadeOf(s, now);
      if (fade <= 0) continue;
      const img = this.banner(s), lift = s.fly ? (8 + Math.sin(T * 2 + s.id) * 1.5) * k : 0;
      if (s.fly) anim = true;
      ctx.globalAlpha = fade;
      const top = y - bh - lift;
      ctx.drawImage(img, x - fx, top, bw, bh);
      // Lipun keskipiste korostuksia varten.
      if (s.selected && this.nRings < 128) { const j = this.nRings++ * 3; this.rings[j] = x - fx + bw * 0.55; this.rings[j + 1] = top + bh * 0.33; this.rings[j + 2] = bw * 0.62; }
      if (s.fighting && !s.dead && this.nFights < 512) { const j = this.nFights++ * 2; this.fights[j] = x - fx + bw * 0.55; this.fights[j + 1] = top + bh * 0.33; anim = true; }
    }
    ctx.globalAlpha = 1;
    if (this.nFights) {
      // Taisteleva joukko: punainen aalto lähtee lipusta.
      const u = (T * 1.5) % 1, r = bw * (0.5 + 0.35 * u);
      ctx.beginPath();
      for (let i = 0; i < this.nFights; i++) {
        const x = this.fights[i * 2], y = this.fights[i * 2 + 1];
        ctx.moveTo(x + r, y); ctx.ellipse(x, y, r, r * 0.75, 0, 0, TAU);
      }
      ctx.lineWidth = 2.5; ctx.strokeStyle = `rgba(255,60,30,${(0.9 * (1 - u)).toFixed(2)})`; ctx.stroke();
    }
    if (this.nRings) {
      ctx.beginPath();
      for (let i = 0; i < this.nRings; i++) {
        const x = this.rings[i * 3], y = this.rings[i * 3 + 1], r = this.rings[i * 3 + 2];
        ctx.moveTo(x + r, y); ctx.ellipse(x, y, r, r * 0.8, 0, 0, TAU);
      }
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.stroke();
      ctx.lineWidth = 2.5; ctx.strokeStyle = `rgba(255,226,80,${(0.65 + 0.35 * Math.sin(T * 5)).toFixed(2)})`; ctx.stroke();
      anim = true;
    }
    return anim;
  }

  /** Pomon kuntopalkki ja sykkivä rengas. Näkymän ulkopuolella olevasta kertoo yläreunan rivi. */
  private drawBosses(now: number): void {
    const ctx = g, lod = this.ppm < LOD_PPM;
    for (const s of this.order) {
      if (s.boss < 0 || s.dead) continue;
      const x = this.sx(s), y = s.scrY;
      if (x < -80 || x > this.w + 80 || y < -80 || y > this.h + 120) continue;
      const look = LOOK_BY_CODE[s.k], size = figureHeightPx(this.ppm) * look.size * BOSS_FLAT, r = lod ? 16 : size * 0.85, u = (now / 1100) % 1;
      ctx.beginPath();
      ctx.ellipse(x, y, r * (0.8 + u * 0.7), r * (0.8 + u * 0.7) * TILT * 0.6, 0, 0, TAU);
      ctx.lineWidth = 3; ctx.strokeStyle = `rgba(217,70,239,${(0.9 * (1 - u)).toFixed(2)})`; ctx.stroke();
      const w = lod ? 40 : Math.max(46, size * 1.4), top = y - (lod ? BANNER_H + 14 : size * (look.lift + 1.25) + 12);
      ctx.fillStyle = '#2e1c12'; ctx.fillRect(x - w / 2 - 2, top - 2, w + 4, 9);
      ctx.fillStyle = '#5b2a2a'; ctx.fillRect(x - w / 2, top, w, 5);
      ctx.fillStyle = '#e63bd0'; ctx.fillRect(x - w / 2, top, w * s.boss, 5);
    }
  }

  private banner(s: SquadState): HTMLCanvasElement {
    const key = `${s.color}|${s.icon}|${Math.max(0, Math.ceil(s.n))}|${s.max > 1 ? 1 : 0}|${iconsReady() ? 1 : 0}`;
    let c = this.sprites.get(key);
    if (c) return c;
    if (this.sprites.size > 400) this.sprites.clear();
    const r = this.dpr;
    c = document.createElement('canvas');
    c.width = Math.ceil(BANNER_W * r); c.height = Math.ceil(BANNER_H * r);
    const x = c.getContext('2d');
    if (x) {
      x.scale(r, r);
      const paint = this.paints[s.c] ?? this.paints[0];
      // Tanko ja nuppi.
      x.fillStyle = '#4e3520';
      x.fillRect(BANNER_FOOT_X - 1.2, 3, 2.4, BANNER_H - 3);
      x.fillStyle = '#f2c443';
      x.beginPath(); x.arc(BANNER_FOOT_X, 3, 2.2, 0, TAU); x.fill();
      // Lippu pääskynpyrstöllä.
      x.beginPath();
      x.moveTo(BANNER_FOOT_X + 1, 4); x.lineTo(BANNER_W - 1, 4); x.lineTo(BANNER_W - 6, 13.5); x.lineTo(BANNER_W - 1, 23); x.lineTo(BANNER_FOOT_X + 1, 23);
      x.closePath();
      x.fillStyle = paint?.base ?? s.color; x.fill();
      x.lineWidth = 1.2; x.strokeStyle = 'rgba(0,0,0,0.55)'; x.stroke();
      x.font = '12px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",system-ui,sans-serif';
      x.textAlign = 'center'; x.textBaseline = 'middle';
      drawIcon(x, s.icon, BANNER_FOOT_X + 12, 13.5, 18);
      if (s.max > 1) {
        const t = String(Math.max(0, Math.ceil(s.n)));
        x.font = 'bold 9px system-ui,sans-serif';
        const w = x.measureText(t).width + 6, px = BANNER_FOOT_X + 3, py = 24.5;
        x.fillStyle = 'rgba(20,18,16,0.82)';
        x.beginPath(); x.roundRect?.(px, py, w, 11, 4); if (!x.roundRect) x.rect(px, py, w, 11); x.fill();
        x.fillStyle = '#fff'; x.textAlign = 'left';
        x.fillText(t, px + 3, py + 6);
      }
    }
    this.sprites.set(key, c);
    return c;
  }

  /** Kaatuneiden pölypilvet. Palauttaa true, jos jokin pilvi on vielä käynnissä. */
  private drawPuffs(now: number): boolean {
    const ctx = g, lod = this.ppm < LOD_PPM, base = lod ? 6 : figureHeightPx(this.ppm);
    let active = false;
    ctx.fillStyle = 'rgb(214,204,184)';
    for (let j = 0; j < PUFFS; j++) {
      const age = (now - PT[j]) / PUFF_MS;
      if (!(age >= 0 && age < 1)) continue;
      active = true;
      const x = this.x0 + this.ax * PWX[j] + this.bx * PWY[j] - this.ox + (lod ? 0 : POX[j] * base);
      const y = this.y0 + this.ay * PWX[j] + this.by * PWY[j] - this.oy + (lod ? 0 : POY[j] * base) - base * PS[j] * 0.4;
      if (x < -30 || x > this.w + 30 || y < -30 || y > this.h + 30) continue;
      const r = base * PS[j] * (0.22 + 0.45 * age);
      ctx.globalAlpha = 0.55 * (1 - age);
      ctx.beginPath();
      ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, TAU);
      ctx.moveTo(x - r * 0.6 + r * 0.7, y - r * 0.5); ctx.arc(x - r * 0.6, y - r * 0.5, r * 0.7, 0, TAU);
      ctx.moveTo(x + r * 0.7 + r * 0.6, y - r * 0.3); ctx.arc(x + r * 0.7, y - r * 0.3, r * 0.6, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    return active;
  }
}

const RANGES = new Int32Array(12);
const BANNER_W = 36, BANNER_H = 42, BANNER_FOOT_X = 6;
