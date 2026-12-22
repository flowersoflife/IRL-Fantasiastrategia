// Pakkaa Kingdoms of Magic -pelin 3D-mallit (public/models/<nimi>.json + .jpg) tämän pelin kevyeen muotoon.
//
// Käyttö: node tools/pack-models.mjs <kingdoms-of-magic/public/models> [public/models] [vain,nämä]
//
// Jokaisesta mallista syntyy <nimi>.bin (geometria kolmella tarkkuudella) ja <nimi>.jpg (tekstuuri, enintään 256 px).
// Malli käännetään niin, että se katsoo +x-suuntaan (pelin hahmojen "eteenpäin"), seisoo origossa ja on 1 korkea.
//
// .bin-muoto (little endian):
//   Uint32 × 4: pisteiden määrä nv, indeksien määrät lod0, lod1, lod2
//   Int16 × 3nv: paikat × 16000
//   Int8 × 3nv (+ täyte 4 tavuun): normaalit × 127
//   Uint16 × 2nv: uv × 65535
//   Uint16 × (lod0 + lod1 + lod2): kolmioiden indeksit, tarkin ensin
// lod1 ≈ 30 % ja lod2 ≈ 8 % alkuperäisistä kolmioista (meshoptimizer), kaukaa ja puhelimella piirretään kevyempi.
// (Puista käytetään vain lod 0–1; kaukaiset puut ovat 3D-näkymässä yksinkertaisia kartioita.)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { MeshoptSimplifier } from 'meshoptimizer';

/** Pelin malli → Kingdoms of Magic -malli ja kääntö (asteina), jolla malli katsoo +x-suuntaan. */
const MODELS = {
  // Useimmat Meshy-hahmot katsovat +z-suuntaan (90°); ratsumies katsoo −x (180°), ritari ja katapultti jo +x.
  spearman: 90, heavyInf: 90, legioneer: 90, archer: 90, morkoJousi: 90, cavalry: 180, knight: 0, mageBattle: 90, catapult: 0,
  earthElemental: 90, morko: 90, morkoRaskas: 90, wolf: 90, ogre: 90, rainbowRider: 90, dragon: 90, commander: 90,
  infantry: 90, longbow: 90, paladin: 90, warcaster: 90, mageFire: 90, trebuchet: 90, fireSpirit: 90, earthGiant: 90, fireDrake: 90, dragonling: 90,
  // Kaupungintalojen ovi on +z-puolella, kuten pelin omissa rakennuksissa.
  hall1: 0, hall2: 0, hall3: 0, tree_birch: 0, tree_oak: 0, tree_pine: 0, tree_spruce: 0,
};

const [src, dst = 'public/models', only] = process.argv.slice(2);
if (!src) { console.error('käyttö: node tools/pack-models.mjs <kingdoms-of-magic/public/models> [public/models]'); process.exit(1); }
mkdirSync(dst, { recursive: true });
await MeshoptSimplifier.ready;

let total = 0;
for (const [name, yaw] of Object.entries(MODELS)) {
  if (only && !only.split(',').includes(name)) continue;
  const d = JSON.parse(readFileSync(join(src, `${name}.json`), 'utf8'));
  const nv = d.pos.length / 3, a = (yaw * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3);
  for (let i = 0; i < nv; i++) {
    const [x, y, z] = d.pos.slice(i * 3, i * 3 + 3), [nx, ny, nz] = d.nor.slice(i * 3, i * 3 + 3);
    // Kääntö y-akselin ympäri (oikean käden sääntö, kuten three.js:n rotateY).
    pos.set([x * c + z * s, y, -x * s + z * c], i * 3);
    nor.set([nx * c + nz * s, ny, -nx * s + nz * c], i * 3);
  }
  const idx = new Uint32Array(d.idx), uv = new Float32Array(d.uv);
  const lod = (ratio, error) => {
    const target = Math.max(36, Math.floor((idx.length * ratio) / 3) * 3);
    const [out] = MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, uv, 2, [0.5, 0.5], null, target, error);
    return out;
  };
  const l1 = lod(0.3, 0.05), l2 = lod(0.08, 0.05);

  const head = 16, pBytes = nv * 6, nBytes = Math.ceil((nv * 3) / 4) * 4, uBytes = nv * 4, iCount = idx.length + l1.length + l2.length;
  const buf = new ArrayBuffer(head + pBytes + nBytes + uBytes + iCount * 2);
  new Uint32Array(buf, 0, 4).set([nv, idx.length, l1.length, l2.length]);
  const P = new Int16Array(buf, head, nv * 3), N = new Int8Array(buf, head + pBytes, nv * 3), U = new Uint16Array(buf, head + pBytes + nBytes, nv * 2);
  for (let i = 0; i < nv * 3; i++) { P[i] = Math.round(pos[i] * 16000); N[i] = Math.round(Math.max(-1, Math.min(1, nor[i])) * 127); }
  for (let i = 0; i < nv * 2; i++) U[i] = Math.round(Math.max(0, Math.min(1, uv[i])) * 65535);
  const I = new Uint16Array(buf, head + pBytes + nBytes + uBytes, iCount);
  I.set(idx, 0); I.set(l1, idx.length); I.set(l2, idx.length + l1.length);
  writeFileSync(join(dst, `${name}.bin`), Buffer.from(buf));
  // Tekstuuri pienemmäksi: hahmot ovat ruudulla pieniä, 256 px riittää ja lataus kevenee.
  // Saarekkeiden reunat laajennetaan, jotta harmaa tausta ei vuoda pienennettyyn tekstuuriin (ks. pack-texture.py).
  execFileSync('python3', ['-I', join(import.meta.dirname, 'pack-texture.py'), join(src, `${name}.json`), join(src, `${name}.jpg`), join(dst, `${name}.jpg`), '256', ...(name === 'tree_spruce' ? ['--havu'] : [])]);
  total += buf.byteLength;
  console.log(name.padEnd(15), `${idx.length / 3}`.padStart(5), '→', `${l1.length / 3}`.padStart(5), '→', `${l2.length / 3}`.padStart(4), 'kolmiota', `${(buf.byteLength / 1024).toFixed(0)} kt`);
}
console.log(`yhteensä ${(total / 1024).toFixed(0)} kt geometriaa`);
