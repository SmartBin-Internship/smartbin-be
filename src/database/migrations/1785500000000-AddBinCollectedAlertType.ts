import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddBinCollectedAlertType1785500000000 implements MigrationInterface {
  name = 'AddBinCollectedAlertType1785500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1
          FROM pg_enum e
          JOIN pg_type t ON e.enumtypid = t.oid
          WHERE t.typname = 'alerts_type_enum'
            AND e.enumlabel = 'bin_collected'
        ) THEN
          ALTER TYPE alerts_type_enum ADD VALUE 'bin_collected';
        END IF;
      END
      $$;
    `);
  }

  public async down(): Promise<void> {
    // PostgreSQL cannot easily remove enum values; leave no-op
  }
}
