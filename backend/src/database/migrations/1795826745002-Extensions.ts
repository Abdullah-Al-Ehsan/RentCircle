import { MigrationInterface, QueryRunner } from "typeorm";

export class Extensions1795826745002 implements MigrationInterface {

    
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS postgis`);
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm`);
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS btree_gist`);
  }


  public async down(_queryRunner: QueryRunner): Promise<void> {
    
  }

}
