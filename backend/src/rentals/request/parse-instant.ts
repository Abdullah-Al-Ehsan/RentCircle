// 2026-12-21T10:00:00Z, 2026-12-21T16:00:00+06:00, with or without seconds and fractions.
const ISO =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(?:Z|([+-])(\d{2}):(\d{2}))$/;

const invalid = () => new Date(Number.NaN);

// Turns an ISO 8601 date and time with a time zone into a Date, and returns an invalid Date
// (getTime() is NaN) for anything that is not a real moment. This is stricter than new Date():
// JavaScript quietly turns 2026-02-31 into 3 March, and a renter must never get a date they
// did not type.
export function parseInstant(value: string): Date {
  const match = ISO.exec(value);
  if (!match) return invalid();

  const [, y, mo, d, h, mi, s, fraction, sign, offsetHours, offsetMinutes] = match;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  const hour = Number(h);
  const minute = Number(mi);
  const second = Number(s ?? '0');
  const offset = Number(offsetHours ?? '0') * 60 + Number(offsetMinutes ?? '0');

  if (year < 1000 || month < 1 || month > 12 || day < 1) return invalid();
  if (hour > 23 || minute > 59 || second > 59) return invalid();
  if (Number(offsetHours ?? '0') > 23 || Number(offsetMinutes ?? '0') > 59) return invalid();

  // A day that does not exist in that month moves to the next month, so it will not match.
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day) return invalid();

  const ms = Number((fraction ?? '').padEnd(3, '0').slice(0, 3));
  const utc = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  return new Date(utc - (sign === '-' ? -offset : offset) * 60_000);
}