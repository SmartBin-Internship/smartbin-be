import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddGatewayAlertsSupport1788560000000 implements MigrationInterface {
  name = 'AddGatewayAlertsSupport1788560000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Add gateway_offline and gateway_online to alerts_type_enum if not exists
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1
          FROM pg_enum e
          JOIN pg_type t ON e.enumtypid = t.oid
          WHERE t.typname = 'alerts_type_enum'
            AND e.enumlabel = 'gateway_offline'
        ) THEN
          ALTER TYPE alerts_type_enum ADD VALUE 'gateway_offline';
        END IF;

        IF NOT EXISTS (
          SELECT 1
          FROM pg_enum e
          JOIN pg_type t ON e.enumtypid = t.oid
          WHERE t.typname = 'alerts_type_enum'
            AND e.enumlabel = 'gateway_online'
        ) THEN
          ALTER TYPE alerts_type_enum ADD VALUE 'gateway_online';
        END IF;
      END
      $$;
    `);

    // 2. Make bin_id nullable on alerts table
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'alerts' AND column_name = 'bin_id' AND is_nullable = 'NO'
        ) THEN
          ALTER TABLE "alerts" ALTER COLUMN "bin_id" DROP NOT NULL;
        END IF;
      END $$;
    `);

    // 3. Add gateway_id column to alerts table
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'alerts' AND column_name = 'gateway_id'
        ) THEN
          ALTER TABLE "alerts" ADD COLUMN "gateway_id" uuid;
        END IF;
      END $$;
    `);

    // 4. Add FK constraint for gateway_id
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.table_constraints
          WHERE constraint_name = 'FK_alerts_gateway_id'
        ) THEN
          ALTER TABLE "alerts"
          ADD CONSTRAINT "FK_alerts_gateway_id"
          FOREIGN KEY ("gateway_id") REFERENCES "gateways"("id") ON DELETE CASCADE;
        END IF;
      END $$;
    `);

    // 5. Create index on gateway_id
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_alerts_gateway_id" ON "alerts" ("gateway_id");
    `);

    // 6. Merge default gateway trigger settings into notifications settings in system_settings if present
    await queryRunner.query(`
      UPDATE "system_settings"
      SET "values" = "values" || '{"gatewayOfflineAlert": true, "gatewayOnlineAlert": true, "notifySuperAdminGatewayAlerts": true, "notifySubAdminGatewayAlerts": true}'::jsonb
      WHERE "category" = 'notifications';
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // 1. Delete gateway-originated and orphaned alerts before restoring constraints
    await queryRunner.query(`
      DELETE FROM "alerts"
      WHERE "bin_id" IS NULL
         OR "gateway_id" IS NOT NULL
         OR "type"::text IN ('gateway_offline', 'gateway_online');
    `);

    // 2. Drop index, foreign key constraint, and gateway_id column
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_alerts_gateway_id"`);
    await queryRunner.query(
      `ALTER TABLE "alerts" DROP CONSTRAINT IF EXISTS "FK_alerts_gateway_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "alerts" DROP COLUMN IF EXISTS "gateway_id"`,
    );

    // 3. Restore bin_id NOT NULL constraint
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'alerts' AND column_name = 'bin_id' AND is_nullable = 'YES'
        ) THEN
          ALTER TABLE "alerts" ALTER COLUMN "bin_id" SET NOT NULL;
        END IF;
      END $$;
    `);

    // 4. Restore previous alerts_type_enum without gateway_offline and gateway_online
    const enumRows = (await queryRunner.query(`
      SELECT e.enumlabel
      FROM pg_enum e
      JOIN pg_type t ON e.enumtypid = t.oid
      WHERE t.typname = 'alerts_type_enum'
    `)) as { enumlabel: string }[];
    const enumLabels = enumRows.map((r) => r.enumlabel);

    if (
      enumLabels.includes('gateway_offline') ||
      enumLabels.includes('gateway_online')
    ) {
      await queryRunner.query(
        `ALTER TYPE "public"."alerts_type_enum" RENAME TO "alerts_type_enum_old"`,
      );
      await queryRunner.query(`
        CREATE TYPE "public"."alerts_type_enum" AS ENUM(
          'bin_warning',
          'bin_full',
          'bin_offline',
          'battery_low',
          'sensor_fault',
          'damage_reported',
          'maintenance_requested',
          'maintenance_updated',
          'bin_collected'
        )
      `);
      await queryRunner.query(`
        ALTER TABLE "alerts"
        ALTER COLUMN "type" TYPE "public"."alerts_type_enum"
        USING "type"::text::"public"."alerts_type_enum"
      `);
      await queryRunner.query(`DROP TYPE "public"."alerts_type_enum_old"`);
    }

    // 5. Remove gateway trigger keys from notifications settings in system_settings if present
    await queryRunner.query(`
      UPDATE "system_settings"
      SET "values" = "values" - 'gatewayOfflineAlert' - 'gatewayOnlineAlert' - 'notifySuperAdminGatewayAlerts' - 'notifySubAdminGatewayAlerts'
      WHERE "category" = 'notifications';
    `);
  }
}
