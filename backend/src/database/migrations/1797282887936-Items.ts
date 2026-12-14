import { MigrationInterface, QueryRunner } from "typeorm";

export class Items1797282887936 implements MigrationInterface {

   
    
      public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TYPE item_condition AS ENUM ('NEW', 'LIKE_NEW', 'GOOD', 'FAIR')`);
    await queryRunner.query(
      `CREATE TYPE item_status AS ENUM ('DRAFT', 'PENDING', 'ACTIVE', 'PAUSED', 'REJECTED', 'ARCHIVED')`,
    );
    await queryRunner.query(`CREATE TYPE cancel_policy AS ENUM ('FLEXIBLE', 'MODERATE', 'STRICT')`);

    await queryRunner.query(`
      CREATE TABLE items (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        category_id uuid NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
        title text NOT NULL,
        description text NOT NULL DEFAULT '',
        condition item_condition,
        known_issues text NOT NULL DEFAULT '',
        market_value numeric(12,2),
        specs jsonb NOT NULL DEFAULT '{}'::jsonb,
        location geography(Point, 4326),
        area text,
        price_day numeric(12,2),
        price_hour numeric(12,2),
        price_week numeric(12,2),
        min_rental_days smallint NOT NULL DEFAULT 1,
        max_rental_days smallint NOT NULL DEFAULT 7,
        deposit numeric(12,2) NOT NULL DEFAULT 0,
        cancel_policy cancel_policy NOT NULL DEFAULT 'MODERATE',
        status item_status NOT NULL DEFAULT 'DRAFT',
        search_vec tsvector GENERATED ALWAYS AS (
          setweight(to_tsvector('english', title), 'A') ||
          setweight(to_tsvector('english', description), 'B')
        ) STORED,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        deleted_at timestamptz,
        CONSTRAINT items_title_not_blank_check CHECK (length(btrim(title)) > 0),
        CONSTRAINT items_specs_object_check CHECK (jsonb_typeof(specs) = 'object'),
        CONSTRAINT items_price_day_positive_check CHECK (price_day IS NULL OR price_day > 0),
        CONSTRAINT items_price_hour_positive_check CHECK (price_hour IS NULL OR price_hour > 0),
        CONSTRAINT items_price_week_positive_check CHECK (price_week IS NULL OR price_week > 0),
        CONSTRAINT items_deposit_check CHECK (deposit >= 0),
        CONSTRAINT items_market_value_check CHECK (market_value IS NULL OR market_value >= 0),
        CONSTRAINT items_rental_days_check CHECK (
          min_rental_days >= 1 AND min_rental_days <= max_rental_days AND max_rental_days <= 7
        ),
        CONSTRAINT items_live_complete_check CHECK (
          status NOT IN ('PENDING', 'ACTIVE', 'PAUSED')
          OR (location IS NOT NULL AND area IS NOT NULL AND price_day IS NOT NULL AND condition IS NOT NULL)
        )
      )
    `);
    await queryRunner.query(`CREATE INDEX items_owner_id_idx ON items (owner_id)`);
    await queryRunner.query(`CREATE INDEX items_category_id_idx ON items (category_id)`);
    await queryRunner.query(`CREATE INDEX items_location_idx ON items USING gist (location)`);
    await queryRunner.query(`CREATE INDEX items_search_vec_idx ON items USING gin (search_vec)`);
    await queryRunner.query(`CREATE INDEX items_title_trgm_idx ON items USING gin (title gin_trgm_ops)`);

    await queryRunner.query(`
      CREATE TABLE item_photos (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        item_id uuid NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        file_key text NOT NULL,
        thumb_key text NOT NULL,
        position integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT item_photos_file_key_unique UNIQUE (file_key),
        CONSTRAINT item_photos_position_check CHECK (position >= 0)
      )
    `);
    await queryRunner.query(`CREATE INDEX item_photos_item_id_idx ON item_photos (item_id)`);

    await queryRunner.query(`
      CREATE TABLE blocked_dates (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        item_id uuid NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        start_at timestamptz NOT NULL,
        end_at timestamptz NOT NULL,
        reason text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT blocked_dates_range_check CHECK (end_at > start_at)
      )
    `);
    await queryRunner.query(`CREATE INDEX blocked_dates_item_id_idx ON blocked_dates (item_id, start_at)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE blocked_dates`);
    await queryRunner.query(`DROP TABLE item_photos`);
    await queryRunner.query(`DROP TABLE items`);
    await queryRunner.query(`DROP TYPE cancel_policy`);
    await queryRunner.query(`DROP TYPE item_status`);
    await queryRunner.query(`DROP TYPE item_condition`);
  }

}
