import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateSystemSettingsTable1788500000000 implements MigrationInterface {
  name = 'CreateSystemSettingsTable1788500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "system_settings" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "category" character varying(50) NOT NULL,
        "values" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "updated_by_id" uuid,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_system_settings_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_system_settings_category" UNIQUE ("category")
      );
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.table_constraints
          WHERE constraint_name = 'FK_system_settings_updated_by_id'
        ) THEN
          ALTER TABLE "system_settings"
          ADD CONSTRAINT "FK_system_settings_updated_by_id"
          FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL;
        END IF;
      END $$;
    `);

    // Seed default rows for all 4 categories if they do not already exist
    await queryRunner.query(`
      INSERT INTO "system_settings" ("category", "values")
      VALUES
        (
          'authentication',
          '{"passwordMinLength": 8, "requireUppercase": true, "requireLowercase": true, "requireNumbers": true, "requireSpecialCharacters": false, "maxLoginAttempts": 5, "lockoutDurationMinutes": 15, "sessionTimeoutMinutes": 120}'::jsonb
        ),
        (
          'notifications',
          '{"systemEmailNotifications": true, "adminAlertDigest": true, "alertDigestFrequency": "daily", "criticalAlertNotification": true, "senderDisplayName": "SmartBin System"}'::jsonb
        ),
        (
          'api',
          '{"enablePublicApi": true, "apiVersionHeaderRequired": false}'::jsonb
        ),
        (
          'maintenance',
          '{"isMaintenanceMode": false, "maintenanceMessage": "The SmartBin platform is currently undergoing scheduled maintenance. Please check back shortly.", "estimatedEndTime": null}'::jsonb
        )
      ON CONFLICT ("category") DO NOTHING;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "system_settings" DROP CONSTRAINT IF EXISTS "FK_system_settings_updated_by_id";
    `);

    await queryRunner.query(`DROP TABLE IF EXISTS "system_settings"`);
  }
}
