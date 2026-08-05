import { MigrationInterface, QueryRunner } from 'typeorm';

export class ConvertBinStatusesToTimestamptz1785391000000 implements MigrationInterface {
  name = 'ConvertBinStatusesToTimestamptz1785391000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "bin_statuses"
      ALTER COLUMN "recorded_at" TYPE TIMESTAMPTZ USING "recorded_at" AT TIME ZONE current_setting('TIMEZONE');
    `);

    await queryRunner.query(`
      ALTER TABLE "bin_statuses"
      ALTER COLUMN "last_collected_at" TYPE TIMESTAMPTZ USING "last_collected_at" AT TIME ZONE current_setting('TIMEZONE');
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "bin_statuses"
      ALTER COLUMN "last_collected_at" TYPE TIMESTAMP USING "last_collected_at" AT TIME ZONE current_setting('TIMEZONE');
    `);

    await queryRunner.query(`
      ALTER TABLE "bin_statuses"
      ALTER COLUMN "recorded_at" TYPE TIMESTAMP USING "recorded_at" AT TIME ZONE current_setting('TIMEZONE');
    `);
  }
}
