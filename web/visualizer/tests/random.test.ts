import { expect, it } from 'vitest';
import { JavaRandom } from '../src/processing/random';

// Expected values were printed by java.util.Random itself.
it('gives the same numbers as java.util.Random', () => {
  const numbers = new JavaRandom(1);
  expect(numbers.nextInt()).toBe(-1155869325);
  expect(numbers.nextInt(10)).toBe(8);
  expect(numbers.nextInt(16)).toBe(6);
  expect(numbers.nextFloat()).toBeCloseTo(0.40743977, 7);
  expect(numbers.nextDouble()).toBe(0.20771484130971707);
  expect(numbers.nextGaussian()).toBeCloseTo(-0.0542290976338066, 14);
  expect(numbers.nextGaussian()).toBeCloseTo(0.1516351892683758, 14);
  expect(numbers.nextLong()).toBe(112842269129291794n);
  expect(numbers.nextBoolean()).toBe(true);
  const negativeSeed = new JavaRandom(-77);
  expect(negativeSeed.nextInt()).toBe(1184340743);
  expect(negativeSeed.nextDouble()).toBe(0.9931134749486425);
});
