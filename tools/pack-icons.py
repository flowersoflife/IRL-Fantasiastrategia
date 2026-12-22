#!/usr/bin/env python3
"""Kokoaa pelin 3D-kuvakkeet yhdeksi kuvaksi: src/assets/icons.webp ja sen luettelo src/ui/iconNames.ts.

Käyttö: python3 -I tools/pack-icons.py <kingdoms-of-magic/public/img>

Lähteet: Kingdoms of Magicin kuvat (b_<nimi>.webp) ja tools/icons/arkki1–3.webp (4 × 4 kuvaketta, tehty samalla tyylillä).
Uusi kuvake: lisää rivi KOM-, SHEETS- tai OWN-tauluun ja aja uudelleen.
"""
import sys
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT, KOM_DIR = Path(__file__).resolve().parent.parent, Path(sys.argv[1])
CELL, COLS = 96, 10

SHEETS = [
    ['farm', 'mine', 'lumber', 'village', 'hive', 'smithy', 'wasp', 'chest', 'gold', 'hammer', 'wheat', 'mana', 'heart', 'star', 'horn', 'banner'],
    ['swords', 'wand', 'crown', 'build', 'compass', 'map', 'mountain', 'book', 'target', 'pin', 'shield', 'gear', 'dice', 'flame', 'skull', 'hourglass'],
    ['fireball', 'heal', 'stoneSkin', 'bolt', 'fireArrow', 'boot', 'tornado', 'storm', 'eye', 'orb', 'meteor', 'shieldwall', 'eagle', 'wedge', 'barding', 'fog'],
]
KOM = {
    'castle': 'castle', 'barracks': 'barracks', 'range': 'archery', 'stable': 'stables', 'mages': 'mageTower', 'workshop': 'siege',
    'warschool': 'academy', 'circle': 'summonCircle', 'hall': 'hall2', 'capitol': 'hall3', 'tower': 'tower1', 'keep': 'tower2',
    'market': 'market', 'temple': 'temple', 'inn': 'hall1', 'university': 'university', 'witch': 'archTower', 'wall': 'wall2',
    'spear': 'spearman', 'sword': 'heavyInf', 'legion': 'legioneer', 'archer': 'archer', 'rider': 'cavalry', 'knight': 'knight',
    'mage': 'mageBattle', 'catapult': 'catapult', 'trebuchet': 'trebuchet', 'elemental': 'earthElemental', 'goblin': 'morko',
    'orc': 'morkoRaskas', 'orcArcher': 'morkoJousi', 'wolf': 'wolf', 'ogre': 'ogre', 'rainbow': 'rainbowRider', 'dragon': 'dragon',
    'longbow': 'longbow', 'paladin': 'paladin', 'warcaster': 'warcaster', 'pyro': 'mageFire', 'spirit': 'fireSpirit', 'giant': 'earthGiant', 'drake': 'fireDrake', 'dragonling': 'dragonling',
    'infantry': 'infantry', 'scout': 'scout', 'elfRider': 'horseLongbow', 'horse': 'horse', 'walker': 'settler',
}
# Johtajien kasvokuvat: lähdekuva ja rajaus (x, y, sivu) 256 pikselin kuvassa.
FACES = {'king': ('mageBattle', 78, 8, 104), 'orcLord': ('morkoRaskas', 82, 2, 104), 'elfQueen': ('scout', 84, 2, 92)}

OWN = ['obelisk']
WHITE_GAPS = {'trebuchet', 'morkoJousi', 'catapult', 'dragon', 'morko'}


def fit(im: Image.Image) -> Image.Image:
    """Rajaa tyhjän pois ja sovittaa kuvan ruutuun."""
    box = im.getchannel('A').point(lambda a: 255 if a > 24 else 0).getbbox()
    im = im.crop(box)
    k = (CELL - 4) / max(im.size)
    im = im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS)
    out = Image.new('RGBA', (CELL, CELL))
    out.alpha_composite(im, ((CELL - im.width) // 2, (CELL - im.height) // 2))
    return out


def soft(im: Image.Image) -> Image.Image:
    """Ruudun reunaan jatkuvan kuvan reunat pehmeiksi (soikea häivytys)."""
    m = Image.new('L', im.size)
    d = im.width // 14
    ImageDraw.Draw(m).ellipse((d, d, im.width - d, im.height - d), fill=255)
    im = im.copy()
    im.putalpha(ImageChops.multiply(im.getchannel('A'), m.filter(ImageFilter.GaussianBlur(d * 0.6))))
    return im


def kom(name: str) -> Image.Image:
    """Kingdoms of Magicin kuva. Joissakin on hahmon väliin jäänyt valkoinen tausta: se poistetaan."""
    im = Image.open(KOM_DIR / f'b_{name}.webp').convert('RGBA')
    if name in WHITE_GAPS:
        r, g, b, a = im.split()
        white = ImageChops.darker(ImageChops.darker(r, g), b).point(lambda v: 255 if v > 232 else 0)
        core = white.filter(ImageFilter.MinFilter(3)).filter(ImageFilter.MaxFilter(5))
        im.putalpha(ImageChops.subtract(a, core))
    return im


def medal(im: Image.Image) -> Image.Image:
    """Kasvokuva pyöreäksi, ettei rajaus näytä leikatulta."""
    m = Image.new('L', (im.width * 4, im.height * 4))
    ImageDraw.Draw(m).ellipse((4, 4, m.width - 5, m.height - 5), fill=255)
    bg = Image.new('RGBA', im.size, (92, 70, 48, 255))
    bg.alpha_composite(im)
    bg.putalpha(m.resize(im.size, Image.LANCZOS))
    return bg


icons: dict[str, Image.Image] = {}
for k, names in enumerate(SHEETS, 1):
    sheet = Image.open(ROOT / f'tools/icons/arkki{k}.webp').convert('RGBA')
    s = sheet.width // 4
    for i, name in enumerate(names):
        c = sheet.crop((i % 4 * s, i // 4 * s, (i % 4 + 1) * s, (i // 4 + 1) * s))
        if name == 'hive':
            c = soft(c.crop((86, 40, 250, 204)))
        elif name == 'mine':
            c = soft(c)
        icons[name] = fit(c)
for name, src in KOM.items():
    icons[name] = fit(kom(src))
for name, (src, x, y, side) in FACES.items():
    icons[name] = fit(medal(kom(src).crop((x, y, x + side, y + side))))
# Kaikki joukot: kolme hahmoa rinnakkain.
troop = Image.new('RGBA', (400, 256))
for src, x in (('archer', 0), ('spearman', 144), ('heavyInf', 72)):
    troop.alpha_composite(kom(src), (x, 0))
icons['army'] = fit(troop)

# Omat 3D-malleista piirretyt kuvakkeet (obeliski: src/view3d/obelisk.ts).
for name in OWN:
    icons[name] = fit(Image.open(ROOT / f'tools/icons/{name}.webp').convert('RGBA'))

rows = -(-len(icons) // COLS)
atlas = Image.new('RGBA', (COLS * CELL, rows * CELL))
for i, im in enumerate(icons.values()):
    atlas.paste(im, (i % COLS * CELL, i // COLS * CELL))
out = ROOT / 'src/assets/icons.webp'
atlas.save(out, quality=78, alpha_quality=70, method=6)
names = list(icons)
lines = [', '.join(f"'{n}'" for n in names[i:i + COLS]) for i in range(0, len(names), COLS)]
(ROOT / 'src/ui/iconNames.ts').write_text(
    '// Tehty työkalulla tools/pack-icons.py, älä muokkaa käsin. Järjestys = paikka kuvassa src/assets/icons.webp.\n'
    f'export const ICON_COLS = {COLS}, ICON_ROWS = {rows};\nexport const ICON_NAMES = [\n  ' + ',\n  '.join(lines) + ',\n] as const;\n')
print(f'{len(names)} kuvaketta, {atlas.size[0]}×{atlas.size[1]}, {out.stat().st_size // 1024} kt')
