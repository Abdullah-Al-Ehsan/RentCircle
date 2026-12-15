import { toMinor } from '../pricing/money.js';

export const MS_PER_HOUR = 3_600_000;
export const MS_PER_DAY = 24 * MS_PER_HOUR;

// An amount in poisha that must be above 0 (rates and totals always are).
export function positiveMinor(label: string, amount: string): number {
  const minor = toMinor(amount);
  if (minor <= 0) throw new RangeError(`${label} must be more than 0`);
  return minor;
}

// Milliseconds since 1970 for a date. An invalid date (NaN) is rejected loudly.
export function timeOf(label: string, date: Date): number {
  const time = date.getTime();
  if (Number.isNaN(time)) throw new RangeError(`${label} is not a valid date`);
  return time;
}