import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddMaintenanceAlertTypes1785460000000 implements MigrationInterface {
  name = 'AddMaintenanceAlertTypes1785460000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1
          FROM pg_enum e
          JOIN pg_type t ON e.enumtypid = t.oid
          WHERE t.typname = 'alerts_type_enum'
            AND e.enumlabel = 'maintenance_requested'
        ) THEN
          ALTER TYPE alerts_type_enum ADD VALUE 'maintenance_requested';
        END IF;
      END
      $$;
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1
          FROM pg_enum e
          JOIN pg_type t ON e.enumtypid = t.oid
          WHERE t.typname = 'alerts_type_enum'
            AND e.enumlabel = 'maintenance_updated'
        ) THEN
          ALTER TYPE alerts_type_enum ADD VALUE 'maintenance_updated';
        END IF;
      END
      $$;
    `);
  }

  public async down(): Promise<void> {
    // PostgreSQL cannot easily remove enum values
  }
}
