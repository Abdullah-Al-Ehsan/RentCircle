import { MigrationInterface, QueryRunner } from "typeorm";

export class AuditLogs1797481268741 implements MigrationInterface {

   
    
      public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE audit_actor_type AS ENUM ('RENTER', 'OWNER', 'ADMIN', 'SYSTEM')`,
    );

    await queryRunner.query(`
      CREATE TABLE audit_logs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        actor_type audit_actor_type NOT NULL,
        actor_id uuid REFERENCES users(id) ON DELETE RESTRICT,
        action text NOT NULL,
        entity text NOT NULL,
        entity_id text NOT NULL,
        meta jsonb NOT NULL DEFAULT '{}'::jsonb,
        ip inet,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT audit_logs_actor_check CHECK ((actor_type = 'SYSTEM') = (actor_id IS NULL)),
        CONSTRAINT audit_logs_action_format_check CHECK (
          action ~ '^[a-z][a-z0-9_]*([.][a-z][a-z0-9_]*)+$'
        ),
        CONSTRAINT audit_logs_entity_format_check CHECK (entity ~ '^[a-z][a-z0-9_]*$'),
        CONSTRAINT audit_logs_entity_id_check CHECK (length(entity_id) BETWEEN 1 AND 100),
        CONSTRAINT audit_logs_meta_object_check CHECK (jsonb_typeof(meta) = 'object')
      )
    `);
    await queryRunner.query(
      `CREATE INDEX audit_logs_entity_idx ON audit_logs (entity, entity_id, created_at DESC)`,
    );
    await queryRunner.query(
      `CREATE INDEX audit_logs_actor_idx ON audit_logs (actor_id, created_at DESC) WHERE actor_id IS NOT NULL`,
    );
    await queryRunner.query(`CREATE INDEX audit_logs_created_at_idx ON audit_logs (created_at DESC)`);

    // Append-only: any UPDATE or DELETE of a row is refused by the database itself.
    await queryRunner.query(`
      CREATE FUNCTION audit_logs_block_change() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'audit_logs is append-only: % is not allowed', TG_OP
          USING ERRCODE = 'restrict_violation';
      END;
      $$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`
      CREATE TRIGGER audit_logs_append_only
        BEFORE UPDATE OR DELETE ON audit_logs
        FOR EACH ROW EXECUTE FUNCTION audit_logs_block_change()
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE audit_logs`);
    await queryRunner.query(`DROP FUNCTION audit_logs_block_change()`);
    await queryRunner.query(`DROP TYPE audit_actor_type`);
  }
  

}
