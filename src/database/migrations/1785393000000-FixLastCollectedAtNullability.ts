import { MigrationInterface, QueryRunner } from 'typeorm';

export class FixLastCollectedAtNullability1785393000000 implements MigrationInterface {
  name = 'FixLastCollectedAtNullability1785393000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Explicitly keep last_collected_at NULLABLE (bins never collected will be NULL)
    await queryRunner.query(`
      ALTER TABLE "bin_statuses"
        ALTER COLUMN "last_collected_at" DROP NOT NULL;
    `);

    // 2. Ensure recorded_at is backfilled in case any NULL values exist
    await queryRunner.query(`
      UPDATE "bin_statuses"
      SET "recorded_at" = NOW()
      WHERE "recorded_at" IS NULL;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Revert safety: do NOT force NOT NULL on last_collected_at
    await queryRunner.query(`
      ALTER TABLE "bin_statuses"
        ALTER COLUMN "last_collected_at" DROP NOT NULL;
    `);
  }
}
