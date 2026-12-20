// Taistelu Kingdoms of Magicin säännöillä (combat.js), reaaliaikaiseksi muutettuna.
//
// Kingdoms of Magicissa:
//   Lähitaistelu: d8, osuu 5+ − (hyökkäys − puolustus). Heitto 1 epäonnistuu aina, 8 onnistuu aina.
//   Kaukohyökkäys: 6+ puolustuksesta riippumatta (− kaukohyökkäysarvo yli 1).
//   Panssari: jokaisesta osumasta kohde heittää d8, tulos ≤ panssari torjuu. Hyökkääjän positiivinen erotus vähentää panssaria.
//   Iskut (hits) = noppien määrä, vahinko (dmg) = osumapisteitä per osuma, hp = osumapisteet per hahmo.
//   Taika osuu 9 − 2·(3 + spell power)/3 + taikasuoja, elementaalinen vahinko ohittaa panssarin.
//
// Reaaliajassa jokainen yksikkö hyökkää kierroksen välein (ROUND sekuntia) kantamansa sisällä olevaan viholliseen.
// Kartalla yksi nappula on pieni ryhmä hahmoja (figures), joten sen kestävyys on hp × figures.

export interface Stats {
  atk: number; def: number; armor?: number; hits?: number; hp?: number; dmg?: number;
  /** Kaukohyökkäys (Kingdomsin ranged-arvo). 0 = lähitaistelija. */
  ranged?: number;
  /** Taikoja heittävä velho: spell power. */
  sp?: number;
  resist?: number;
  /** Stack bonus: täyttä per hahmon ryhmää kohden +atk/+def/+armor. */
  sb?: { per: number; atk?: number; def?: number; armor?: number };
  /** Keihäsmiehen tapaan bonus ratsuväkeä vastaan. */
  vsHorse?: number;
  horse?: boolean;
}

export const DIE = 8;
export const HIT_ON = 5;
export const RANGED_HIT_ON = 6;
/** Sekuntia hyökkäysten välillä. */
export const ROUND = 2.5;

/** Montako tarvitaan d8:lla (2–8). */
export const need = (diff: number, base = HIT_ON) => Math.min(DIE, Math.max(2, base - diff));
/** Taian osumaraja Kingdoms of Magicista. */
export const magicNeed = (sp: number, resist = 0) => Math.min(DIE, Math.max(2, Math.round(9 - (2 * (3 + sp)) / 3) + resist));

const d8 = (rand: () => number) => 1 + Math.floor(rand() * DIE);

/** Tilanne, jossa hyökkäys tehdään: maaston ja korkeuden vaikutus. */
export interface Situation {
  /** Puolustajan lisäpuolustus maastosta (metsä, kukkula, vuori). */
  defBonus?: number;
  /** Lisäys kaukohyökkäyksen osumarajaan (metsä suojaa = +1, ylhäältä ampuminen = −1). */
  rangedNeed?: number;
  /** Hyökkääjän swarm-bonus valmiiksi laskettuna. */
  atkBonus?: number;
  /** Puolustajan swarm-bonus valmiiksi laskettuna. */
  defenderBonus?: { def?: number; armor?: number };
}

export interface Strike { rolls: number; hits: number; saved: number; damage: number }

/** Yksi hyökkäys: montako osumapistettä kohde menettää. */
export function strike(a: Stats, t: Stats, rand: () => number, s: Situation = {}): Strike {
  const out: Strike = { rolls: 0, hits: 0, saved: 0, damage: 0 };
  const dice = a.hits ?? 1;
  const tDef = t.def + (s.defBonus ?? 0) + (s.defenderBonus?.def ?? 0);
  const tArmor = (t.armor ?? 0) + (s.defenderBonus?.armor ?? 0);
  let goal: number, pierce = 0, elemental = false;
  if (a.sp) {
    goal = magicNeed(a.sp, t.resist ?? 0);
    elemental = true;
  } else if (a.ranged) {
    goal = Math.min(DIE, Math.max(2, RANGED_HIT_ON - (a.ranged - 1) + (s.rangedNeed ?? 0)));
  } else {
    const diff = a.atk + (s.atkBonus ?? 0) + (a.vsHorse && t.horse ? a.vsHorse : 0) - tDef;
    goal = need(diff);
    pierce = Math.max(0, diff);
  }
  for (let i = 0; i < dice; i++) {
    out.rolls++;
    const r = d8(rand);
    if (r === 1 || (r < goal && r !== DIE)) continue;
    out.hits++;
    const armor = elemental ? 0 : Math.max(0, tArmor - pierce);
    if (armor > 0 && d8(rand) <= armor) { out.saved++; continue; }
    out.damage += a.dmg ?? 1;
  }
  return out;
}

/** Swarm-bonus: täysien ryhmien määrä elossa olevista hahmoista. */
export function swarmBonus(s: Stats, figuresAlive: number): { atk: number; def: number; armor: number } {
  if (!s.sb) return { atk: 0, def: 0, armor: 0 };
  const g = Math.floor(figuresAlive / s.sb.per);
  return { atk: (s.sb.atk ?? 0) * g, def: (s.sb.def ?? 0) * g, armor: (s.sb.armor ?? 0) * g };
}

/** Odotettu vahinko yhdestä hyökkäyksestä (tasapainon tarkistusta ja botin päätöksiä varten). */
export function expectedDamage(a: Stats, t: Stats, s: Situation = {}, samples = 4000): number {
  let seed = 12345, sum = 0;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < samples; i++) sum += strike(a, t, rand, s).damage;
  return sum / samples;
}
