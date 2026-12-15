import { fromMinor, mulDivRound } from '../pricing/money.js';
import { MS_PER_DAY, MS_PER_HOUR, positiveMinor, timeOf } from './fee-input.js';
import type { CancelPolicyRule } from './fee-rules.js';

export interface CancellationInput {
  startAt: Date;
  cancelledAt: Date;
  dailyRate: string;
  rentTotal: string;
}

export interface CancellationQuote {
  fee: string;
  hoursBeforeStart: number;
  tierUnderHours: number | null;
}

// The renter cancels. A tier applies when the time before the start is below its under_hours,
// and the shortest matching window wins. Earlier than every window is free.
export function quoteCancellationFee(
  policy: CancelPolicyRule,
  input: CancellationInput,
): CancellationQuote {
  const daily = positiveMinor('dailyRate', input.dailyRate);
  const total = positiveMinor('rentTotal', input.rentTotal);
  const msBefore = timeOf('startAt', input.startAt) - timeOf('cancelledAt', input.cancelledAt);

  // The tiers are sorted from the shortest window to the longest, so the first match is the shortest.
  const tier = policy.tiers.find((candidate) => msBefore < candidate.underHours * MS_PER_HOUR);

  let fee = 0;
  if (tier) {
    fee =
      tier.fee.type === 'one_day_rent'
        ? Math.min(daily, total) // one day of rent, never more than the rent total
        : mulDivRound([total, tier.fee.percent100], 10_000);
  }

  return {
    fee: fromMinor(fee),
    hoursBeforeStart: msBefore / MS_PER_HOUR,
    tierUnderHours: tier?.underHours ?? null,
  };
}

export interface EarlyReturnInput {
  endAt: Date;
  returnedAt: Date;
  dailyRate: string;
  rentTotal: string;
}

export interface EarlyReturnQuote {
  unusedFullDays: number;
  waiverPercent: number;
  waived: string;
  rentDue: string;
}


export function quoteEarlyReturn(
  policy: CancelPolicyRule,
  input: EarlyReturnInput,
): EarlyReturnQuote {
  const daily = positiveMinor('dailyRate', input.dailyRate);
  const total = positiveMinor('rentTotal', input.rentTotal);
  const unusedMs = timeOf('endAt', input.endAt) - timeOf('returnedAt', input.returnedAt);

  const unusedFullDays = unusedMs > 0 ? Math.floor(unusedMs / MS_PER_DAY) : 0;
  const waived = Math.min(
    mulDivRound([unusedFullDays, daily, policy.earlyReturnWaiverPercent100], 10_000),
    total,
  );

  return {
    unusedFullDays,
    waiverPercent: policy.earlyReturnWaiverPercent100 / 100,
    waived: fromMinor(waived),
    rentDue: fromMinor(total - waived),
  };
}