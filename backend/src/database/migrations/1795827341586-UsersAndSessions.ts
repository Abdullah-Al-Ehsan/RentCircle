import { MigrationInterface, QueryRunner } from "typeorm";

export class UsersAndSessions1795827341586 implements MigrationInterface {

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TYPE user_role AS ENUM ('USER', 'ADMIN')`);
    await queryRunner.query(`CREATE TYPE user_status AS ENUM ('ACTIVE', 'SUSPENDED', 'BANNED')`);

    await queryRunner.query(`
      CREATE TABLE users (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name text NOT NULL,
        email text NOT NULL,
        phone text NOT NULL,
        email_verified_at timestamptz,
        phone_verified_at timestamptz,
        password_hash text NOT NULL,
        role user_role NOT NULL DEFAULT 'USER',
        status user_status NOT NULL DEFAULT 'ACTIVE',
        trust_level smallint NOT NULL DEFAULT 0,
        rating numeric(3,2) NOT NULL DEFAULT 0,
        review_count integer NOT NULL DEFAULT 0,
        rentals_done integer NOT NULL DEFAULT 0,
        cancel_strikes integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        deleted_at timestamptz,
        CONSTRAINT users_trust_level_check CHECK (trust_level BETWEEN 0 AND 3)
      )
    `);
    await queryRunner.query(`CREATE UNIQUE INDEX users_email_unique ON users (lower(email))`);
    await queryRunner.query(`CREATE UNIQUE INDEX users_phone_unique ON users (phone)`);

    await queryRunner.query(`
      CREATE TABLE sessions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash text NOT NULL UNIQUE,
        family_id uuid NOT NULL,
        device text,
        expires_at timestamptz NOT NULL,
        revoked_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`CREATE INDEX sessions_user_id_idx ON sessions (user_id)`);
    await queryRunner.query(`CREATE INDEX sessions_family_id_idx ON sessions (family_id)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE sessions`);
    await queryRunner.query(`DROP TABLE users`);
    await queryRunner.query(`DROP TYPE user_status`);
    await queryRunner.query(`DROP TYPE user_role`);
  }

}
