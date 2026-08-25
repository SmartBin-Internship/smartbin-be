import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSeverityAndResolutionFieldsToAlerts1785450000000 implements MigrationInterface {
  name = 'AddSeverityAndResolutionFieldsToAlerts1785450000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Create alerts_severity_enum if not exists
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'alerts_severity_enum') THEN
          CREATE TYPE "public"."alerts_severity_enum" AS ENUM('low', 'medium', 'high', 'critical');
        END IF;
      END $$;
    `);

    // 2. Add severity column to alerts if not exists, backfill based on alert type, and apply constraints
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'alerts' AND column_name = 'severity'
        ) THEN
          ALTER TABLE "alerts" ADD COLUMN "severity" "public"."alerts_severity_enum";

          UPDATE "alerts"
          SET "severity" = CASE "type"::text
            WHEN 'bin_full' THEN 'high'::"public"."alerts_severity_enum"
            WHEN 'bin_offline' THEN 'high'::"public"."alerts_severity_enum"
            WHEN 'sensor_fault' THEN 'critical'::"public"."alerts_severity_enum"
            WHEN 'damage_reported' THEN 'critical'::"public"."alerts_severity_enum"
            ELSE 'medium'::"public"."alerts_severity_enum"
          END;

          ALTER TABLE "alerts" ALTER COLUMN "severity" SET DEFAULT 'medium';
          ALTER TABLE "alerts" ALTER COLUMN "severity" SET NOT NULL;
        END IF;
      END $$;
    `);

    // 3. Add resolution_notes column if not exists
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'alerts' AND column_name = 'resolution_notes'
        ) THEN
          ALTER TABLE "alerts" ADD COLUMN "resolution_notes" text;
        END IF;
      END $$;
    `);

    // 4. Add resolved_by column if not exists
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'alerts' AND column_name = 'resolved_by'
        ) THEN
          ALTER TABLE "alerts" ADD COLUMN "resolved_by" uuid;
        END IF;
      END $$;
    `);

    // 5. Create performance indexes
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_alerts_bin_id" ON "alerts" ("bin_id");
      CREATE INDEX IF NOT EXISTS "IDX_alerts_is_resolved" ON "alerts" ("is_resolved");
      CREATE INDEX IF NOT EXISTS "IDX_alerts_triggered_at" ON "alerts" ("triggered_at");
      CREATE INDEX IF NOT EXISTS "IDX_alerts_severity" ON "alerts" ("severity");
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IDX_alerts_severity";
      DROP INDEX IF EXISTS "IDX_alerts_triggered_at";
      DROP INDEX IF EXISTS "IDX_alerts_is_resolved";
      DROP INDEX IF EXISTS "IDX_alerts_bin_id";
      ALTER TABLE "alerts" DROP COLUMN IF EXISTS "resolved_by";
      ALTER TABLE "alerts" DROP COLUMN IF EXISTS "resolution_notes";
      ALTER TABLE "alerts" DROP COLUMN IF EXISTS "severity";
      DROP TYPE IF EXISTS "public"."alerts_severity_enum";
    `);
  }
}
