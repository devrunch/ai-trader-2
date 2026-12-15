import { expect, it } from 'vitest';
import { toTick } from './use-line-drag';

it('rounds a dragged price to the instrument tick', () => {
  expect(toTick(1480.037, 0.05)).toBe(1480.05);
  expect(toTick(3701.4449, 0.01)).toBe(3701.44);
  expect(toTick(1.084567, 0.00001)).toBe(1.08457);
  expect(toTick(25863.7, 0)).toBe(25863.7);
});
