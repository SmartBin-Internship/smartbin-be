import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateMaintenanceRequestsTable1785420000000
  implements MigrationInterface
{
  name = 'CreateMaintenanceRequestsTable1785420000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "maintenance_requests" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "bin_id" uuid NOT NULL,
        "reported_by" uuid NOT NULL,
        "issue_type" character varying(50) NOT NULL,
        "description" text,
        "status" character varying(50) NOT NULL DEFAULT 'pending',
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_maintenance_requests_id" PRIMARY KEY ("id")
      );
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'FK_maintenance_requests_bin_id') THEN
          ALTER TABLE "maintenance_requests"
          ADD CONSTRAINT "FK_maintenance_requests_bin_id"
          FOREIGN KEY ("bin_id") REFERENCES "smart_bins"("id") ON DELETE CASCADE;
        END IF;

        IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'FK_maintenance_requests_reported_by') THEN
          ALTER TABLE "maintenance_requests"
          ADD CONSTRAINT "FK_maintenance_requests_reported_by"
          FOREIGN KEY ("reported_by") REFERENCES "users"("id") ON DELETE CASCADE;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "maintenance_requests" DROP CONSTRAINT IF EXISTS "FK_maintenance_requests_reported_by";
    `);
    await queryRunner.query(`
      ALTER TABLE "maintenance_requests" DROP CONSTRAINT IF EXISTS "FK_maintenance_requests_bin_id";
    `);
    await queryRunner.query(`DROP TABLE IF EXISTS "maintenance_requests"`);
  }
}
