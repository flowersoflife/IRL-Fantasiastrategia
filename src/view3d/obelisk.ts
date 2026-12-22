// Obeliski 3D-näkymään: portaat, kapeneva kivipylväs, hehkuvat riimut ja kullattu huippu. Hereillä siitä nousee valopatsas haltijan värillä.
import * as THREE from 'three';

export const OBELISK_HEIGHT = 27;
const BEAM = 90;

export interface ObeliskModel { group: THREE.Group; /** Valo haltijan värillä, null = nukkuu. */ light(color: string | null): void }

export function obeliskModel(): ObeliskModel {
  const group = new THREE.Group();
  const stone = new THREE.MeshStandardMaterial({ color: '#a9a3b8', emissive: '#4a4458', emissiveIntensity: 0.5, roughness: 0.8, flatShading: true });
  const dark = new THREE.MeshStandardMaterial({ color: '#67606f', roughness: 0.9, flatShading: true });
  const gold = new THREE.MeshStandardMaterial({ color: '#f0bf45', metalness: 0.2, roughness: 0.35, emissive: '#a86a08', emissiveIntensity: 0.8, flatShading: true });
  const rune = new THREE.MeshStandardMaterial({ color: '#8fd8ff', emissive: '#4fb8ff', emissiveIntensity: 1.2 });
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, y: number) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.y = y;
    group.add(m);
    return m;
  };
  add(new THREE.BoxGeometry(11, 1.2, 11), dark, 0.6);
  add(new THREE.BoxGeometry(8.4, 1.2, 8.4), stone, 1.8);
  add(new THREE.BoxGeometry(6.4, 1, 6.4), gold, 2.9);
  // Nelikulmainen kapeneva pylväs: säde kulmaan, siksi √2.
  const square = (top: number, bottom: number, h: number) => new THREE.CylinderGeometry(top * Math.SQRT1_2, bottom * Math.SQRT1_2, h, 4).rotateY(Math.PI / 4);
  add(square(3.2, 5, 19), stone, 12.9);
  add(square(0.01, 3.2, 4.2), gold, 24.5);
  for (let side = 0; side < 4; side++) for (let k = 0; k < 4; k++) {
    const y = 6.5 + k * 3.7, half = (5 - 1.8 * (y - 3.4) / 19) / 2;
    const m = new THREE.Mesh(new THREE.BoxGeometry(k % 2 ? 0.55 : 1.4, k % 2 ? 1.9 : 0.6, 0.3), rune);
    m.position.set(Math.sin(side * Math.PI / 2) * half, y, Math.cos(side * Math.PI / 2) * half);
    m.rotation.y = side * Math.PI / 2;
    group.add(m);
  }
  const glow = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const beam = add(new THREE.CylinderGeometry(2.6, 1.1, BEAM, 12, 1, true), glow, OBELISK_HEIGHT - 1 + BEAM / 2);
  beam.visible = false;
  return {
    group,
    light(color) {
      beam.visible = !!color;
      if (color) { glow.color.set(color); rune.emissive.set(color); }
      rune.emissiveIntensity = color ? 1.4 : 0.35;
    },
  };
}
