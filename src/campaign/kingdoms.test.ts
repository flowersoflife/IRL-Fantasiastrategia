import { assert, test } from 'vitest';
import { magicNeed, need, strike } from './combat';

test('Kingdomsin osumarajat: 5+ − erotus, kaukohyökkäys 6+, taika spell powerin mukaan', () => {
  assert.equal(need(0), 5);
  assert.equal(need(-1), 6, '3 vs 4: hyökkääjä tarvitsee 6+');
  assert.equal(need(5), 2, 'aina vähintään 2');
  assert.equal(need(-9), 8, 'kahdeksan osuu aina');
  assert.equal(magicNeed(2), 6);
  assert.equal(magicNeed(3), 5);
  assert.equal(magicNeed(2, 1), 7, 'taikasuoja vaikeuttaa');
});

test('panssari torjuu ja elementaalinen taika ohittaa sen', () => {
  const always8 = () => 0.999;
  const r = strike({ atk: 0, def: 0, hits: 4 }, { atk: 0, def: 0, armor: 8 }, always8);
  assert.equal(r.hits, 4);
  assert.equal(r.damage, 0, 'd8 = 8 ≤ panssari 8');
  const m = strike({ atk: 0, def: 0, sp: 2, hits: 2 }, { atk: 0, def: 0, armor: 8 }, always8);
  assert.equal(m.damage, 2);
});

