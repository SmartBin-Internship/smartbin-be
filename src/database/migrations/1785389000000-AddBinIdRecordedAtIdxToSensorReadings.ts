import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddBinIdRecordedAtIdxToSensorReadings1785389000000 implements MigrationInterface {
  name = 'AddBinIdRecordedAtIdxToSensorReadings1785389000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_sensor_readings_bin_id_recorded_at"
      ON "sensor_readings" ("bin_id", "recorded_at");
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IDX_sensor_readings_bin_id_recorded_at";
    `);
  }
}
