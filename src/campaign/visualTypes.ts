// Rajapinta pelimoottorin (rules.ts) ja piirron välillä. Moottori tuottaa nämä, piirtokerrokset vain lukevat.
// Koordinaatit ovat paikallisia metrejä alueen keskeltä: x = itä, y = pohjoinen.
import type { Vec2 } from '../core/geo';

/** Miltä joukon hahmot näyttävät. */
export type FigureKind =
  | 'spear' | 'sword' | 'legion' | 'archer' | 'rider' | 'knight' | 'mage' | 'catapult' | 'wasp'
  | 'infantry' | 'longbow' | 'paladin' | 'warcaster' | 'pyro' | 'trebuchet' | 'spirit' | 'giant' | 'drake' | 'dragonling'
  | 'elemental' | 'goblin' | 'orc' | 'wolf' | 'ogre' | 'rainbow' | 'dragon' | 'commander';

export type FormationId = 'loose' | 'shieldwall' | 'legion' | 'wedge';

/**
 * Yksi joukko kartalla. Moottori laskee joukon yhtenä kappaleena; piirto näyttää sen n hahmona.
 * hd = kulkusuunta radiaaneina (0 = itä, π/2 = pohjoinen).
 */
export interface SquadSprite {
  id: number;
  x: number; y: number; hd: number;
  kind: FigureKind;
  /** Elossa olevat hahmot ja täysi määrä. */
  n: number; max: number;
  /** Valtakunnan väri (#rrggbb). Hirviöillä harmaa. */
  color: string;
  /** Kuvake, joka näytetään kaukaa (emoji). */
  icon: string;
  formation: FormationId;
  /** Taistelee juuri nyt (hahmot heiluvat aseillaan). */
  fighting: boolean;
  /** Lentää: piirretään varjo ja korkeampana. */
  fly: boolean;
  /** Komentaja ratsailla: piirretään ratsastajana. */
  mounted?: boolean;
  /** Valittu (korostus). */
  selected?: boolean;
  /** Aallon pomo: jäljellä oleva kunto 0–1. Piirretään isompana ja kuntopalkin kanssa. */
  boss?: number;
}

/** Laukauksen tai iskun ase, efektiä ja ääntä varten. */
export type Weapon = 'melee' | 'arrow' | 'bolt' | 'boulder' | 'magic' | 'sting' | 'fire';

/**
 * Efekti- ja äänitapahtuma. Moottori lisää näitä Game.fx-jonoon, näkymä tyhjentää jonon joka kuvalla.
 * hit = osuma (n vahinkoa), block = panssari torjui, die = joukko kaatui, shot = ammus lähti (from → x,y),
 * spell = taika (spell, r = säde), build = rakennus valmistui tai aloitettiin, level = komentajan taso nousi,
 * capture = kohde vallattiin, treasure = aarre, elim = valtakunta putosi pelistä, horn = hyökkäys alkaa,
 * gate = portaali aukeaa, roar = pomo saapuu.
 */
export interface Fx {
  kind: 'hit' | 'block' | 'die' | 'shot' | 'spell' | 'build' | 'level' | 'capture' | 'treasure' | 'elim' | 'horn' | 'gate' | 'roar';
  x: number; y: number;
  /** Valtakunnan indeksi (-1 = hirviöt). */
  side: number;
  /** Valtakunnan väri. */
  color?: string;
  n?: number;
  r?: number;
  spell?: string;
  weapon?: Weapon;
  from?: Vec2;
  /** Lentävä ampuja: laukaus lähtee sen korkeudelta. */
  flyer?: FigureKind;
  /** Iso osuma (rakennus, komentaja) tai iso räjähdys. */
  big?: boolean;
}
