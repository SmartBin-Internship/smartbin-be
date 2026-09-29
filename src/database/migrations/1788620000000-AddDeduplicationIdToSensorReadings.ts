import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds deduplication_id to sensor_readings with a partial unique index
 * so that concurrent or retried ChirpStack uplinks with the same
 * deduplication ID cannot insert duplicate sensor history records (Finding 1).
 */
export class AddDeduplicationIdToSensorReadings1788620000000 implements MigrationInterface {
  name = 'AddDeduplicationIdToSensorReadings1788620000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "sensor_readings"
      ADD COLUMN IF NOT EXISTS "deduplication_id" character varying(255);
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_sensor_readings_deduplication_id"
      ON "sensor_readings" ("deduplication_id")
      WHERE "deduplication_id" IS NOT NULL;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IDX_sensor_readings_deduplication_id";
    `);

    await queryRunner.query(`
      ALTER TABLE "sensor_readings"
      DROP COLUMN IF EXISTS "deduplication_id";
    `);
  }
}
