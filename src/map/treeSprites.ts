/** Pergamenttikartan puut valmiina kuvina: jokainen puu piirretään kerran ja leimataan kartalle. */
const INK = '#33241a';

export interface TreeSprite { img: HTMLCanvasElement; w: number; h: number }
/** Kuvan mitat puun korkeuden kerrannaisina: leveys, korkeus ja juuren paikka ylhäältä. */
const W = 1.3, H = 1.3, FOOT = 1.18;

const FIRS = [['#2f5a3c', '#4f8450', '#1f4030'], ['#3a6640', '#629656', '#264a32'], ['#28524a', '#467c68', '#1a3a36']];
const LEAVES = [['#6f8f3c', '#a3bb58', '#4c6a2c'], ['#8a9a3a', '#c2c65e', '#5f6f28'], ['#55803f', '#86ab58', '#38592c']];

function fir(c: CanvasRenderingContext2D, colors: string[], fat: number): void {
  const [base, light, dark] = colors;
  c.fillStyle = '#5b3d25';
  c.fillRect(-0.045, -0.16, 0.09, 0.18);
  // Kolme oksakerrosta alhaalta ylös, vasen puoli valossa
  for (const [y, h, w] of [[-0.12, 0.42, 0.36], [-0.36, 0.38, 0.28], [-0.6, 0.42, 0.2]]) {
    const r = w * fat, top = y - h;
    const shape = () => {
      c.beginPath();
      c.moveTo(0, top);
      c.quadraticCurveTo(r * 0.45, y - h * 0.35, r, y);
      c.quadraticCurveTo(r * 0.5, y + 0.05, 0, y + 0.035);
      c.quadraticCurveTo(-r * 0.5, y + 0.05, -r, y);
      c.quadraticCurveTo(-r * 0.45, y - h * 0.35, 0, top);
    };
    shape();
    c.fillStyle = base;
    c.fill();
    c.save();
    c.clip();
    c.fillStyle = light;
    c.beginPath();
    c.moveTo(0, top); c.lineTo(-r * 0.12, y - 0.03); c.lineTo(-r * 1.1, y + 0.06); c.lineTo(-r, top);
    c.fill();
    c.fillStyle = dark;
    c.beginPath();
    c.moveTo(r * 0.1, top); c.lineTo(r * 0.45, y + 0.06); c.lineTo(r * 1.1, y + 0.06); c.lineTo(r, top);
    c.fill();
    c.restore();
    shape();
    c.stroke();
  }
}

function leafy(c: CanvasRenderingContext2D, colors: string[], birch: boolean): void {
  const [base, light, dark] = colors;
  c.fillStyle = birch ? '#efe9da' : '#5b3d25';
  c.fillRect(-0.05, -0.4, 0.1, 0.42);
  c.strokeRect(-0.05, -0.4, 0.1, 0.42);
  const lobes = birch ? [[0, -0.86, 0.2], [-0.13, -0.62, 0.21], [0.14, -0.6, 0.21], [0, -0.45, 0.19]] : [[-0.02, -0.78, 0.26], [-0.25, -0.55, 0.23], [0.25, -0.54, 0.23], [0, -0.45, 0.24]];
  const crown = (grow: number) => { c.beginPath(); for (const [x, y, r] of lobes) { c.moveTo(x + r + grow, y); c.arc(x, y, r + grow, 0, 7); } };
  crown(0.03);
  c.fillStyle = INK;
  c.fill();
  crown(0);
  c.fillStyle = base;
  c.fill();
  c.save();
  c.clip();
  c.fillStyle = dark;
  c.beginPath(); c.ellipse(0.22, -0.32, 0.42, 0.24, -0.35, 0, 7); c.fill();
  c.fillStyle = light;
  for (const [x, y, r] of lobes) { c.beginPath(); c.arc(x - r * 0.35, y - r * 0.38, r * 0.5, 0, 7); c.fill(); }
  c.restore();
}

const cache = new Map<string, TreeSprite[]>();
/** Puut korkeudelle size (px): alkupää havupuita, loppupää lehtipuita. */
export function treeSprites(size: number, dpr: number): TreeSprite[] {
  const px = Math.max(6, Math.round(size)), key = `${px}/${dpr}`;
  let list = cache.get(key);
  if (list) return list;
  list = [];
  for (let i = 0; i < 9; i++) {
    const img = document.createElement('canvas');
    img.width = Math.ceil(px * W * dpr);
    img.height = Math.ceil(px * H * dpr);
    const c = img.getContext('2d')!;
    c.scale(px * dpr, px * dpr);
    c.translate(W / 2, FOOT);
    c.fillStyle = 'rgba(38,24,10,.3)';
    c.beginPath(); c.ellipse(0.14, 0.01, 0.4, 0.1, 0, 0, 7); c.fill();
    c.strokeStyle = INK;
    c.lineWidth = 0.045;
    c.lineJoin = 'round';
    if (i < 6) fir(c, FIRS[i % 3], i < 3 ? 1 : 0.82); else leafy(c, LEAVES[i - 6], i === 7);
    list.push({ img, w: px * W, h: px * H });
  }
  cache.set(key, list);
  if (cache.size > 16) cache.delete(cache.keys().next().value!);
  return list;
}
export const TREE_FOOT = FOOT / H;
