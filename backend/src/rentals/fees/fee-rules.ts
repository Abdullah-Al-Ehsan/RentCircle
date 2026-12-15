import { z } from 'zod';


const twoDecimals = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-9;
const hundredths = (n: number) => Math.round(n * 100);

const percent = z
  .number()
  .min(0)
  .max(100)
  .refine(twoDecimals, { message: 'at most 2 decimals' });

const feeSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('one_day_rent') }),
  z.strictObject({ type: z.literal('percent'), value: percent }),
]);

const tierSchema = z.strictObject({
  under_hours: z.number().positive().max(8760),
  fee: feeSchema,
});

const cancelPolicySchema = z
  .strictObject({
    tiers: z.array(tierSchema).min(1),
    early_return_waiver_percent: percent,
  })
  .refine(
    (policy) => new Set(policy.tiers.map((tier) => tier.under_hours)).size === policy.tiers.length,
    { message: 'tiers must have different under_hours' },
  );

const lateFeeRuleSchema = z.strictObject({
  day_cap_multiplier: z.number().gt(0).max(10).refine(twoDecimals, { message: 'at most 2 decimals' }),
  from_second_day_multiplier: z
    .number()
    .min(1)
    .max(10)
    .refine(twoDecimals, { message: 'at most 2 decimals' }),
});

const graceMinutesSchema = z.number().int().min(0).max(1440);

export interface CancelTier {
  underHours: number;
  fee: { type: 'one_day_rent' } | { type: 'percent'; percent100: number };
}

export interface CancelPolicyRule {
  tiers: CancelTier[];
  earlyReturnWaiverPercent100: number;
}

export interface LateFeeRule {
  dayCapMultiplier100: number;
  fromSecondDayMultiplier100: number;
}

function check<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;

  const problems = result.error.issues.map(
    (issue) => `${issue.path.map(String).join('.') || '(value)'}: ${issue.message}`,
  );
  throw new Error(`Invalid ${label}: ${problems.join('; ')}`);
}

export function parseCancelPolicy(value: unknown, label = 'cancel policy'): CancelPolicyRule {
  const policy = check(cancelPolicySchema, value, label);

  const tiers = policy.tiers
    .map(
      (tier): CancelTier => ({
        underHours: tier.under_hours,
        fee:
          tier.fee.type === 'percent'
            ? { type: 'percent', percent100: hundredths(tier.fee.value) }
            : { type: 'one_day_rent' },
      }),
    )
    .sort((a, b) => a.underHours - b.underHours);

  return { tiers, earlyReturnWaiverPercent100: hundredths(policy.early_return_waiver_percent) };
}

export function parseLateFeeRule(value: unknown, label = 'late fee rule'): LateFeeRule {
  const rule = check(lateFeeRuleSchema, value, label);
  return {
    dayCapMultiplier100: hundredths(rule.day_cap_multiplier),
    fromSecondDayMultiplier100: hundredths(rule.from_second_day_multiplier),
  };
}

export function parseGraceMinutes(value: unknown, label = 'late grace minutes'): number {
  return check(graceMinutesSchema, value, label);
}

// An item's cancel_policy (FLEXIBLE, MODERATE, STRICT) to the key of its row in the settings table.
export function cancelPolicySettingKey(policy: string): string {
  return `cancel_policy_${policy.toLowerCase()}`;
}