import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCollectorsAndCollectionLogs1785400000000 implements MigrationInterface {
  name = 'CreateCollectorsAndCollectionLogs1785400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Ensure 'collector' is present in users_role_enum
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'users_role_enum') THEN
          IF NOT EXISTS (SELECT 1 FROM pg_enum WHERE enumlabel = 'collector' AND enumtypid = 'public.users_role_enum'::regtype) THEN
            ALTER TYPE "public"."users_role_enum" ADD VALUE 'collector';
          END IF;
        END IF;
      END $$;
    `);

    // 2. Create collection_logs table with idempotency_key
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "collection_logs" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "bin_id" uuid NOT NULL,
        "collector_id" uuid,
        "owner_id" uuid,
        "fill_level_before" numeric(5,2) NOT NULL,
        "paid_amount" numeric(10,2),
        "idempotency_key" varchar(255), 
        "notes" text,
        "collected_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_collection_logs_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_collection_logs_idempotency_key" UNIQUE ("idempotency_key") -- 👈 ATOMIC UNIQUE CONSTRAINT
      );
    `);

    // 3. Add Foreign Key constraints safely
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'FK_collection_logs_bin_id') THEN
          ALTER TABLE "collection_logs" 
          ADD CONSTRAINT "FK_collection_logs_bin_id" 
          FOREIGN KEY ("bin_id") REFERENCES "smart_bins"("id") ON DELETE CASCADE;
        END IF;

        IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'FK_collection_logs_collector_id') THEN
          ALTER TABLE "collection_logs" 
          ADD CONSTRAINT "FK_collection_logs_collector_id" 
          FOREIGN KEY ("collector_id") REFERENCES "users"("id") ON DELETE SET NULL;
        END IF;

        IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'FK_collection_logs_owner_id') THEN
          ALTER TABLE "collection_logs" 
          ADD CONSTRAINT "FK_collection_logs_owner_id" 
          FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE SET NULL;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "collection_logs" DROP CONSTRAINT IF EXISTS "FK_collection_logs_owner_id";
    `);
    await queryRunner.query(`
      ALTER TABLE "collection_logs" DROP CONSTRAINT IF EXISTS "FK_collection_logs_collector_id";
    `);
    await queryRunner.query(`
      ALTER TABLE "collection_logs" DROP CONSTRAINT IF EXISTS "FK_collection_logs_bin_id";
    `);
    await queryRunner.query(`DROP TABLE IF EXISTS "collection_logs"`);
  }
}
