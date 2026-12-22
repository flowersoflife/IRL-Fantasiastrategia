import { describe, expect, it } from 'vitest';
import { updateAction } from './update';

describe('uusi versio', () => {
  it('ladataan heti avattaessa, mutta vain kerran', () => {
    expect(updateAction('a', 'b', true, null)).toBe('reload');
    expect(updateAction('a', 'b', true, 'b')).toBe('ask');
    expect(updateAction('a', 'c', true, 'b')).toBe('reload');
  });
  it('kesken pelin kysytään', () => expect(updateAction('a', 'b', false, null)).toBe('ask'));
  it('sama tai puuttuva versio ei tee mitään', () => {
    expect(updateAction('a', 'a', true, null)).toBe('none');
    expect(updateAction('a', undefined, true, null)).toBe('none');
  });
});
