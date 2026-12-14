import { MigrationInterface, QueryRunner } from "typeorm";



export class Settings1797227995734 implements MigrationInterface {


    public async up(queryRunner: QueryRunner): Promise<void> {

         await queryRunner.query(`
      CREATE TABLE settings (
        key text PRIMARY KEY,
        value jsonb NOT NULL,
        description text NOT NULL,
        updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT settings_key_format_check CHECK (key ~ '^[a-z][a-z0-9_]*$'),
        CONSTRAINT settings_value_not_null_check CHECK (jsonb_typeof(value) <> 'null'),
        CONSTRAINT settings_max_rental_days_check CHECK (
          key <> 'max_rental_days'
          OR (jsonb_typeof(value) = 'number' AND (value #>> '{}') ~ '^[1-7]$')
        )
      )
    `);

    await queryRunner.query(`
      INSERT INTO settings (key, value, description) VALUES
      ('max_rental_days', '7',
       'Longest rental allowed, in days. Hard limit of 7, owners may set a lower maximum per item'),
      ('request_expiry_hours', '24',
       'Hours an owner has to answer a rental request before it expires'),
      ('late_grace_minutes', '60',
       'Minutes after the end time before late fees start'),
      ('late_fee_rule', '{"day_cap_multiplier": 1, "from_second_day_multiplier": 1.5}',
       'Late fee per hour is pro-rata of the daily rate, capped at day_cap_multiplier daily rates per 24-hour block. From the second late day each day costs from_second_day_multiplier daily rates'),
      ('reminder_hours_before_return', '[24, 2]',
       'Hours before the return time when the renter and the owner get a reminder'),
      ('cancel_policy_flexible',
       '{"tiers": [{"under_hours": 24, "fee": {"type": "one_day_rent"}}], "early_return_waiver_percent": 50}',
       'Flexible cancellation policy. A tier applies when the hours before start are below under_hours (the smallest matching under_hours wins). Cancelling earlier than every tier is free. one_day_rent = one day of rent, never more than the rent total. early_return_waiver_percent = share of unused full days waived on early return'),
      ('cancel_policy_moderate',
       '{"tiers": [{"under_hours": 72, "fee": {"type": "percent", "value": 25}}, {"under_hours": 24, "fee": {"type": "percent", "value": 50}}], "early_return_waiver_percent": 25}',
       'Moderate cancellation policy. A tier applies when the hours before start are below under_hours (the smallest matching under_hours wins). Cancelling earlier than every tier is free. Percent is taken from the rent total. early_return_waiver_percent = share of unused full days waived on early return'),
      ('cancel_policy_strict',
       '{"tiers": [{"under_hours": 168, "fee": {"type": "percent", "value": 50}}, {"under_hours": 48, "fee": {"type": "percent", "value": 100}}], "early_return_waiver_percent": 0}',
       'Strict cancellation policy. A tier applies when the hours before start are below under_hours (the smallest matching under_hours wins). Cancelling earlier than every tier is free. Percent is taken from the rent total. early_return_waiver_percent = share of unused full days waived on early return')
    `);

    }




    public async down(queryRunner: QueryRunner): Promise<void> {

            await queryRunner.query(`DROP TABLE settings`);

    }

}
