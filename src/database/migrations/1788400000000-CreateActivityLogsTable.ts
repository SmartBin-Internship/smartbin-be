import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateActivityLogsTable1788400000000 implements MigrationInterface {
  name = 'CreateActivityLogsTable1788400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "activity_logs" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "user_id" uuid,
        "user_name" character varying(150),
        "user_email" character varying(255),
        "user_role" character varying(50),
        "action" character varying(100) NOT NULL,
        "resource" character varying(100) NOT NULL,
        "resource_id" character varying(255),
        "district" character varying(100),
        "details" text,
        "metadata" jsonb,
        "ip_address" character varying(100),
        "user_agent" text,
        "status" character varying(20) NOT NULL DEFAULT 'SUCCESS',
        "error_message" text,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_activity_logs_id" PRIMARY KEY ("id")
      );
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.table_constraints
          WHERE constraint_name = 'FK_activity_logs_user_id'
        ) THEN
          ALTER TABLE "activity_logs"
          ADD CONSTRAINT "FK_activity_logs_user_id"
          FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL;
        END IF;
      END $$;
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_activity_logs_created_at" ON "activity_logs" ("created_at");
      CREATE INDEX IF NOT EXISTS "IDX_activity_logs_user_id" ON "activity_logs" ("user_id");
      CREATE INDEX IF NOT EXISTS "IDX_activity_logs_resource" ON "activity_logs" ("resource");
      CREATE INDEX IF NOT EXISTS "IDX_activity_logs_action" ON "activity_logs" ("action");
      CREATE INDEX IF NOT EXISTS "IDX_activity_logs_district" ON "activity_logs" ("district");
      CREATE INDEX IF NOT EXISTS "IDX_activity_logs_resource_id" ON "activity_logs" ("resource_id");
      CREATE INDEX IF NOT EXISTS "IDX_activity_logs_status" ON "activity_logs" ("status");
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IDX_activity_logs_status";
      DROP INDEX IF EXISTS "IDX_activity_logs_resource_id";
      DROP INDEX IF EXISTS "IDX_activity_logs_district";
      DROP INDEX IF EXISTS "IDX_activity_logs_action";
      DROP INDEX IF EXISTS "IDX_activity_logs_resource";
      DROP INDEX IF EXISTS "IDX_activity_logs_user_id";
      DROP INDEX IF EXISTS "IDX_activity_logs_created_at";
    `);

    await queryRunner.query(`
      ALTER TABLE "activity_logs" DROP CONSTRAINT IF EXISTS "FK_activity_logs_user_id";
    `);

    await queryRunner.query(`DROP TABLE IF EXISTS "activity_logs"`);
  }
}
