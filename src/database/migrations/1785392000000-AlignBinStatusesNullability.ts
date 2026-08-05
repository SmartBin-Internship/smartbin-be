import { MigrationInterface, QueryRunner } from 'typeorm';

export class AlignBinStatusesNullability1785392000000 implements MigrationInterface {
  name = 'AlignBinStatusesNullability1785392000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // The previous migration (1785391000000) converted recorded_at and
    // last_collected_at to TIMESTAMPTZ but left NOT NULL DEFAULT now() in place on recorded_at.
    // The BinStatus entity declares both columns nullable with no default, so
    // migrated and synchronized databases behave differently on inserts that
    // omit these fields. Drop the constraints here to match the entity.
    await queryRunner.query(`
      ALTER TABLE "bin_statuses"
        ALTER COLUMN "recorded_at" DROP DEFAULT,
        ALTER COLUMN "recorded_at" DROP NOT NULL;
    `);

    await queryRunner.query(`
      ALTER TABLE "bin_statuses"
        ALTER COLUMN "last_collected_at" DROP DEFAULT,
        ALTER COLUMN "last_collected_at" DROP NOT NULL;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // 1. Backfill any NULL recorded_at values before restoring NOT NULL constraint
    // so that migration:revert succeeds even if rows with NULL recorded_at were inserted.
    await queryRunner.query(`
      UPDATE "bin_statuses"
      SET "recorded_at" = NOW()
      WHERE "recorded_at" IS NULL;
    `);

    // 2. Restore recorded_at constraints that existed prior to this migration.
    await queryRunner.query(`
      ALTER TABLE "bin_statuses"
        ALTER COLUMN "recorded_at" SET DEFAULT now(),
        ALTER COLUMN "recorded_at" SET NOT NULL;
    `);

    // 3. Keep last_collected_at nullable when reverting.
    // Prior to this migration, last_collected_at was nullable without a default constraint.
    // Leaving it nullable prevents migration revert failures on databases containing uncollected bins (NULL last_collected_at).
    await queryRunner.query(`
      ALTER TABLE "bin_statuses"
        ALTER COLUMN "last_collected_at" DROP NOT NULL;
    `);
  }
}
