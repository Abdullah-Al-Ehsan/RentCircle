import { describe, expect, it } from 'vitest';
import { fromMinor, toMinor } from './money.js';
import {  mulDivRound } from './money.js';

describe('money', () => {
  it('converts whole and decimal amounts to poisha', () => {
    expect(toMinor('0')).toBe(0);
    expect(toMinor('1000')).toBe(100000);
    expect(toMinor('1000.00')).toBe(100000);
    expect(toMinor('1000.5')).toBe(100050);
    expect(toMinor('1000.50')).toBe(100050);
    expect(toMinor('0.05')).toBe(5);
    expect(toMinor('0.10')).toBe(10);
  });

  it('rejects anything that is not a plain amount with at most 2 decimals', () => {
    for (const bad of ['', 'abc', '-5', '+5', '1,000', ' 5', '5 ', '1.234', '1.', '.5', '1e3']) {
      expect(() => toMinor(bad)).toThrow(RangeError);
    }
  });

  it('formats poisha back to a string with two decimals', () => {
    expect(fromMinor(0)).toBe('0.00');
    expect(fromMinor(5)).toBe('0.05');
    expect(fromMinor(30)).toBe('0.30');
    expect(fromMinor(100000)).toBe('1000.00');
    expect(fromMinor(275000)).toBe('2750.00');
    expect(() => fromMinor(-1)).toThrow(RangeError);
    expect(() => fromMinor(1.5)).toThrow(RangeError);
  });
});






describe('mulDivRound', () => {
  it('rounds to the nearest whole number, with halves going up', () => {
    expect(mulDivRound([1001, 25], 100)).toBe(250); // 250.25
    expect(mulDivRound([1002, 25], 100)).toBe(251); // 250.5
    expect(mulDivRound([1003, 25], 100)).toBe(251); // 250.75
    expect(mulDivRound([1, 2500], 10_000)).toBe(0); // 0.25
    expect(mulDivRound([1, 5000], 10_000)).toBe(1); // 0.5
  });

  it('is exact when the product is bigger than a safe integer', () => {
    // 99,999,999,999,999 x 10,000 is 1e18, far above 2^53, yet the answer is exact.
    expect(mulDivRound([99_999_999_999_999, 10_000], 10_000)).toBe(99_999_999_999_999);
  });

  it('rejects negative or fractional numbers, no factors and a zero divisor', () => {
    expect(() => mulDivRound([-1, 2], 1)).toThrow(RangeError);
    expect(() => mulDivRound([1.5], 1)).toThrow(RangeError);
    expect(() => mulDivRound([], 1)).toThrow(RangeError);
    expect(() => mulDivRound([1], 0)).toThrow(RangeError);
  });

  it('rejects a result that is too large to be exact', () => {
    expect(() => mulDivRound([Number.MAX_SAFE_INTEGER, 2], 1)).toThrow(RangeError);
  });
});