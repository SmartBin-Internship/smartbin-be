import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUniqueActiveBinOfflineAlertIndex1788590000000 implements MigrationInterface {
  name = 'AddUniqueActiveBinOfflineAlertIndex1788590000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Resolve any existing duplicate active bin_offline alerts before creating the unique index.
    // Keep the earliest triggered alert per bin_id and mark any subsequent duplicates as auto-resolved.
    await queryRunner.query(`
      UPDATE "alerts"
      SET "is_resolved" = true,
          "resolved_at" = COALESCE("resolved_at", NOW()),
          "resolution_notes" = COALESCE("resolution_notes", 'Auto-resolved duplicate active bin offline alert')
      WHERE "id" IN (
        SELECT "id" FROM (
          SELECT "id",
                 row_number() OVER (
                   PARTITION BY "bin_id"
                   ORDER BY "triggered_at" ASC, "id" ASC
                 ) AS rank
          FROM "alerts"
          WHERE "type" = 'bin_offline'
            AND "is_resolved" = false
            AND "bin_id" IS NOT NULL
        ) ranked
        WHERE ranked.rank > 1
      );
    `);

    // 2. Create partial unique index enforcing at most one active (unresolved) bin_offline alert per bin
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_alerts_unique_active_bin_offline"
      ON "alerts" ("bin_id")
      WHERE "type" = 'bin_offline' AND "is_resolved" = false AND "bin_id" IS NOT NULL;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IDX_alerts_unique_active_bin_offline";
    `);
  }
}
