import { describe, expect, it } from 'vitest';
import { fromMinor, toMinor } from './money.js';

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