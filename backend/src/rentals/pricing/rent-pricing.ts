
import { fromMinor, toMinor } from './money.js';

const HOURS_PER_DAY = 24;
const HOURS_PER_WEEK = 168;
const MS_PER_HOUR = 3_600_000;

// Prices as Postgres returns numeric(12,2), for example "1000.00". Hourly and weekly are optional.
export interface ItemPrices {
  priceDay: string;
  priceHour?: string | null;
  priceWeek?: string | null;
}

export interface RentQuote {
  hours: number;
  fullDays: number;
  extraHours: number;
  basis: 'WEEKLY_PRICE' | 'DAILY_AND_HOURLY';
  daysCharge: string;
  extraCharge: string;
  total: string;
  dailyRate: string;
}

const isSet = (value: string | null | undefined): value is string =>
  value !== null && value !== undefined;

function positiveMinor(label: string, amount: string): number {
  const minor = toMinor(amount);
  if (minor <= 0) throw new RangeError(`${label} must be more than 0`);
  return minor;
}



export function quoteRent(prices: ItemPrices, hours: number): RentQuote {
  if (!Number.isInteger(hours) || hours < 1) {
    throw new RangeError('hours must be a whole number of at least 1');
  }
  const day = positiveMinor('priceDay', prices.priceDay);
  const hour = isSet(prices.priceHour) ? positiveMinor('priceHour', prices.priceHour) : null;
  const week = isSet(prices.priceWeek) ? positiveMinor('priceWeek', prices.priceWeek) : null;

  // Exactly 7 days with a weekly price: the owner's weekly price, as set.
  if (hours === HOURS_PER_WEEK && week !== null) {
    return {
      hours,
      fullDays: HOURS_PER_WEEK / HOURS_PER_DAY,
      extraHours: 0,
      basis: 'WEEKLY_PRICE',
      daysCharge: fromMinor(week),
      extraCharge: fromMinor(0),
      total: fromMinor(week),
      dailyRate: fromMinor(day),
    };
  }

  const fullDays = Math.floor(hours / HOURS_PER_DAY);
  const extraHours = hours % HOURS_PER_DAY;
  const daysCharge = fullDays * day;

  // Leftover hours cost the lower of (hours x hourly price) and one full day.
  // With no hourly price, any leftover part of a day costs one more full day.
  let extraCharge = 0;
  if (extraHours > 0) {
    extraCharge = hour === null ? day : Math.min(extraHours * hour, day);
  }

  const total = daysCharge + extraCharge;
  if (!Number.isSafeInteger(total)) throw new RangeError('Amount is too large');

  return {
    hours,
    fullDays,
    extraHours,
    basis: 'DAILY_AND_HOURLY',
    daysCharge: fromMinor(daysCharge),
    extraCharge: fromMinor(extraCharge),
    total: fromMinor(total),
    dailyRate: fromMinor(day),
  };
}

// Billing is in whole hours. A part hour is rounded up, so 5 h 1 min is billed as 6 hours.
export function billableHours(startAt: Date, endAt: Date): number {
  const ms = endAt.getTime() - startAt.getTime();


  if (!(ms > 0)) throw new RangeError('The end must be after the start');
  return Math.ceil(ms / MS_PER_HOUR);

  
}