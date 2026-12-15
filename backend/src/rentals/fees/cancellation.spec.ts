import { describe, expect, it } from 'vitest';
import { quoteCancellationFee, quoteEarlyReturn } from './cancellation.js';
import { parseCancelPolicy } from './fee-rules.js';

// The values the settings migration seeds.
const FLEXIBLE = parseCancelPolicy({
  tiers: [{ under_hours: 24, fee: { type: 'one_day_rent' } }],
  early_return_waiver_percent: 50,
});
const MODERATE = parseCancelPolicy({
  tiers: [
    { under_hours: 72, fee: { type: 'percent', value: 25 } },
    { under_hours: 24, fee: { type: 'percent', value: 50 } },
  ],
  early_return_waiver_percent: 25,
});
const STRICT = parseCancelPolicy({
  tiers: [
    { under_hours: 168, fee: { type: 'percent', value: 50 } },
    { under_hours: 48, fee: { type: 'percent', value: 100 } },
  ],
  early_return_waiver_percent: 0,
});

const START = new Date('2026-12-20T10:00:00Z');
const minutesBeforeStart = (minutes: number) => new Date(START.getTime() - minutes * 60_000);

// A 2-day rental at 1,000 a day.
const rental = (cancelledAt: Date, over: { dailyRate?: string; rentTotal?: string } = {}) => ({
  startAt: START,
  cancelledAt,
  dailyRate: '1000.00',
  rentTotal: '2000.00',
  ...over,
});

describe('quoteCancellationFee: Flexible (free up to 24 h, then one day of rent)', () => {
  it.each<[number, string]>([
    [2880, '0.00'], // 48 h before
    [1440, '0.00'], // exactly 24 h before: still free
    [1439, '1000.00'], // 1 minute inside the window
    [60, '1000.00'],
    [-60, '1000.00'], // 1 hour after the start
  ])('cancelling %i minutes before the start owes %s', (minutes, fee) => {
    expect(quoteCancellationFee(FLEXIBLE, rental(minutesBeforeStart(minutes))).fee).toBe(fee);
  });

  it('never charges more than the rent total', () => {
    const quote = quoteCancellationFee(
      FLEXIBLE,
      rental(minutesBeforeStart(60), { rentTotal: '750.00' }),
    );

    expect(quote.fee).toBe('750.00');
  });
});

describe('quoteCancellationFee: Moderate (free up to 72 h, 25% to 24 h, then 50%)', () => {
  it.each<[number, string]>([
    [6000, '0.00'], // 100 h before
    [4320, '0.00'], // exactly 72 h: still free
    [4319, '500.00'], // 25% of 2,000
    [1440, '500.00'], // exactly 24 h: still 25%
    [1439, '1000.00'], // 50% of 2,000
    [0, '1000.00'], // at the start
  ])('cancelling %i minutes before the start owes %s', (minutes, fee) => {
    expect(quoteCancellationFee(MODERATE, rental(minutesBeforeStart(minutes))).fee).toBe(fee);
  });
});

describe('quoteCancellationFee: Strict (free up to 7 days, 50% to 48 h, then 100%)', () => {
  it.each<[number, string]>([
    [12000, '0.00'], // 200 h before
    [10080, '0.00'], // exactly 7 days: still free
    [10079, '1000.00'], // 50% of 2,000
    [2880, '1000.00'], // exactly 48 h: still 50%
    [2879, '2000.00'], // 100% of 2,000
  ])('cancelling %i minutes before the start owes %s', (minutes, fee) => {
    expect(quoteCancellationFee(STRICT, rental(minutesBeforeStart(minutes))).fee).toBe(fee);
  });
});

describe('quoteCancellationFee details', () => {
  it('reports the matching window and the hours before the start', () => {
    const inside = quoteCancellationFee(MODERATE, rental(minutesBeforeStart(3000)));
    expect(inside).toEqual({ fee: '500.00', hoursBeforeStart: 50, tierUnderHours: 72 });

    const free = quoteCancellationFee(MODERATE, rental(minutesBeforeStart(6000)));
    expect(free).toEqual({ fee: '0.00', hoursBeforeStart: 100, tierUnderHours: null });
  });

  it('rounds to the nearest poisha, with halves going up', () => {
    const tiny = { dailyRate: '0.01', rentTotal: '0.01' };

    // 25% of 1 poisha is 0.25, which rounds down. 50% is 0.5, which rounds up.
    expect(quoteCancellationFee(MODERATE, rental(minutesBeforeStart(2880), tiny)).fee).toBe('0.00');
    expect(quoteCancellationFee(MODERATE, rental(minutesBeforeStart(60), tiny)).fee).toBe('0.01');
  });

  it('gives the same answer whatever order the tiers were written in', () => {
    const reversed = parseCancelPolicy({
      tiers: [
        { under_hours: 24, fee: { type: 'percent', value: 50 } },
        { under_hours: 72, fee: { type: 'percent', value: 25 } },
      ],
      early_return_waiver_percent: 25,
    });

    expect(quoteCancellationFee(reversed, rental(minutesBeforeStart(3000))).fee).toBe('500.00');
    expect(quoteCancellationFee(reversed, rental(minutesBeforeStart(60))).fee).toBe('1000.00');
  });

  it('rejects invalid dates and bad amounts', () => {
    const ok = rental(START);

    expect(() => quoteCancellationFee(MODERATE, { ...ok, cancelledAt: new Date('nope') })).toThrow(
      RangeError,
    );
    expect(() => quoteCancellationFee(MODERATE, { ...ok, rentTotal: '0' })).toThrow(RangeError);
    expect(() => quoteCancellationFee(MODERATE, { ...ok, dailyRate: 'abc' })).toThrow(RangeError);
  });
});

// A 7-day rental at 1,000 a day, 7,000 in total.
const END = new Date('2026-12-27T10:00:00Z');
const hoursBeforeEnd = (hours: number) => new Date(END.getTime() - hours * 3_600_000);
const weekRental = (returnedAt: Date, over: { rentTotal?: string } = {}) => ({
  endAt: END,
  returnedAt,
  dailyRate: '1000.00',
  rentTotal: '7000.00',
  ...over,
});

describe('quoteEarlyReturn', () => {
  it.each([
    ['Flexible waives 50%', FLEXIBLE, '2500.00', '4500.00'],
    ['Moderate waives 25%', MODERATE, '1250.00', '5750.00'],
    ['Strict waives nothing', STRICT, '0.00', '7000.00'],
  ])('%s of 5 unused days', (_name, policy, waived, rentDue) => {
    const quote = quoteEarlyReturn(policy, weekRental(hoursBeforeEnd(120)));

    expect(quote.waived).toBe(waived);
    expect(quote.rentDue).toBe(rentDue);
  });

  it.each<[number, number, string]>([
    [4, 0, '0.00'], // only part of a day is unused
    [24, 1, '500.00'], // exactly 1 full day
    [47, 1, '500.00'], // 1 full day and 23 hours: only the full day counts
    [48, 2, '1000.00'],
    [0, 0, '0.00'], // returned right on time
    [-5, 0, '0.00'], // returned late
  ])('returning %i hours early counts %i unused full days (Flexible)', (hours, days, waived) => {
    const quote = quoteEarlyReturn(FLEXIBLE, weekRental(hoursBeforeEnd(hours)));

    expect(quote.unusedFullDays).toBe(days);
    expect(quote.waived).toBe(waived);
  });

  it('never waives more than the rent total', () => {
    // A cheap weekly price (3,000) with a daily rate of 1,000, returned straight away.
    const quote = quoteEarlyReturn(
      FLEXIBLE,
      weekRental(hoursBeforeEnd(168), { rentTotal: '3000.00' }),
    );

    expect(quote.waived).toBe('3000.00');
    expect(quote.rentDue).toBe('0.00');
  });

  it('reports the unused days and the waiver percent', () => {
    expect(quoteEarlyReturn(MODERATE, weekRental(hoursBeforeEnd(120)))).toEqual({
      unusedFullDays: 5,
      waiverPercent: 25,
      waived: '1250.00',
      rentDue: '5750.00',
    });
  });

  it('rejects invalid dates and bad amounts', () => {
    const ok = weekRental(hoursBeforeEnd(24));

    expect(() => quoteEarlyReturn(FLEXIBLE, { ...ok, returnedAt: new Date('nope') })).toThrow(
      RangeError,
    );
    expect(() => quoteEarlyReturn(FLEXIBLE, { ...ok, rentTotal: '0' })).toThrow(RangeError);
    expect(() => quoteEarlyReturn(FLEXIBLE, { ...ok, dailyRate: 'abc' })).toThrow(RangeError);
  });
});