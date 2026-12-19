import { describe, expect, it } from 'vitest';
import { RentalStatus } from '../entities/rental.entity.js';
import { planCancellation, type CancellationPlanInput } from './plan-cancellation.js';

const HOUR = 3_600_000;
const NOW = new Date('2026-12-20T04:00:00Z');
const hoursFromNow = (hours: number) => new Date(NOW.getTime() + hours * HOUR);

// The values the settings migration seeds, as saved inside a rental.
const POLICIES = {
  FLEXIBLE: {
    tiers: [{ under_hours: 24, fee: { type: 'one_day_rent' } }],
    early_return_waiver_percent: 50,
  },
  MODERATE: {
    tiers: [
      { under_hours: 72, fee: { type: 'percent', value: 25 } },
      { under_hours: 24, fee: { type: 'percent', value: 50 } },
    ],
    early_return_waiver_percent: 25,
  },
  STRICT: {
    tiers: [
      { under_hours: 168, fee: { type: 'percent', value: 50 } },
      { under_hours: 48, fee: { type: 'percent', value: 100 } },
    ],
    early_return_waiver_percent: 0,
  },
};

// A 3-day rental at 1,000 a day (3,000 in all), starting `startInHours` from now.
function input(over: {
  actor?: CancellationPlanInput['actor'];
  status?: RentalStatus;
  startInHours?: number;
  policy?: keyof typeof POLICIES;
  rentTotal?: string;
  rules?: Record<string, unknown>;
}): CancellationPlanInput {
  return {
    actor: over.actor ?? 'RENTER',
    now: NOW,
    rental: {
      status: over.status ?? RentalStatus.ACCEPTED,
      startAt: hoursFromNow(over.startInHours ?? 100),
      dailyRate: '1000.00',
      rentTotal: over.rentTotal ?? '3000.00',
      rules: over.rules ?? {
        cancel_policy: over.policy ?? 'MODERATE',
        cancel_policy_rule: POLICIES[over.policy ?? 'MODERATE'],
      },
    },
  };
}

const feeOf = (over: Parameters<typeof input>[0]) => planCancellation(input(over)).fee;

describe('planCancellation: the renter cancels an accepted rental (moderate)', () => {
  it.each([
    ['more than 72 hours before the start', 100, '0.00'],
    ['exactly 72 hours before the start', 72, '0.00'],
    ['between 72 and 24 hours before', 48, '750.00'],
    ['exactly 24 hours before', 24, '750.00'],
    ['less than 24 hours before', 10, '1500.00'],
    ['after the start (a no-show)', -2, '1500.00'],
  ])('%s costs %s', (_label, startInHours, fee) => {
    expect(feeOf({ startInHours })).toBe(fee);
  });

  it('charges the fee to the renter, and no strike', () => {
    expect(planCancellation(input({ startInHours: 48 }))).toEqual({
      fee: '750.00',
      chargesFee: true,
      strike: false,
      hoursBeforeStart: 48,
    });
  });

  it('charges nothing when it is free', () => {
    expect(planCancellation(input({ startInHours: 100 }))).toEqual({
      fee: '0.00',
      chargesFee: false,
      strike: false,
      hoursBeforeStart: 100,
    });
  });
});

describe('planCancellation: the other policies', () => {
  it.each([
    ['free 30 hours before', 30, '0.00'],
    ['one day of rent under 24 hours', 10, '1000.00'],
  ])('flexible: %s', (_label, startInHours, fee) => {
    expect(feeOf({ policy: 'FLEXIBLE', startInHours })).toBe(fee);
  });

  it('flexible: one day of rent is never more than the rent total', () => {
    expect(feeOf({ policy: 'FLEXIBLE', startInHours: 10, rentTotal: '750.00' })).toBe('750.00');
  });

  it.each([
    ['free 10 days before', 240, '0.00'],
    ['50 percent 5 days before', 120, '1500.00'],
    ['100 percent 1 day before', 24, '3000.00'],
  ])('strict: %s', (_label, startInHours, fee) => {
    expect(feeOf({ policy: 'STRICT', startInHours })).toBe(fee);
  });
});

describe('planCancellation: nobody else owes a fee', () => {
  it('is free when the renter withdraws a request nobody accepted, even an hour before', () => {
    expect(planCancellation(input({ status: RentalStatus.REQUESTED, startInHours: 1 }))).toEqual({
      fee: '0.00',
      chargesFee: false,
      strike: false,
      hoursBeforeStart: null,
    });
  });

  it('does not even read the rules for a request nobody accepted', () => {
    expect(() =>
      planCancellation(input({ status: RentalStatus.REQUESTED, rules: {} })),
    ).not.toThrow();
  });

  it('is free for the owner, but counts as a strike', () => {
    expect(planCancellation(input({ actor: 'OWNER', startInHours: 1 }))).toEqual({
      fee: '0.00',
      chargesFee: false,
      strike: true,
      hoursBeforeStart: null,
    });
  });

  it('is free for an admin, with no strike', () => {
    expect(planCancellation(input({ actor: 'ADMIN', startInHours: 1 }))).toEqual({
      fee: '0.00',
      chargesFee: false,
      strike: false,
      hoursBeforeStart: null,
    });
  });
});

describe('planCancellation: our own bad data', () => {
  it('throws when the policy saved in the rental is not valid', () => {
    expect(() => planCancellation(input({ rules: {} }))).toThrow(/Invalid cancel policy/);
  });
});