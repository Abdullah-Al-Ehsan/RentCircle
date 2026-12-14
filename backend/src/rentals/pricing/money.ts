// Money is handled as whole poisha (1 taka = 100 poisha). 
// This is to avoid floating point precision issues.


const AMOUNT = /^(\d+)(?:\.(\d{1,2}))?$/;

// "1000", "1000.5" and "1000.50" are fine. Signs, commas, spaces and 3+ decimals are not.
export function toMinor(amount: string): number {
  const match = AMOUNT.exec(amount);
  if (!match) throw new RangeError(`Not a valid amount: "${amount}"`);

  const minor = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(minor)) throw new RangeError(`Amount is too large: "${amount}"`);
  return minor;
}

// 275000 -> "2750.00". Same format as a Postgres numeric(12,2) value.
export function fromMinor(minor: number): string {
  if (!Number.isSafeInteger(minor) || minor < 0) {
    throw new RangeError(`Not a valid amount in poisha: ${minor}`);
  }
  return `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;
}