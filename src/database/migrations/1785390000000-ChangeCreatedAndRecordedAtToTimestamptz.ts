import { MigrationInterface, QueryRunner } from 'typeorm';

export class ChangeCreatedAndRecordedAtToTimestamptz1785390000000 implements MigrationInterface {
  name = 'ChangeCreatedAndRecordedAtToTimestamptz1785390000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "users"
      ALTER COLUMN "created_at" TYPE TIMESTAMPTZ USING "created_at" AT TIME ZONE current_setting('TIMEZONE');
    `);

    await queryRunner.query(`
      ALTER TABLE "smart_bins"
      ALTER COLUMN "created_at" TYPE TIMESTAMPTZ USING "created_at" AT TIME ZONE current_setting('TIMEZONE');
    `);

    await queryRunner.query(`
      ALTER TABLE "sensor_readings"
      ALTER COLUMN "recorded_at" TYPE TIMESTAMPTZ USING "recorded_at" AT TIME ZONE current_setting('TIMEZONE');
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "sensor_readings"
      ALTER COLUMN "recorded_at" TYPE TIMESTAMP USING "recorded_at" AT TIME ZONE current_setting('TIMEZONE');
    `);

    await queryRunner.query(`
      ALTER TABLE "smart_bins"
      ALTER COLUMN "created_at" TYPE TIMESTAMP USING "created_at" AT TIME ZONE current_setting('TIMEZONE');
    `);

    await queryRunner.query(`
      ALTER TABLE "users"
      ALTER COLUMN "created_at" TYPE TIMESTAMP USING "created_at" AT TIME ZONE current_setting('TIMEZONE');
    `);
  }
}
