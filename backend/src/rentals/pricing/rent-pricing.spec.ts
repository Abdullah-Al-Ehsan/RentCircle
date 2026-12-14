
import { describe, expect, it } from 'vitest';
import { billableHours, quoteRent } from './rent-pricing.js';

const WITH_HOURLY = { priceDay: '1000.00', priceHour: '150.00' };
const NO_HOURLY = { priceDay: '1000.00' };
const WITH_WEEKLY = { priceDay: '1000.00', priceHour: '150.00', priceWeek: '6000.00' };

describe('quoteRent with an hourly price (1,000 a day, 150 an hour)', () => {
  it.each<[number, string]>([
    [1, '150.00'],
    [5, '750.00'], // the plan's example: min(5 x 150, 1000)
    [6, '900.00'],
    [7, '1000.00'], // 7 x 150 = 1,050, capped at one day
    [23, '1000.00'],
    [24, '1000.00'],
    [25, '1150.00'],
    [48, '2000.00'],
    [53, '2750.00'], // the plan's example: 2 days 5 hours
    [55, '3000.00'], // 2 days + min(7 x 150, 1000)
    [167, '7000.00'], // 6 days 23 hours
    [168, '7000.00'], // exactly 7 days, no weekly price set
  ])('prices %i hours at %s', (hours, total) => {
    expect(quoteRent(WITH_HOURLY, hours).total).toBe(total);
  });
});

describe('quoteRent without an hourly price (1,000 a day)', () => {
  it.each<[number, string]>([
    [1, '1000.00'], // any part of a day costs a full day
    [5, '1000.00'],
    [24, '1000.00'],
    [25, '2000.00'],
    [48, '2000.00'],
    [49, '3000.00'],
    [168, '7000.00'],
  ])('prices %i hours at %s', (hours, total) => {
    expect(quoteRent(NO_HOURLY, hours).total).toBe(total);
  });
});

describe('quoteRent with a weekly price (6,000 for 7 days)', () => {
  it('uses the weekly price for exactly 168 hours', () => {
    const quote = quoteRent(WITH_WEEKLY, 168);

    expect(quote.total).toBe('6000.00');
    expect(quote.basis).toBe('WEEKLY_PRICE');
    expect(quote.fullDays).toBe(7);
    expect(quote.extraHours).toBe(0);
    expect(quote.daysCharge).toBe('6000.00');
    expect(quote.extraCharge).toBe('0.00');
  });

  it('does not use it for 167 hours', () => {
    const quote = quoteRent(WITH_WEEKLY, 167);

    expect(quote.total).toBe('7000.00');
    expect(quote.basis).toBe('DAILY_AND_HOURLY');
  });

  it('does not use it above 168 hours', () => {
    expect(quoteRent(WITH_WEEKLY, 169).total).toBe('7150.00');
  });

  it('treats a missing or null weekly price as not set', () => {
    expect(quoteRent({ ...WITH_HOURLY, priceWeek: null }, 168).total).toBe('7000.00');
    expect(quoteRent({ ...WITH_HOURLY, priceWeek: undefined }, 168).total).toBe('7000.00');
  });
});

describe('quoteRent breakdown', () => {
  it('reports days, extra hours and the charges for 2 days 5 hours', () => {
    expect(quoteRent(WITH_HOURLY, 53)).toEqual({
      hours: 53,
      fullDays: 2,
      extraHours: 5,
      basis: 'DAILY_AND_HOURLY',
      daysCharge: '2000.00',
      extraCharge: '750.00',
      total: '2750.00',
      dailyRate: '1000.00',
    });
  });

  it('reports the daily rate in the format stored in rentals.daily_rate', () => {
    expect(quoteRent({ priceDay: '1000' }, 24).dailyRate).toBe('1000.00');
    expect(quoteRent({ priceDay: '1250.5' }, 24).dailyRate).toBe('1250.50');
  });
});

describe('quoteRent money precision', () => {
  it('prices 3 hours at 0.10 as exactly 0.30', () => {
    // With decimal numbers 0.1 x 3 would give 0.30000000000000004.
    expect(quoteRent({ priceDay: '5.00', priceHour: '0.10' }, 3).total).toBe('0.30');
  });

  it('handles decimal prices and the daily cap', () => {
    const prices = { priceDay: '1250.50', priceHour: '99.99' };

    expect(quoteRent(prices, 3).total).toBe('299.97');
    expect(quoteRent(prices, 13).total).toBe('1250.50'); // 13 x 99.99 = 1,299.87, capped at one day
  });
});

describe('quoteRent bad input', () => {
  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects %s hours',
    (hours) => {
      expect(() => quoteRent(WITH_HOURLY, hours)).toThrow(RangeError);
    },
  );

  it('rejects a daily price that is zero or not an amount', () => {
    for (const priceDay of ['0', '0.00', 'abc', '-5', '', '1.234']) {
      expect(() => quoteRent({ priceDay }, 5)).toThrow(RangeError);
    }
  });

  it('rejects an hourly or weekly price that is zero or not an amount', () => {
    for (const bad of ['0', 'abc', '-5', '']) {
      expect(() => quoteRent({ priceDay: '1000', priceHour: bad }, 5)).toThrow(RangeError);
      expect(() => quoteRent({ priceDay: '1000', priceWeek: bad }, 5)).toThrow(RangeError);
    }
  });
});

describe('billableHours', () => {
  const start = new Date('2026-12-20T10:00:00Z');
  const at = (iso: string) => new Date(iso);

  it('counts exact hours', () => {
    expect(billableHours(start, at('2026-12-20T11:00:00Z'))).toBe(1);
    expect(billableHours(start, at('2026-12-20T15:00:00Z'))).toBe(5);
  });

  it('rounds a part hour up', () => {
    expect(billableHours(start, at('2026-12-20T15:01:00Z'))).toBe(6);
    expect(billableHours(start, at('2026-12-20T15:59:59Z'))).toBe(6);
    expect(billableHours(start, at('2026-12-20T10:00:01Z'))).toBe(1);
  });

  it('counts 7 days as 168 hours', () => {
    expect(billableHours(start, at('2026-12-27T10:00:00Z'))).toBe(168);
  });

  it('rejects an end that is not after the start, or an invalid date', () => {
    expect(() => billableHours(start, start)).toThrow(RangeError);
    expect(() => billableHours(start, at('2026-12-20T09:00:00Z'))).toThrow(RangeError);
    expect(() => billableHours(start, new Date('not a date'))).toThrow(RangeError);
  });
});