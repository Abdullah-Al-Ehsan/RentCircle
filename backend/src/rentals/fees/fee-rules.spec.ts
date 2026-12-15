import { describe, expect, it } from 'vitest';
import {
  cancelPolicySettingKey,
  parseCancelPolicy,
  parseGraceMinutes,
  parseLateFeeRule,
} from './fee-rules.js';

// The values the settings migration seeds.
const FLEXIBLE = {
  tiers: [{ under_hours: 24, fee: { type: 'one_day_rent' } }],
  early_return_waiver_percent: 50,
};
const MODERATE = {
  tiers: [
    { under_hours: 72, fee: { type: 'percent', value: 25 } },
    { under_hours: 24, fee: { type: 'percent', value: 50 } },
  ],
  early_return_waiver_percent: 25,
};
const STRICT = {
  tiers: [
    { under_hours: 168, fee: { type: 'percent', value: 50 } },
    { under_hours: 48, fee: { type: 'percent', value: 100 } },
  ],
  early_return_waiver_percent: 0,
};
const percentTier = (underHours: number, value: number) => ({
  under_hours: underHours,
  fee: { type: 'percent', value },
});

describe('parseCancelPolicy', () => {
  it('parses the three seeded policies', () => {
    expect(parseCancelPolicy(FLEXIBLE)).toEqual({
      tiers: [{ underHours: 24, fee: { type: 'one_day_rent' } }],
      earlyReturnWaiverPercent100: 5000,
    });
    expect(parseCancelPolicy(MODERATE)).toEqual({
      tiers: [
        { underHours: 24, fee: { type: 'percent', percent100: 5000 } },
        { underHours: 72, fee: { type: 'percent', percent100: 2500 } },
      ],
      earlyReturnWaiverPercent100: 2500,
    });
    expect(parseCancelPolicy(STRICT)).toEqual({
      tiers: [
        { underHours: 48, fee: { type: 'percent', percent100: 10000 } },
        { underHours: 168, fee: { type: 'percent', percent100: 5000 } },
      ],
      earlyReturnWaiverPercent100: 0,
    });
  });

  it('sorts the tiers from the shortest window to the longest', () => {
    const policy = parseCancelPolicy({
      tiers: [percentTier(72, 10), percentTier(24, 30), percentTier(48, 20)],
      early_return_waiver_percent: 0,
    });

    expect(policy.tiers.map((tier) => tier.underHours)).toEqual([24, 48, 72]);
  });

  it('keeps decimal percentages as hundredths', () => {
    const policy = parseCancelPolicy({
      tiers: [percentTier(24, 12.5)],
      early_return_waiver_percent: 7.25,
    });

    expect(policy.tiers[0].fee).toEqual({ type: 'percent', percent100: 1250 });
    expect(policy.earlyReturnWaiverPercent100).toBe(725);
  });

  it('rejects a value that is not an object', () => {
    for (const bad of [null, undefined, 'x', 5, []]) {
      expect(() => parseCancelPolicy(bad)).toThrow('Invalid cancel policy');
    }
  });

  it('rejects unknown fields at every level', () => {
    expect(() => parseCancelPolicy({ ...FLEXIBLE, extra: 1 })).toThrow('Invalid');
    expect(() =>
      parseCancelPolicy({
        tiers: [{ under_hours: 24, extra: 1, fee: { type: 'one_day_rent' } }],
        early_return_waiver_percent: 0,
      }),
    ).toThrow('Invalid');
    expect(() =>
      parseCancelPolicy({
        tiers: [{ under_hours: 24, fee: { type: 'one_day_rent', extra: true } }],
        early_return_waiver_percent: 0,
      }),
    ).toThrow('Invalid');
  });

  it('rejects a missing or empty tiers list', () => {
    expect(() => parseCancelPolicy({ tiers: [], early_return_waiver_percent: 0 })).toThrow(
      'Invalid',
    );
    expect(() => parseCancelPolicy({ early_return_waiver_percent: 0 })).toThrow('Invalid');
  });

  it('rejects two tiers with the same under_hours', () => {
    expect(() =>
      parseCancelPolicy({
        tiers: [percentTier(24, 10), percentTier(24, 20)],
        early_return_waiver_percent: 0,
      }),
    ).toThrow('tiers must have different under_hours');
  });

  it('rejects a percent outside 0 to 100 or with more than 2 decimals', () => {
    for (const value of [101, -1, 12.345]) {
      expect(() =>
        parseCancelPolicy({ tiers: [percentTier(24, value)], early_return_waiver_percent: 0 }),
      ).toThrow('Invalid');
    }
    for (const waiver of [100.5, -5, 12.345]) {
      expect(() =>
        parseCancelPolicy({ tiers: [percentTier(24, 10)], early_return_waiver_percent: waiver }),
      ).toThrow('Invalid');
    }
  });

  it('rejects an unknown fee type and a percent fee with no value', () => {
    expect(() =>
      parseCancelPolicy({
        tiers: [{ under_hours: 24, fee: { type: 'flat', value: 5 } }],
        early_return_waiver_percent: 0,
      }),
    ).toThrow('Invalid');
    expect(() =>
      parseCancelPolicy({
        tiers: [{ under_hours: 24, fee: { type: 'percent' } }],
        early_return_waiver_percent: 0,
      }),
    ).toThrow('Invalid');
  });

  it('rejects an under_hours that is zero, negative or longer than a year', () => {
    for (const hours of [0, -1, 8761]) {
      expect(() =>
        parseCancelPolicy({ tiers: [percentTier(hours, 10)], early_return_waiver_percent: 0 }),
      ).toThrow('Invalid');
    }
  });

  it('names the setting and the problem in the error', () => {
    expect(() =>
      parseCancelPolicy({ tiers: [], early_return_waiver_percent: 0 }, 'cancel_policy_moderate'),
    ).toThrow(/Invalid cancel_policy_moderate: tiers: /);
  });
});

describe('parseLateFeeRule', () => {
  it('parses the seeded rule into hundredths', () => {
    expect(parseLateFeeRule({ day_cap_multiplier: 1, from_second_day_multiplier: 1.5 })).toEqual({
      dayCapMultiplier100: 100,
      fromSecondDayMultiplier100: 150,
    });
  });

  it('rejects a day cap of 0 or less, above 10, or with more than 2 decimals', () => {
    for (const cap of [0, -1, 10.5, 0.555]) {
      expect(() =>
        parseLateFeeRule({ day_cap_multiplier: cap, from_second_day_multiplier: 1.5 }),
      ).toThrow('Invalid late fee rule');
    }
  });

  it('rejects a second-day multiplier below 1, above 10, or with more than 2 decimals', () => {
    for (const multiplier of [0.99, 10.01, 1.555]) {
      expect(() =>
        parseLateFeeRule({ day_cap_multiplier: 1, from_second_day_multiplier: multiplier }),
      ).toThrow('Invalid late fee rule');
    }
  });

  it('rejects missing and unknown fields', () => {
    expect(() => parseLateFeeRule({ day_cap_multiplier: 1 })).toThrow('Invalid');
    expect(() => parseLateFeeRule({})).toThrow('Invalid');
    expect(() =>
      parseLateFeeRule({ day_cap_multiplier: 1, from_second_day_multiplier: 1.5, extra: 1 }),
    ).toThrow('Invalid');
  });
});

describe('parseGraceMinutes', () => {
  it('accepts whole minutes from 0 to 1440', () => {
    for (const minutes of [0, 60, 1440]) {
      expect(parseGraceMinutes(minutes)).toBe(minutes);
    }
  });

  it('rejects anything else', () => {
    for (const bad of [-1, 1.5, '60', null, 1441, Number.NaN]) {
      expect(() => parseGraceMinutes(bad)).toThrow('Invalid late grace minutes');
    }
  });
});

describe('cancelPolicySettingKey', () => {
  it('maps each item policy to its setting key', () => {
    expect(cancelPolicySettingKey('FLEXIBLE')).toBe('cancel_policy_flexible');
    expect(cancelPolicySettingKey('MODERATE')).toBe('cancel_policy_moderate');
    expect(cancelPolicySettingKey('STRICT')).toBe('cancel_policy_strict');
  });
});