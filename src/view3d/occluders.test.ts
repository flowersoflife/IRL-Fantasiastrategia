// @vitest-environment jsdom
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { houseOccluders, occluderMaterial, treeOccluders } from './occluders';

const flat = () => 0;
/** Osuman etäisyys silmän korkeudelta pohjoiseen, tai null, jos mikään ei peitä. */
const north = (o: THREE.Object3D, from: { x: number; y: number }, eye = 1.6) => {
  o.updateMatrixWorld();
  const hit = new THREE.Raycaster(new THREE.Vector3(from.x, eye, -from.y), new THREE.Vector3(0, 0, -1)).intersectObject(o)[0];
  return hit ? hit.distance : null;
};

describe('AR-peittäjät', () => {
  const ring = [{ x: -5, y: 20 }, { x: 5, y: 20 }, { x: 5, y: 30 }, { x: -5, y: 30 }];
  it('talo peittää takanaan olevat kummin päin tahansa kiertävällä pohjalla', () => {
    for (const r of [ring, [...ring].reverse()]) {
      const mesh = new THREE.Mesh(houseOccluders([{ ring: r, h: 6 }], flat).solid, new THREE.MeshBasicMaterial());
      expect(north(mesh, { x: 0, y: 0 })).toBeCloseTo(20);
      expect(north(mesh, { x: 8, y: 0 })).toBeNull();
      expect(north(mesh, { x: 0, y: 0 }, 7)).toBeNull();
      // GPS voi sijoittaa pelaajan talon sisään: sieltä näkee ulos
      expect(north(mesh, { x: 0, y: 25 })).toBeNull();
    }
  });
  it('valitut talot jäävät pois peittäjistä mutta eivät reunaviivoista', () => {
    const o = houseOccluders([{ ring, h: 6, kind: 'inn' }, { ring, h: 6 }], flat, (h) => !h.kind), one = houseOccluders([{ ring, h: 6 }], flat);
    expect(o.solid.attributes.position.count).toBe(one.solid.attributes.position.count);
    expect(o.edges.attributes.position.count).toBe(2 * one.edges.attributes.position.count);
  });
  it('puun latvus peittää, ja rungon vierestä näkee', () => {
    const mat = occluderMaterial({ value: 7 }, '#fff');
    mat.side = THREE.FrontSide;
    const [tree] = treeOccluders([{ x: 0, y: 40, h: 20 }], 200, flat, mat);
    expect(north(tree, { x: 0, y: 0 })).toBeGreaterThan(38);
    expect(north(tree, { x: 2, y: 0 })).toBeNull();
    expect(north(tree, { x: 2, y: 0 }, 13)).not.toBeNull();
  });
});
