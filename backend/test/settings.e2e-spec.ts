import type { INestApplication } from '@nestjs/common';
import { DataSource, type QueryRunner } from 'typeorm';
import { SettingsService } from '../src/settings/settings.service.js';
import { createTestApp, resetState, type SentEmail } from './helpers/test-app.js';

const EXPECTED_KEYS = [
  'cancel_policy_flexible',
  'cancel_policy_moderate',
  'cancel_policy_strict',
  'late_fee_rule',
  'late_grace_minutes',
  'max_rental_days',
  'reminder_hours_before_return',
  'request_expiry_hours',
];

describe('Settings table (e2e)', () => {
  let app: INestApplication;
  let sent: SentEmail[];

  const db = () => app.get(DataSource);
  const settings = () => app.get(SettingsService);

  // Runs work inside a transaction that is always rolled back,
  // so a test can poke at the seeded settings without changing them.
  async function rolledBack<T>(work: (qr: QueryRunner) => Promise<T>): Promise<T> {
    const qr = db().createQueryRunner();
    await qr.connect();
    await qr.startTransaction();
    try {
      return await work(qr);
    } finally {
      await qr.rollbackTransaction();
      await qr.release();
    }
  }
  const setMaxDays = (json: string) =>
    rolledBack((qr) =>
      qr.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'max_rental_days'`, [json]),
    );
  const insertSetting = (key: string, json: string) =>
    rolledBack((qr) =>
      qr.query(`INSERT INTO settings (key, value, description) VALUES ($1, $2::jsonb, 'test')`, [
        key,
        json,
      ]),
    );
  const insertUser = (qr: QueryRunner | DataSource) =>
    qr.query(
      `INSERT INTO users (name, email, phone, password_hash)
       VALUES ('Temp Admin', 'temp@example.com', '+8801700000000', 'x') RETURNING id`,
    );

  beforeAll(async () => {
    ({ app, sent } = await createTestApp());
  });

  beforeEach(async () => {
    await resetState(app, sent);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('seed data', () => {
    it('contains exactly the documented settings', async () => {
      const all = await settings().getAll();

      expect(Object.keys(all).sort()).toEqual(EXPECTED_KEYS);
    });

    it('holds the documented default values', async () => {
      const all = await settings().getAll();

      expect(all.max_rental_days).toBe(7);
      expect(all.request_expiry_hours).toBe(24);
      expect(all.late_grace_minutes).toBe(60);
      expect(all.reminder_hours_before_return).toEqual([24, 2]);
      expect(all.late_fee_rule).toEqual({
        day_cap_multiplier: 1,
        from_second_day_multiplier: 1.5,
      });
    });

    it('holds the three cancellation policies from the rental rules', async () => {
      const all = await settings().getAll();

      expect(all.cancel_policy_flexible).toEqual({
        tiers: [{ under_hours: 24, fee: { type: 'one_day_rent' } }],
        early_return_waiver_percent: 50,
      });
      expect(all.cancel_policy_moderate).toEqual({
        tiers: [
          { under_hours: 72, fee: { type: 'percent', value: 25 } },
          { under_hours: 24, fee: { type: 'percent', value: 50 } },
        ],
        early_return_waiver_percent: 25,
      });
      expect(all.cancel_policy_strict).toEqual({
        tiers: [
          { under_hours: 168, fee: { type: 'percent', value: 50 } },
          { under_hours: 48, fee: { type: 'percent', value: 100 } },
        ],
        early_return_waiver_percent: 0,
      });
    });
  });

  describe('SettingsService', () => {
    it('get returns one value by key', async () => {
      await expect(settings().get<number>('max_rental_days')).resolves.toBe(7);
    });

    it('get throws for an unknown key', async () => {
      await expect(settings().get('nope')).rejects.toThrow('Setting "nope" is missing');
    });
  });

  describe('database rules', () => {
    it('rejects a max_rental_days that is not a whole number from 1 to 7', async () => {
      for (const bad of ['0', '8', '3.5', '"7"', '[7]']) {
        await expect(setMaxDays(bad)).rejects.toThrow('settings_max_rental_days_check');
      }
    });

    it('accepts every max_rental_days from 1 to 7', async () => {
      for (const good of ['1', '2', '3', '4', '5', '6', '7']) {
        await setMaxDays(good);
      }
    });

    it('rejects a badly formed key', async () => {
      for (const bad of ['Bad Key', '1abc', 'with-dash', 'UPPER', '']) {
        await expect(insertSetting(bad, '1')).rejects.toThrow('settings_key_format_check');
      }
    });

    it('rejects a JSON null value', async () => {
      await expect(insertSetting('some_setting', 'null')).rejects.toThrow(
        'settings_value_not_null_check',
      );
    });

    it('rejects an updated_by that is not a real user', async () => {
      await expect(
        rolledBack((qr) =>
          qr.query(
            `UPDATE settings SET updated_by = gen_random_uuid() WHERE key = 'request_expiry_hours'`,
          ),
        ),
      ).rejects.toThrow('settings_updated_by_fkey');
    });

    it('clears updated_by when that user is deleted', async () => {
      const updatedBy = await rolledBack(async (qr) => {
        const [user] = await insertUser(qr);
        await qr.query(`UPDATE settings SET updated_by = $1 WHERE key = 'request_expiry_hours'`, [
          user.id,
        ]);
        await qr.query('DELETE FROM users WHERE id = $1', [user.id]);
        const [row] = await qr.query(
          `SELECT updated_by FROM settings WHERE key = 'request_expiry_hours'`,
        );
        return row.updated_by;
      });

      expect(updatedBy).toBeNull();
    });
  });

  describe('test wipe', () => {
    it('keeps the seeded settings when resetState empties the users', async () => {
      const [user] = await insertUser(db());
      await db().query(`UPDATE settings SET updated_by = $1 WHERE key = 'request_expiry_hours'`, [
        user.id,
      ]);

      await resetState(app, sent);

      const rows = await db().query('SELECT key, updated_by FROM settings ORDER BY key');
      expect(rows.map((row: { key: string }) => row.key)).toEqual(EXPECTED_KEYS);
      expect(rows.every((row: { updated_by: string | null }) => row.updated_by === null)).toBe(
        true,
      );
      const users = await db().query('SELECT count(*)::int AS n FROM users');
      expect(users[0].n).toBe(0);
    });
  });
});