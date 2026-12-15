import type { INestApplication } from '@nestjs/common';
import { CancelPolicy } from '../src/items/entities/item.entity.js';
import { quoteCancellationFee } from '../src/rentals/fees/cancellation.js';
import {
  cancelPolicySettingKey,
  parseCancelPolicy,
  parseGraceMinutes,
  parseLateFeeRule,
} from '../src/rentals/fees/fee-rules.js';
import { quoteLateFee } from '../src/rentals/fees/late-fee.js';
import { SettingsService } from '../src/settings/settings.service.js';
import { createTestApp } from './helpers/test-app.js';


describe('Fee rules from the settings table (e2e)', () => {
  let app: INestApplication;

  const settings = () => app.get(SettingsService);

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  it('parses the seeded setting of every item cancel policy', async () => {
    for (const policy of Object.values(CancelPolicy)) {
      const key = cancelPolicySettingKey(policy);
      const raw = await settings().get(key);

      expect(() => parseCancelPolicy(raw, key)).not.toThrow();
    }
  });

  it('gives the cancellation fees of the plan from the seeded Moderate policy', async () => {
    const policy = parseCancelPolicy(
      await settings().get(cancelPolicySettingKey(CancelPolicy.MODERATE)),
    );
    const startAt = new Date('2026-12-20T10:00:00Z');
    const feeFor = (hoursBefore: number) =>
      quoteCancellationFee(policy, {
        startAt,
        cancelledAt: new Date(startAt.getTime() - hoursBefore * 3_600_000),
        dailyRate: '1000.00',
        rentTotal: '2000.00',
      }).fee;

    expect(feeFor(100)).toBe('0.00');
    expect(feeFor(50)).toBe('500.00');
    expect(feeFor(10)).toBe('1000.00');
  });

  it('gives the late fee of the plan from the seeded rule and grace period', async () => {
    const rule = parseLateFeeRule(await settings().get('late_fee_rule'));
    const graceMinutes = parseGraceMinutes(await settings().get('late_grace_minutes'));
    const endAt = new Date('2026-12-22T10:00:00Z');

    const quote = quoteLateFee(rule, {
      endAt,
      asOf: new Date(endAt.getTime() + 26 * 3_600_000),
      dailyRate: '2400.00',
      graceMinutes,
    });

    expect(graceMinutes).toBe(60);
    expect(quote.total).toBe('2550.00');
  });
});