import { fromMinor, mulDivRound } from '../pricing/money.js';
import { MS_PER_HOUR, positiveMinor, timeOf } from './fee-input.js';
import type { LateFeeRule } from './fee-rules.js';

export interface LateFeeInput {
  endAt: Date;
  // The moment to price: now while the item is still out, or returned_at once it is back.
  asOf: Date;
  // rentals.daily_rate, a string like "1000.00"
  dailyRate: string;
  // The late_grace_minutes setting
  graceMinutes: number;
}

export interface LateFeeDay {
  day: number;
  // Late hours in this 24-hour block (1 to 24)
  hours: number;
  multiplier: number;
  fee: string;
}

export interface LateFeeQuote {
  // Late hours counted after the grace period, a part hour rounded up.
  lateHours: number;
  // One entry per late day, because the plan saves one charge per day.
  days: LateFeeDay[];
  total: string;
}

// Charging starts when the grace period ends. Each started late hour costs the daily rate / 24.
// A 24-hour block of lateness costs at most day_cap_multiplier daily rates. From the second
// block on, the fee of that block is multiplied by from_second_day_multiplier.
export function quoteLateFee(rule: LateFeeRule, input: LateFeeInput): LateFeeQuote {
  if (!Number.isInteger(input.graceMinutes) || input.graceMinutes < 0) {
    throw new RangeError('graceMinutes must be a whole number, 0 or more');
  }
  const daily = positiveMinor('dailyRate', input.dailyRate);
  const lateMs =
    timeOf('asOf', input.asOf) - (timeOf('endAt', input.endAt) + input.graceMinutes * 60_000);

  if (lateMs <= 0) return { lateHours: 0, days: [], total: fromMinor(0) };

  const lateHours = Math.ceil(lateMs / MS_PER_HOUR);
  const days: LateFeeDay[] = [];
  let total = 0;

  for (let day = 1, remaining = lateHours; remaining > 0; day++, remaining -= 24) {
    const hours = Math.min(24, remaining);
    const multiplier100 = day === 1 ? 100 : rule.fromSecondDayMultiplier100;

    // The cap is the same as limiting the block to (24 x cap) billed hours. In hundredths of an hour.
    const billedHours100 = Math.min(hours * 100, rule.dayCapMultiplier100 * 24);

    // multiplier x daily rate x billed hours / 24, with every factor kept in hundredths.
    const fee = mulDivRound([multiplier100, daily, billedHours100], 240_000);

    days.push({ day, hours, multiplier: multiplier100 / 100, fee: fromMinor(fee) });
    total += fee;
  }

  return { lateHours, days, total: fromMinor(total) };
}