import { assert, test } from 'vitest';
import { applyShape, T } from '../campaign/terrain';
import { GameArea, insidePolygon } from './gameArea';

test('alueen muodot: pyöreä ja piirretty muoto merkitsevät ulkopuolen reunaksi', () => {
  const tri = [{ x: -400, y: -400 }, { x: 400, y: -400 }, { x: 0, y: 400 }];
  assert.ok(insidePolygon(tri, { x: 0, y: 0 }));
  assert.ok(!insidePolygon(tri, { x: -390, y: 390 }));
  const custom = new GameArea({ lat: 61, lon: 24 }, 1000, 'custom', tri);
  const cells = applyShape(new Uint8Array(10000), custom);
  const out = cells.filter((c) => c === T.OUT).length / cells.length;
  assert.ok(Math.abs(out - 0.68) < 0.03, `kolmio (32 % pinta-alasta) jättää loput ulos (${out})`);
  assert.ok(custom.contains(custom.toGeo({ x: 0, y: 0 })) && !custom.contains(custom.toGeo({ x: -450, y: 450 })));
  const round = applyShape(new Uint8Array(10000), new GameArea({ lat: 61, lon: 24 }, 1000, 'round'));
  const r = round.filter((c) => c === T.OUT).length / round.length;
  assert.ok(Math.abs(r - (1 - Math.PI / 4)) < 0.03);
});
