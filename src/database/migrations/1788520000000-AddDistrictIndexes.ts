import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddDistrictIndexes1788520000000 implements MigrationInterface {
  name = 'AddDistrictIndexes1788520000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_smart_bins_district" ON "smart_bins" ("district");
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_gateways_district" ON "gateways" ("district");
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_users_district" ON "users" ("district");
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_users_district";`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_gateways_district";`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_smart_bins_district";`);
  }
}
