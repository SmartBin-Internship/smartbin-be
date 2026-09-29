import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUniqueActiveBinInactivityWarningIndex1788600000000 implements MigrationInterface {
  name = 'AddUniqueActiveBinInactivityWarningIndex1788600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Resolve any existing duplicate active inactivity BIN_WARNING alerts before creating the unique index.
    // Keep the earliest triggered alert per bin_id and mark any subsequent duplicates as auto-resolved.
    await queryRunner.query(`
      UPDATE "alerts"
      SET "is_resolved" = true,
          "resolved_at" = COALESCE("resolved_at", NOW()),
          "resolution_notes" = COALESCE("resolution_notes", 'Auto-resolved duplicate active bin inactivity warning alert')
      WHERE "id" IN (
        SELECT "id" FROM (
          SELECT "id",
                 row_number() OVER (
                   PARTITION BY "bin_id"
                   ORDER BY "triggered_at" ASC, "id" ASC
                 ) AS rank
          FROM "alerts"
          WHERE "type" = 'bin_warning'
            AND "is_resolved" = false
            AND "bin_id" IS NOT NULL
            AND "message" LIKE '%not sent data%'
        ) ranked
        WHERE ranked.rank > 1
      );
    `);

    // 2. Create partial unique index enforcing at most one active (unresolved) inactivity BIN_WARNING alert per bin.
    // This scopes specifically to communication-delay warnings (identified by 'not sent data' in message)
    // and does NOT affect capacity-based BIN_WARNING alerts.
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_alerts_unique_active_bin_inactivity_warning"
      ON "alerts" ("bin_id")
      WHERE "type" = 'bin_warning' AND "is_resolved" = false AND "bin_id" IS NOT NULL AND "message" LIKE '%not sent data%';
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IDX_alerts_unique_active_bin_inactivity_warning";
    `);
  }
}
