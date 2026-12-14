import { MigrationInterface, QueryRunner } from "typeorm";

export class Rentals1797283890442 implements MigrationInterface {

    
    
      public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TYPE rental_status AS ENUM (
        'REQUESTED', 'ACCEPTED', 'ACTIVE', 'RETURNED', 'COMPLETED',
        'REJECTED', 'EXPIRED', 'CANCELLED', 'DISPUTED'
      )
    `);
    await queryRunner.query(
      `CREATE TYPE deposit_status AS ENUM ('HELD', 'RETURNED', 'PARTIALLY_KEPT', 'KEPT')`,
    );

    // Lets rentals point at (item, owner) together, so a rental can only name the item's real owner.
    await queryRunner.query(
      `ALTER TABLE items ADD CONSTRAINT items_id_owner_unique UNIQUE (id, owner_id)`,
    );

    await queryRunner.query(`
      CREATE TABLE rentals (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        item_id uuid NOT NULL,
        renter_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        start_at timestamptz NOT NULL,
        end_at timestamptz NOT NULL,
        status rental_status NOT NULL DEFAULT 'REQUESTED',
        daily_rate numeric(12,2) NOT NULL,
        rent_total numeric(12,2) NOT NULL,
        deposit numeric(12,2) NOT NULL DEFAULT 0,
        deposit_status deposit_status,
        rules jsonb NOT NULL DEFAULT '{}'::jsonb,
        respond_by timestamptz NOT NULL,
        picked_up_at timestamptz,
        returned_at timestamptz,
        closed_by uuid REFERENCES users(id) ON DELETE RESTRICT,
        close_reason text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT rentals_item_owner_fkey
          FOREIGN KEY (item_id, owner_id) REFERENCES items (id, owner_id) ON DELETE RESTRICT,
        CONSTRAINT rentals_length_check CHECK (
          end_at - start_at >= interval '1 hour' AND end_at - start_at <= interval '7 days'
        ),
        CONSTRAINT rentals_renter_not_owner_check CHECK (renter_id <> owner_id),
        CONSTRAINT rentals_daily_rate_check CHECK (daily_rate > 0),
        CONSTRAINT rentals_rent_total_check CHECK (rent_total > 0),
        CONSTRAINT rentals_deposit_check CHECK (deposit >= 0),
        CONSTRAINT rentals_rules_object_check CHECK (jsonb_typeof(rules) = 'object'),
        CONSTRAINT rentals_state_times_check CHECK (
          (status NOT IN ('ACTIVE', 'RETURNED') OR picked_up_at IS NOT NULL)
          AND (status <> 'RETURNED' OR returned_at IS NOT NULL)
        ),
        CONSTRAINT rentals_return_after_pickup_check CHECK (
          returned_at IS NULL OR (picked_up_at IS NOT NULL AND returned_at >= picked_up_at)
        ),
        CONSTRAINT rentals_deposit_status_pickup_check CHECK (
          deposit_status IS NULL OR picked_up_at IS NOT NULL
        ),
        CONSTRAINT rentals_no_overlap EXCLUDE USING gist (
          item_id WITH =,
          tstzrange(start_at, end_at, '[)') WITH &&
        ) WHERE (status IN ('ACCEPTED', 'ACTIVE'))
      )
    `);
    await queryRunner.query(`CREATE INDEX rentals_item_id_idx ON rentals (item_id, start_at)`);
    await queryRunner.query(`CREATE INDEX rentals_renter_id_idx ON rentals (renter_id, created_at DESC)`);
    await queryRunner.query(`CREATE INDEX rentals_owner_id_idx ON rentals (owner_id, created_at DESC)`);
    await queryRunner.query(
      `CREATE INDEX rentals_respond_by_idx ON rentals (respond_by) WHERE status = 'REQUESTED'`,
    );
    await queryRunner.query(
      `CREATE INDEX rentals_active_end_at_idx ON rentals (end_at) WHERE status = 'ACTIVE'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE rentals`);
    await queryRunner.query(`ALTER TABLE items DROP CONSTRAINT items_id_owner_unique`);
    await queryRunner.query(`DROP TYPE deposit_status`);
    await queryRunner.query(`DROP TYPE rental_status`);
  }
  
}
