import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAcknowledgementFieldsToAlerts1785470000000 implements MigrationInterface {
  name = 'AddAcknowledgementFieldsToAlerts1785470000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Add is_acknowledged column if not exists
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'alerts' AND column_name = 'is_acknowledged'
        ) THEN
          ALTER TABLE "alerts" ADD COLUMN "is_acknowledged" boolean DEFAULT false NOT NULL;
        END IF;
      END $$;
    `);

    // 2. Add acknowledged_at column if not exists
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'alerts' AND column_name = 'acknowledged_at'
        ) THEN
          ALTER TABLE "alerts" ADD COLUMN "acknowledged_at" TIMESTAMP WITH TIME ZONE;
        END IF;
      END $$;
    `);

    // 3. Add acknowledged_by column if not exists
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'alerts' AND column_name = 'acknowledged_by'
        ) THEN
          ALTER TABLE "alerts" ADD COLUMN "acknowledged_by" uuid;
        END IF;
      END $$;
    `);

    // 4. Add acknowledgement_note column if not exists
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'alerts' AND column_name = 'acknowledgement_note'
        ) THEN
          ALTER TABLE "alerts" ADD COLUMN "acknowledgement_note" text;
        END IF;
      END $$;
    `);

    // 5. Create index on is_acknowledged
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_alerts_is_acknowledged" ON "alerts" ("is_acknowledged");
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IDX_alerts_is_acknowledged";
      ALTER TABLE "alerts" DROP COLUMN IF EXISTS "acknowledgement_note";
      ALTER TABLE "alerts" DROP COLUMN IF EXISTS "acknowledged_by";
      ALTER TABLE "alerts" DROP COLUMN IF EXISTS "acknowledged_at";
      ALTER TABLE "alerts" DROP COLUMN IF EXISTS "is_acknowledged";
    `);
  }
}
