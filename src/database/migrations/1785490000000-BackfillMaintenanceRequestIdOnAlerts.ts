import { Logger } from '@nestjs/common';
import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Backfill maintenance_request_id on legacy maintenance_requested alerts.
 *
 * Fix: matching "the bin's single open request" is wrong when a bin has an
 * OLD alert (from an already-completed request) plus a NEW pending request —
 * both would get linked to the new request, letting the old alert's
 * acknowledge/resolve incorrectly advance the new one.
 *
 * Instead, pair each alert with the request on the same bin whose
 * created_at is closest to the alert's triggered_at, within a small
 * tolerance window — since they're created in the same transaction.
 * If more than one request falls within tolerance, leave the alert
 * unlinked for manual review rather than guessing.
 */
export class BackfillMaintenanceRequestIdOnAlerts1785490000000 implements MigrationInterface {
  name = 'BackfillMaintenanceRequestIdOnAlerts1785490000000';

  private readonly logger = new Logger(
    BackfillMaintenanceRequestIdOnAlerts1785490000000.name,
  );

  private readonly TOLERANCE_SECONDS = 5;

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Ensure column exists (safe if 178548 already added it)
    await queryRunner.query(`
      ALTER TABLE "alerts"
      ADD COLUMN IF NOT EXISTS "maintenance_request_id" uuid NULL
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_alerts_maintenance_request_id"
      ON "alerts" ("maintenance_request_id")
    `);

    const linked = (await queryRunner.query(
      `
      WITH candidates AS (
        SELECT
          a.id AS alert_id,
          mr.id AS request_id,
          ROW_NUMBER() OVER (
            PARTITION BY a.id
            ORDER BY ABS(EXTRACT(EPOCH FROM (a.triggered_at - mr.created_at)))
          ) AS rn,
          COUNT(*) OVER (PARTITION BY a.id) AS candidate_count
        FROM alerts a
        JOIN maintenance_requests mr ON mr.bin_id = a.bin_id
        WHERE a.type = 'maintenance_requested'
          AND a.maintenance_request_id IS NULL
          AND ABS(EXTRACT(EPOCH FROM (a.triggered_at - mr.created_at))) <= $1
      )
      UPDATE alerts
      SET maintenance_request_id = candidates.request_id
      FROM candidates
      WHERE alerts.id = candidates.alert_id
        AND candidates.rn = 1
        AND candidates.candidate_count = 1
      RETURNING alerts.id
      `,
      [this.TOLERANCE_SECONDS],
    )) as { id: string }[];

    const linkedCount = Array.isArray(linked) ? linked.length : 0;
    this.logger.log(
      `Backfill linked ${linkedCount} alert(s) to their maintenance request deterministically.`,
    );

    // Anything still unlinked is either genuinely orphaned (no matching
    // request within tolerance) or ambiguous (multiple candidates within
    // tolerance) — surface both for manual review rather than guessing.
    const remaining = (await queryRunner.query(`
      SELECT id FROM alerts
      WHERE type = 'maintenance_requested'
        AND maintenance_request_id IS NULL
    `)) as { id: string }[];

    if (Array.isArray(remaining) && remaining.length > 0) {
      this.logger.warn(
        `${remaining.length} maintenance_requested alert(s) could not be deterministically ` +
          `linked to a request and remain unlinked. These need manual remediation ` +
          `(syncMaintenanceFromAlert already handles unlinked alerts safely — it logs ` +
          `and no-ops rather than guessing). Unlinked alert ids: ` +
          remaining.map((r) => r.id).join(', '),
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Do not drop the column here — it belongs to the earlier migration
    // that added it. Only clear the values this migration may have set.
    await queryRunner.query(`
      UPDATE alerts
      SET maintenance_request_id = NULL
      WHERE type = 'maintenance_requested'
        AND maintenance_request_id IS NOT NULL
    `);
  }
}
