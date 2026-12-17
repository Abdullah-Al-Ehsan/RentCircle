
import { describe, expect, it } from 'vitest';
import { parseInstant } from './parse-instant.js';

const iso = (value: string) => parseInstant(value).toISOString();

describe('parseInstant: real moments', () => {
  it('reads a time in UTC', () => {
    expect(iso('2026-12-21T10:00:00Z')).toBe('2026-12-21T10:00:00.000Z');
  });

  it('reads a positive offset (Dhaka is +06:00)', () => {
    expect(iso('2026-12-21T16:00:00+06:00')).toBe('2026-12-21T10:00:00.000Z');
  });

  it('reads a negative offset', () => {
    expect(iso('2026-12-21T05:00:00-05:00')).toBe('2026-12-21T10:00:00.000Z');
  });

  it('crosses midnight when the offset needs it', () => {
    expect(iso('2026-12-22T01:30:00+06:00')).toBe('2026-12-21T19:30:00.000Z');
  });

  it('reads a time without seconds', () => {
    expect(iso('2026-12-21T10:00Z')).toBe('2026-12-21T10:00:00.000Z');
  });

  it.each([
    ['2026-12-21T10:00:00.5Z', '2026-12-21T10:00:00.500Z'],
    ['2026-12-21T10:00:00.123456789Z', '2026-12-21T10:00:00.123Z'],
  ])('reads the fraction in %s', (input, expected) => {
    expect(iso(input)).toBe(expected);
  });

  it('accepts 29 February in a leap year', () => {
    expect(iso('2028-02-29T10:00:00Z')).toBe('2028-02-29T10:00:00.000Z');
  });
});

describe('parseInstant: not a real moment', () => {
  it.each([
    ['a day that does not exist (31 February)', '2026-02-31T10:00:00Z'],
    ['29 February in a normal year', '2027-02-29T10:00:00Z'],
    ['month 13', '2026-13-01T10:00:00Z'],
    ['month 0', '2026-00-10T10:00:00Z'],
    ['day 32', '2026-12-32T10:00:00Z'],
    ['day 0', '2026-12-00T10:00:00Z'],
    ['hour 24', '2026-12-21T24:00:00Z'],
    ['minute 60', '2026-12-21T10:60:00Z'],
    ['second 60', '2026-12-21T10:00:60Z'],
    ['an offset of 24 hours', '2026-12-21T10:00:00+24:00'],
    ['an offset of 60 minutes', '2026-12-21T10:00:00+06:60'],
    ['no time zone', '2026-12-21T10:00:00'],
    ['a different format', '21 Dec 2026 10:00'],
    ['an empty string', ''],
    ['a year before 1000', '0099-12-21T10:00:00Z'],
  ])('gives an invalid date for %s', (_label, input) => {
    expect(Number.isNaN(parseInstant(input).getTime())).toBe(true);
  });
});