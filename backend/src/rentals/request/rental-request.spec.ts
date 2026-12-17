import { describe, expect, it } from 'vitest';
import { CancelPolicy, ItemStatus } from '../../items/entities/item.entity.js';
import {
  planRentalRequest,
  RentalRequestError,
  type RentalRequestInput,
  type RequestItem,
  type RequestRenter,
  type RequestSettings,
} from './rental-request.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = new Date('2026-12-20T04:00:00Z');
const START = new Date(NOW.getTime() + 30 * HOUR); // 2026-12-21T10:00:00Z

// The values the settings migration seeds.
const MODERATE = {
  tiers: [
    { under_hours: 72, fee: { type: 'percent', value: 25 } },
    { under_hours: 24, fee: { type: 'percent', value: 50 } },
  ],
  early_return_waiver_percent: 25,
};
const LATE_FEE = { day_cap_multiplier: 1, from_second_day_multiplier: 1.5 };

// The plan's example item: 1,000 a day and 150 an hour, plus a weekly price.
const ITEM: RequestItem = {
  id: 'item-1',
  ownerId: 'owner-1',
  status: ItemStatus.ACTIVE,
  priceDay: '1000.00',
  priceHour: '150.00',
  priceWeek: '5500.00',
  minRentalDays: 1,
  maxRentalDays: 7,
  deposit: '5000.00',
  cancelPolicy: CancelPolicy.MODERATE,
  categoryMinTrust: 0,
  categoryEnabled: true,
};
const RENTER: RequestRenter = { id: 'renter-1', trustLevel: 0 };
const SETTINGS: RequestSettings = {
  maxRentalDays: 7,
  requestExpiryHours: 24,
  lateGraceMinutes: 60,
  lateFeeRule: LATE_FEE,
  cancelPolicyRule: MODERATE,
};

interface Over {
  item?: Partial<RequestItem>;
  renter?: Partial<RequestRenter>;
  settings?: Partial<RequestSettings>;
  startAt?: Date;
  endAt?: Date;
  lengthMs?: number; // used when endAt is not given; 5 hours by default
}

function build(over: Over = {}): RentalRequestInput {
  const startAt = over.startAt ?? START;
  return {
    item: { ...ITEM, ...over.item },
    renter: { ...RENTER, ...over.renter },
    settings: { ...SETTINGS, ...over.settings },
    startAt,
    endAt: over.endAt ?? new Date(startAt.getTime() + (over.lengthMs ?? 5 * HOUR)),
    now: NOW,
  };
}

const plan = (over?: Over) => planRentalRequest(build(over));

// The error code of a refused request, or null if it was accepted.
function codeOf(over?: Over): string | null {
  try {
    plan(over);
  } catch (error) {
    if (error instanceof RentalRequestError) return error.code;
    throw error;
  }
  return null;
}

describe('planRentalRequest: price and what is stored', () => {
  it('prices 5 hours at 750 (the plan example)', () => {
    const { rental, quote } = plan({ lengthMs: 5 * HOUR });
    expect(rental.rentTotal).toBe('750.00');
    expect(rental.dailyRate).toBe('1000.00');
    expect(quote.hours).toBe(5);
  });

  it('prices 2 days 5 hours at 2,750 (the plan example)', () => {
    expect(plan({ lengthMs: 53 * HOUR }).rental.rentTotal).toBe('2750.00');
  });

  it('bills a part hour as a whole hour: 5 h 30 min costs 6 hours', () => {
    expect(plan({ lengthMs: 5.5 * HOUR }).rental.rentTotal).toBe('900.00');
  });

  it('uses the weekly price for exactly 7 days', () => {
    const { rental, quote } = plan({ lengthMs: 7 * DAY });
    expect(rental.rentTotal).toBe('5500.00');
    expect(quote.basis).toBe('WEEKLY_PRICE');
  });

  it('takes the ids from the item and the renter, and copies the deposit', () => {
    const { rental } = plan();
    expect(rental).toMatchObject({
      itemId: 'item-1',
      renterId: 'renter-1',
      ownerId: 'owner-1',
      deposit: '5000.00',
    });
    expect(rental.startAt).toEqual(START);
    expect(rental.endAt).toEqual(new Date(START.getTime() + 5 * HOUR));
  });

  it('copies the rules that apply, with the raw setting values', () => {
    expect(plan().rental.rules).toEqual({
      cancel_policy: 'MODERATE',
      cancel_policy_rule: MODERATE,
      late_grace_minutes: 60,
      late_fee_rule: LATE_FEE,
      request_expiry_hours: 24,
      max_rental_days: 7,
      pricing: {
        basis: 'DAILY_AND_HOURLY',
        hours: 5,
        full_days: 0,
        extra_hours: 5,
        price_day: '1000.00',
        price_hour: '150.00',
        price_week: '5500.00',
      },
    });
  });

  it('keeps copies, so changing a setting object later cannot change the rental', () => {
    const { rental } = plan();
    expect(rental.rules.late_fee_rule).not.toBe(LATE_FEE);
    expect(rental.rules.cancel_policy_rule).not.toBe(MODERATE);
  });

  it('records the lower of the item maximum and the setting maximum', () => {
    expect(plan({ item: { maxRentalDays: 3 } }).rental.rules.max_rental_days).toBe(3);
  });

  it('gives the owner 24 hours to answer', () => {
    expect(plan().rental.respondBy.toISOString()).toBe('2026-12-21T04:00:00.000Z');
  });

  it('uses the expiry hours from the settings', () => {
    const { rental } = plan({ settings: { requestExpiryHours: 12 } });
    expect(rental.respondBy.toISOString()).toBe('2026-12-20T16:00:00.000Z');
  });

  it('never lets the owner answer after the rental has started', () => {
    const startAt = new Date(NOW.getTime() + 3 * HOUR);
    expect(plan({ startAt }).rental.respondBy).toEqual(startAt);
  });
});

describe('planRentalRequest: length', () => {
  it('accepts exactly 1 hour when the item has an hourly price', () => {
    expect(plan({ lengthMs: HOUR }).rental.rentTotal).toBe('150.00');
  });

  it('refuses less than 1 hour when the item has an hourly price', () => {
    expect(codeOf({ lengthMs: 59 * 60_000 })).toBe('TOO_SHORT');
  });

  it('refuses less than a day when the item has no hourly price', () => {
    expect(codeOf({ item: { priceHour: null }, lengthMs: 23 * HOUR })).toBe('TOO_SHORT');
  });

  it('accepts exactly 1 day when the item has no hourly price', () => {
    const { rental } = plan({ item: { priceHour: null }, lengthMs: DAY });
    expect(rental.rentTotal).toBe('1000.00');
  });

  it('lets min_rental_days raise the minimum: 2 days is too short for 3', () => {
    expect(codeOf({ item: { minRentalDays: 3 }, lengthMs: 2 * DAY })).toBe('TOO_SHORT');
  });

  it('accepts exactly the min_rental_days', () => {
    const { rental } = plan({ item: { minRentalDays: 3 }, lengthMs: 3 * DAY });
    expect(rental.rentTotal).toBe('3000.00');
  });

  it('refuses a rental longer than the item maximum', () => {
    expect(codeOf({ item: { maxRentalDays: 3 }, lengthMs: 3 * DAY + 60_000 })).toBe('TOO_LONG');
  });

  it('accepts exactly the item maximum', () => {
    expect(codeOf({ item: { maxRentalDays: 3 }, lengthMs: 3 * DAY })).toBeNull();
  });

  it('refuses more than 7 days', () => {
    expect(codeOf({ lengthMs: 7 * DAY + HOUR })).toBe('TOO_LONG');
  });

  it('refuses more than the maximum in the settings', () => {
    expect(codeOf({ settings: { maxRentalDays: 5 }, lengthMs: 6 * DAY })).toBe('TOO_LONG');
  });
});

describe('planRentalRequest: who and what', () => {
  it.each([
    ['the end is before the start', { endAt: new Date(START.getTime() - HOUR) }],
    ['the end is the start', { endAt: START }],
    ['a date is not valid', { startAt: new Date('nope') }],
  ] as [string, Over][])('refuses when %s', (_label, over) => {
    expect(codeOf(over)).toBe('INVALID_DATES');
  });

  it.each([
    ['before now', new Date(NOW.getTime() - HOUR)],
    ['exactly now', NOW],
  ])('refuses a start %s', (_label, startAt) => {
    expect(codeOf({ startAt })).toBe('START_IN_PAST');
  });

  it.each([
    ItemStatus.DRAFT,
    ItemStatus.PENDING,
    ItemStatus.PAUSED,
    ItemStatus.REJECTED,
    ItemStatus.ARCHIVED,
  ])('refuses an item that is %s', (status) => {
    expect(codeOf({ item: { status } })).toBe('ITEM_NOT_RENTABLE');
  });

  it('refuses an item whose category is switched off', () => {
    expect(codeOf({ item: { categoryEnabled: false } })).toBe('ITEM_NOT_RENTABLE');
  });

  it('refuses a renter who owns the item', () => {
    expect(codeOf({ renter: { id: 'owner-1' } })).toBe('OWN_ITEM');
  });

  it('refuses a renter below the category trust level', () => {
    expect(codeOf({ item: { categoryMinTrust: 2 }, renter: { trustLevel: 1 } })).toBe(
      'TRUST_TOO_LOW',
    );
  });

  it('accepts a renter at the category trust level', () => {
    expect(codeOf({ item: { categoryMinTrust: 2 }, renter: { trustLevel: 2 } })).toBeNull();
  });

  it('reports the owner problem before the trust and length problems', () => {
    const over = {
      renter: { id: 'owner-1', trustLevel: 0 },
      item: { categoryMinTrust: 2 },
      lengthMs: 60_000,
    };
    expect(codeOf(over)).toBe('OWN_ITEM');
  });

  it('gives the error a code and a readable message', () => {
    expect(() => plan({ lengthMs: 60_000 })).toThrow(RentalRequestError);
    expect(() => plan({ lengthMs: 60_000 })).toThrow('The shortest rental for this item is 1 hour');
  });
});

describe('planRentalRequest: our own bad data is not the renter fault', () => {
  it.each([
    ['max_rental_days of 8', { maxRentalDays: 8 }],
    ['max_rental_days of 0', { maxRentalDays: 0 }],
    ['max_rental_days as text', { maxRentalDays: '7' }],
    ['request_expiry_hours of 0', { requestExpiryHours: 0 }],
    ['request_expiry_hours with decimals', { requestExpiryHours: 1.5 }],
    ['a negative late grace', { lateGraceMinutes: -1 }],
    ['an empty late fee rule', { lateFeeRule: {} }],
    ['an empty cancel policy', { cancelPolicyRule: {} }],
  ] as [string, Partial<RequestSettings>][])('throws on %s', (_label, settings) => {
    expect(() => plan({ settings })).toThrow(/Invalid/);
  });

  it('throws a plain Error, not a request error, for a bad setting', () => {
    let caught: unknown;
    try {
      plan({ settings: { maxRentalDays: 99 } });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(RentalRequestError);
  });

  it('throws when a live item has no daily price', () => {
    expect(() => plan({ item: { priceDay: null } })).toThrow(/no daily price/);
  });
});