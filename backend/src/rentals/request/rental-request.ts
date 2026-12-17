import { ItemStatus, type CancelPolicy } from '../../items/entities/item.entity.js';
import { MS_PER_DAY, MS_PER_HOUR } from '../fees/fee-input.js';
import { parseCancelPolicy, parseGraceMinutes, parseLateFeeRule } from '../fees/fee-rules.js';
import { billableHours, quoteRent, type RentQuote } from '../pricing/rent-pricing.js';



// What is wrong with a request, as a code the API can turn into a status and a message.
export type RentalRequestErrorCode =
  | 'INVALID_DATES'
  | 'START_IN_PAST'
  | 'ITEM_NOT_RENTABLE'
  | 'OWN_ITEM'
  | 'TRUST_TOO_LOW'
  | 'TOO_SHORT'
  | 'TOO_LONG';

// The renter's request is not allowed. A broken setting or item is NOT this error: it is our bug,
// so it throws a plain Error and becomes a 500.
export class RentalRequestError extends Error {
  constructor(
    readonly code: RentalRequestErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'RentalRequestError';
  }
}

// The item as it is now, joined with what its category says about trust.
export interface RequestItem {
  id: string;
  ownerId: string;
  status: ItemStatus;
  priceDay: string | null;
  priceHour: string | null;
  priceWeek: string | null;
  minRentalDays: number;
  maxRentalDays: number;
  deposit: string;
  cancelPolicy: CancelPolicy;
  categoryMinTrust: number;
  categoryEnabled: boolean;
}

export interface RequestRenter {
  id: string;
  trustLevel: number;
}

// The raw setting values, as stored. They are checked here, so a bad value fails loudly.
export interface RequestSettings {
  maxRentalDays: unknown; // max_rental_days
  requestExpiryHours: unknown; // request_expiry_hours
  lateGraceMinutes: unknown; // late_grace_minutes
  lateFeeRule: unknown; // late_fee_rule
  cancelPolicyRule: unknown; // the cancel_policy_* row that matches the item's cancel policy
}

export interface RentalRequestInput {
  item: RequestItem;
  renter: RequestRenter;
  startAt: Date;
  endAt: Date;
  now: Date;
  settings: RequestSettings;
}

// Everything the rentals row needs. The client never sends any of it except the dates.
export interface RentalRequestPlan {
  rental: {
    itemId: string;
    renterId: string;
    ownerId: string;
    startAt: Date;
    endAt: Date;
    dailyRate: string;
    rentTotal: string;
    deposit: string;
    respondBy: Date;
    rules: Record<string, unknown>;
  };
  quote: RentQuote;
}

function wholeNumber(label: string, value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Invalid ${label}: expected a whole number from ${min} to ${max}`);
  }
  return value;
}

function describeLength(ms: number): string {
  if (ms % MS_PER_DAY === 0) {
    const days = ms / MS_PER_DAY;
    return days === 1 ? '1 day' : `${days} days`;
  }
  const hours = ms / MS_PER_HOUR;
  return hours === 1 ? '1 hour' : `${hours} hours`;
}

// The shortest rental: 1 hour if the item has an hourly price, otherwise 1 day.
// An owner raises it with min_rental_days, so only a value above 1 changes anything.
function minimumLengthMs(item: RequestItem): number {
  if (item.minRentalDays > 1) return item.minRentalDays * MS_PER_DAY;
  return item.priceHour !== null ? MS_PER_HOUR : MS_PER_DAY;
}

// Decides if a renter may ask for this item for these dates, and works out everything the
// rental will store: price, deposit, answer deadline, and a copy of the rules that apply.
// It reads no database and does not check the calendar: the service does that.
export function planRentalRequest(input: RentalRequestInput): RentalRequestPlan {
  const { item, renter, startAt, endAt, now, settings } = input;

  // The settings are ours. Check them first, so a broken one always shows up.
  const settingsMaxDays = wholeNumber('max_rental_days', settings.maxRentalDays, 1, 7);
  const expiryHours = wholeNumber('request_expiry_hours', settings.requestExpiryHours, 1, 168);
  const graceMinutes = parseGraceMinutes(settings.lateGraceMinutes, 'late_grace_minutes');
  parseLateFeeRule(settings.lateFeeRule, 'late_fee_rule');
  parseCancelPolicy(settings.cancelPolicyRule, `cancel policy ${item.cancelPolicy}`);

  const start = startAt.getTime();
  const end = endAt.getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) {
    throw new RentalRequestError('INVALID_DATES', 'The end must be after the start');
  }
  if (start <= now.getTime()) {
    throw new RentalRequestError('START_IN_PAST', 'The rental must start in the future');
  }
  if (item.status !== ItemStatus.ACTIVE || !item.categoryEnabled) {
    throw new RentalRequestError('ITEM_NOT_RENTABLE', 'This item cannot be rented right now');
  }
  if (item.ownerId === renter.id) {
    throw new RentalRequestError('OWN_ITEM', 'You cannot rent your own item');
  }
  if (renter.trustLevel < item.categoryMinTrust) {
    throw new RentalRequestError(
      'TRUST_TOO_LOW',
      `This category needs verification level ${item.categoryMinTrust}`,
    );
  }

  const lengthMs = end - start;
  const minMs = minimumLengthMs(item);
  const maxDays = Math.min(item.maxRentalDays, settingsMaxDays);
  const maxMs = maxDays * MS_PER_DAY;
  if (lengthMs < minMs) {
    throw new RentalRequestError(
      'TOO_SHORT',
      `The shortest rental for this item is ${describeLength(minMs)}`,
    );
  }
  if (lengthMs > maxMs) {
    throw new RentalRequestError(
      'TOO_LONG',
      `The longest rental for this item is ${describeLength(maxMs)}`,
    );
  }

  // A live item always has a daily price (the database insists), so this is a data bug.
  if (item.priceDay === null) {
    throw new Error(`Item ${item.id} is ACTIVE but has no daily price`);
  }
  const quote = quoteRent(
    { priceDay: item.priceDay, priceHour: item.priceHour, priceWeek: item.priceWeek },
    billableHours(startAt, endAt),
  );

  // The owner answers within the expiry time, but never after the rental has started.
  const respondBy = new Date(Math.min(now.getTime() + expiryHours * MS_PER_HOUR, start));

  // The rules that apply to THIS rental, copied now, so later setting changes never touch it.
  // The raw setting values are kept (not the parsed ones), so the later steps read them back
  // with the same parsers.
  const rules: Record<string, unknown> = {
    cancel_policy: item.cancelPolicy,
    cancel_policy_rule: structuredClone(settings.cancelPolicyRule),
    late_grace_minutes: graceMinutes,
    late_fee_rule: structuredClone(settings.lateFeeRule),
    request_expiry_hours: expiryHours,
    max_rental_days: maxDays,
    pricing: {
      basis: quote.basis,
      hours: quote.hours,
      full_days: quote.fullDays,
      extra_hours: quote.extraHours,
      price_day: item.priceDay,
      price_hour: item.priceHour,
      price_week: item.priceWeek,
    },
  };

  return {
    rental: {
      itemId: item.id,
      renterId: renter.id,
      ownerId: item.ownerId,
      startAt: new Date(start),
      endAt: new Date(end),
      dailyRate: quote.dailyRate,
      rentTotal: quote.total,
      deposit: item.deposit,
      respondBy,
      rules,
    },
    quote,
  };
}