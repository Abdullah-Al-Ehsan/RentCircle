import { describe, expect, it } from 'vitest';
import { parseLateFeeRule } from './fee-rules.js';
import { quoteLateFee } from './late-fee.js';

const RULE = parseLateFeeRule({ day_cap_multiplier: 1, from_second_day_multiplier: 1.5 });
const END = new Date('2026-12-22T10:00:00Z');
const lateBy = (minutes: number) => new Date(END.getTime() + minutes * 60_000);

// A daily rate of 2,400 makes the hourly late rate exactly 100.
const input = (asOf: Date) => ({
  endAt: END,
  asOf,
  dailyRate: '2400.00',
  graceMinutes: 60,
});

describe('quoteLateFee (daily rate 2,400, grace 60 minutes, cap 1, second day x1.5)', () => {
  it.each<[number, string, number]>([
    [-120, '0.00', 0], // returned 2 hours early
    [0, '0.00', 0], // returned on time
    [30, '0.00', 0], // inside the grace period
    [60, '0.00', 0], // exactly the grace period: still free
    [61, '100.00', 1], // 1 minute after the grace: 1 started hour
    [120, '100.00', 1],
    [180, '200.00', 1],
    [1500, '2400.00', 1], // 25 h late: 24 charged hours, exactly one day
    [1560, '2550.00', 2], // 26 h late: 2,400 + 1 hour at x1.5
    [2940, '6000.00', 2], // 49 h late: 2,400 + a full second day at 3,600
    [4380, '9600.00', 3], // 73 h late: 2,400 + 3,600 + 3,600
  ])('returning %i minutes after the end costs %s over %i late days', (minutes, total, days) => {
    const quote = quoteLateFee(RULE, input(lateBy(minutes)));

    expect(quote.total).toBe(total);
    expect(quote.days).toHaveLength(days);
  });

  it('reports each late day with its hours, multiplier and fee', () => {
    expect(quoteLateFee(RULE, input(lateBy(1560)))).toEqual({
      lateHours: 25,
      days: [
        { day: 1, hours: 24, multiplier: 1, fee: '2400.00' },
        { day: 2, hours: 1, multiplier: 1.5, fee: '150.00' },
      ],
      total: '2550.00',
    });
  });

  it('rounds a part hour up', () => {
    // 2 hours and 1 second late: 1 hour and 1 second after the grace, so 2 started hours.
    const asOf = new Date(END.getTime() + 2 * 3_600_000 + 1000);

    expect(quoteLateFee(RULE, input(asOf)).total).toBe('200.00');
  });

  it('applies the day cap to every block, and the second-day multiplier on top of it', () => {
    const halfCap = parseLateFeeRule({ day_cap_multiplier: 0.5, from_second_day_multiplier: 1.5 });

    // 30 charged hours: day 1 is capped at 12 hours (1,200), day 2 is 6 hours x 1.5 (900).
    const quote = quoteLateFee(halfCap, input(lateBy(60 + 30 * 60)));

    expect(quote.days.map((day) => day.fee)).toEqual(['1200.00', '900.00']);
    expect(quote.total).toBe('2100.00');
  });

  it('rounds to the nearest poisha', () => {
    const cheap = (minutes: number) => ({
      endAt: END,
      asOf: lateBy(minutes),
      dailyRate: '100.00',
      graceMinutes: 60,
    });

    expect(quoteLateFee(RULE, cheap(61)).total).toBe('4.17'); // 100 / 24 = 4.1666...
    expect(quoteLateFee(RULE, cheap(360)).total).toBe('20.83'); // 5 hours = 20.8333...
    expect(quoteLateFee(RULE, cheap(1560)).total).toBe('106.25'); // 100 + 1 hour x 1.5 (6.25)
  });

  it('charges from the first minute when the grace period is 0', () => {
    const quote = quoteLateFee(RULE, { ...input(lateBy(1)), graceMinutes: 0 });

    expect(quote.total).toBe('100.00');
  });

  it('rejects a bad grace, a bad daily rate and invalid dates', () => {
    const ok = input(lateBy(120));

    expect(() => quoteLateFee(RULE, { ...ok, graceMinutes: -1 })).toThrow(RangeError);
    expect(() => quoteLateFee(RULE, { ...ok, graceMinutes: 1.5 })).toThrow(RangeError);
    expect(() => quoteLateFee(RULE, { ...ok, dailyRate: '0' })).toThrow(RangeError);
    expect(() => quoteLateFee(RULE, { ...ok, dailyRate: 'abc' })).toThrow(RangeError);
    expect(() => quoteLateFee(RULE, { ...ok, asOf: new Date('nope') })).toThrow(RangeError);
    expect(() => quoteLateFee(RULE, { ...ok, endAt: new Date('nope') })).toThrow(RangeError);
  });
});