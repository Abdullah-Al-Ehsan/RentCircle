import { MigrationInterface, QueryRunner } from "typeorm";

export class Charges1797691087047 implements MigrationInterface {

   
    
      public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE charge_kind AS ENUM ('RENT', 'LATE_FEE', 'CANCEL_FEE', 'EXTENSION', 'DAMAGE')`,
    );
    await queryRunner.query(`CREATE TYPE charge_status AS ENUM ('OWED', 'PAID', 'WAIVED')`);

    await queryRunner.query(`
      CREATE TABLE charges (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        rental_id uuid NOT NULL REFERENCES rentals(id) ON DELETE RESTRICT,
        kind charge_kind NOT NULL,
        amount numeric(12,2) NOT NULL,
        payer_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        payee_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        status charge_status NOT NULL DEFAULT 'OWED',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT charges_amount_check CHECK (amount > 0),
        CONSTRAINT charges_parties_check CHECK (payer_id <> payee_id)
      )
    `);
    await queryRunner.query(`CREATE INDEX charges_rental_idx ON charges (rental_id)`);
    await queryRunner.query(`CREATE INDEX charges_payer_status_idx ON charges (payer_id, status)`);
    await queryRunner.query(`CREATE INDEX charges_payee_status_idx ON charges (payee_id, status)`);
    // A rental is cancelled once, so it can have only one cancellation fee.
    await queryRunner.query(
      `CREATE UNIQUE INDEX charges_one_cancel_fee_idx ON charges (rental_id) WHERE kind = 'CANCEL_FEE'`,
    );

    // A charge is a ledger line: only its status may change, and only from OWED.
    await queryRunner.query(`
      CREATE FUNCTION charges_protect() RETURNS trigger AS $$
      BEGIN
        IF TG_OP = 'DELETE' THEN
          RAISE EXCEPTION 'a charge cannot be deleted' USING ERRCODE = 'restrict_violation';
        END IF;
        IF NEW.rental_id IS DISTINCT FROM OLD.rental_id
           OR NEW.kind IS DISTINCT FROM OLD.kind
           OR NEW.amount IS DISTINCT FROM OLD.amount
           OR NEW.payer_id IS DISTINCT FROM OLD.payer_id
           OR NEW.payee_id IS DISTINCT FROM OLD.payee_id THEN
          RAISE EXCEPTION 'a charge cannot be edited, only its status can change'
            USING ERRCODE = 'restrict_violation';
        END IF;
        IF OLD.status <> 'OWED' AND NEW.status <> OLD.status THEN
          RAISE EXCEPTION 'a % charge is final', OLD.status USING ERRCODE = 'restrict_violation';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`
      CREATE TRIGGER charges_protect
        BEFORE UPDATE OR DELETE ON charges
        FOR EACH ROW EXECUTE FUNCTION charges_protect()
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE charges`);
    await queryRunner.query(`DROP FUNCTION charges_protect()`);
    await queryRunner.query(`DROP TYPE charge_status`);
    await queryRunner.query(`DROP TYPE charge_kind`);
  }
  

}
