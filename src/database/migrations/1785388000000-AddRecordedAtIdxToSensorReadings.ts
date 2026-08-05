import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddRecordedAtIdxToSensorReadings1785388000000 implements MigrationInterface {
  name = 'AddRecordedAtIdxToSensorReadings1785388000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_sensor_readings_recorded_at"
      ON "sensor_readings" ("recorded_at");
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IDX_sensor_readings_recorded_at";
    `);
  }
}
