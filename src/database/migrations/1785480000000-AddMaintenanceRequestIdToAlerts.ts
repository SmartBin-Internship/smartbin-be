import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddMaintenanceRequestIdToAlerts1785480000000 implements MigrationInterface {
  name = 'AddMaintenanceRequestIdToAlerts1785480000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "alerts"
      ADD COLUMN IF NOT EXISTS "maintenance_request_id" uuid NULL
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_alerts_maintenance_request_id"
      ON "alerts" ("maintenance_request_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IDX_alerts_maintenance_request_id"
    `);
    await queryRunner.query(`
      ALTER TABLE "alerts"
      DROP COLUMN IF EXISTS "maintenance_request_id"
    `);
  }
}
