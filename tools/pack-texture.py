"""Mallin tekstuuri pienemmäksi ja saarekkeiden reunat laajennettuina (tools/pack-models.mjs kutsuu tätä).

Käyttö: python3 tools/pack-texture.py <malli.json> <lähde.jpg> <kohde.jpg> [koko=256] [--havu]

Meshyn tekstuureissa uv-saarekkeiden välissä on harmaata taustaa. Pienennetyssä tekstuurissa ja kaukaa katsottuna
(mipmap) tausta vuotaa saarekkeiden reunoille, jolloin esim. kuusen oksien alapinnat näyttävät harmailta. Siksi
saarekkeet piirretään uv-kolmioista maskiksi ja niiden värit levitetään taustan päälle ennen pienennystä.

--havu: kuusen oksien alapinnat ovat Meshyn tekstuurissa harmaita (näyttävät lumelta), joten harmaat kohdat
värjätään tummanvihreiksi.
"""
import json
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

src_json, src_jpg, dst = sys.argv[1:4]
size = int(sys.argv[4]) if len(sys.argv) > 4 and sys.argv[4].isdigit() else 256
conifer = '--havu' in sys.argv
d = json.load(open(src_json))
img = Image.open(src_jpg).convert('RGB')
W, H = img.size
uv, idx = d['uv'], d['idx']
mask = Image.new('L', (W, H), 0)
draw = ImageDraw.Draw(mask)
for t in range(0, len(idx), 3):
    pts = [(uv[idx[t + k] * 2] * W, uv[idx[t + k] * 2 + 1] * H) for k in range(3)]
    draw.polygon(pts, fill=255, outline=255)
mask = mask.filter(ImageFilter.MaxFilter(3))
col = np.asarray(img, dtype=np.float32)
m = (np.asarray(mask) > 0).astype(np.float32)
# Levitetään värejä taustaan: joka kierroksella tyhjä pikseli saa täytettyjen naapuriensa keskiarvon.
for _ in range(24):
    if m.min() > 0:
        break
    acc = np.zeros_like(col)
    cnt = np.zeros(m.shape, dtype=np.float32)
    for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
        acc += np.roll(col * m[..., None], (dy, dx), axis=(0, 1))
        cnt += np.roll(m, (dy, dx), axis=(0, 1))
    grow = (m == 0) & (cnt > 0)
    col[grow] = acc[grow] / cnt[grow][:, None]
    m[grow] = 1
if conifer:
    sat = col.max(axis=2) - col.min(axis=2)
    grey = (sat < 28) & (col.mean(axis=2) > 60)
    col[grey] = col[grey] * 0.25 + np.array([24, 58, 26], dtype=np.float32) * 0.75
out = Image.fromarray(np.clip(col, 0, 255).astype(np.uint8))
out.thumbnail((size, size), Image.LANCZOS)
out.save(dst, 'JPEG', quality=84)
