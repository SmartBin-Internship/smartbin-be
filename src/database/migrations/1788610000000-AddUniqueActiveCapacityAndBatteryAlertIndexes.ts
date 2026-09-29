import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds partial unique indexes for BIN_FULL, capacity BIN_WARNING, and
 * BATTERY_LOW alerts so that concurrent ChirpStack redeliveries cannot
 * create duplicate active alerts for the same bin (Finding 2).
 *
 * Each index only applies to unresolved rows (is_resolved = false), so
 * historical resolved alerts are not affected.
 *
 * The iot.service.ts alert-insert paths use INSERT … ON CONFLICT DO NOTHING
 * (QueryBuilder.orIgnore()) so the second concurrent insert is silently
 * discarded rather than raising an error.
 */
export class AddUniqueActiveCapacityAndBatteryAlertIndexes1788610000000 implements MigrationInterface {
  name = 'AddUniqueActiveCapacityAndBatteryAlertIndexes1788610000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── 1. BIN_FULL ────────────────────────────────────────────────────────
    // Resolve any existing duplicate active bin_full alerts before adding the
    // index. Keep the earliest-triggered row; auto-resolve the rest.
    await queryRunner.query(`
      UPDATE "alerts"
      SET "is_resolved" = true,
          "resolved_at" = COALESCE("resolved_at", NOW()),
          "resolution_notes" = COALESCE("resolution_notes", 'Auto-resolved duplicate active bin_full alert')
      WHERE "id" IN (
        SELECT "id" FROM (
          SELECT "id",
                 row_number() OVER (
                   PARTITION BY "bin_id"
                   ORDER BY "triggered_at" ASC, "id" ASC
                 ) AS rank
          FROM "alerts"
          WHERE "type" = 'bin_full'
            AND "is_resolved" = false
            AND "bin_id" IS NOT NULL
        ) ranked
        WHERE ranked.rank > 1
      );
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_alerts_unique_active_bin_full"
      ON "alerts" ("bin_id")
      WHERE "type" = 'bin_full' AND "is_resolved" = false AND "bin_id" IS NOT NULL;
    `);

    // ── 2. Capacity BIN_WARNING ────────────────────────────────────────────
    // Scoped to capacity-based warnings only (message does NOT contain
    // 'not sent data'), to avoid conflicting with the existing inactivity-
    // warning index (IDX_alerts_unique_active_bin_inactivity_warning).
    await queryRunner.query(`
      UPDATE "alerts"
      SET "is_resolved" = true,
          "resolved_at" = COALESCE("resolved_at", NOW()),
          "resolution_notes" = COALESCE("resolution_notes", 'Auto-resolved duplicate active capacity bin_warning alert')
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
            AND "message" NOT LIKE '%not sent data%'
        ) ranked
        WHERE ranked.rank > 1
      );
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_alerts_unique_active_bin_capacity_warning"
      ON "alerts" ("bin_id")
      WHERE "type" = 'bin_warning'
        AND "is_resolved" = false
        AND "bin_id" IS NOT NULL
        AND "message" NOT LIKE '%not sent data%';
    `);

    // ── 3. BATTERY_LOW ─────────────────────────────────────────────────────
    await queryRunner.query(`
      UPDATE "alerts"
      SET "is_resolved" = true,
          "resolved_at" = COALESCE("resolved_at", NOW()),
          "resolution_notes" = COALESCE("resolution_notes", 'Auto-resolved duplicate active battery_low alert')
      WHERE "id" IN (
        SELECT "id" FROM (
          SELECT "id",
                 row_number() OVER (
                   PARTITION BY "bin_id"
                   ORDER BY "triggered_at" ASC, "id" ASC
                 ) AS rank
          FROM "alerts"
          WHERE "type" = 'battery_low'
            AND "is_resolved" = false
            AND "bin_id" IS NOT NULL
        ) ranked
        WHERE ranked.rank > 1
      );
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_alerts_unique_active_battery_low"
      ON "alerts" ("bin_id")
      WHERE "type" = 'battery_low' AND "is_resolved" = false AND "bin_id" IS NOT NULL;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_alerts_unique_active_battery_low";`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_alerts_unique_active_bin_capacity_warning";`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_alerts_unique_active_bin_full";`,
    );
  }
}
