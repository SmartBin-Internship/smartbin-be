import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateGatewaysTableAndRelateToSmartBins1785440000000 implements MigrationInterface {
  name = 'CreateGatewaysTableAndRelateToSmartBins1785440000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Create gateways table if not exists
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "gateways" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "eui" character varying(100) NOT NULL,
        "name" character varying(150) NOT NULL,
        "description" text,
        "location_name" character varying(255),
        "latitude" numeric(9, 6),
        "longitude" numeric(9, 6),
        "is_online" boolean NOT NULL DEFAULT false,
        "last_seen_at" TIMESTAMP WITH TIME ZONE,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "deleted_at" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_gateways_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_gateways_eui" UNIQUE ("eui")
      );
    `);

    // 2. Add gateway_id to smart_bins if not exists
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'smart_bins' AND column_name = 'gateway_id'
        ) THEN
          ALTER TABLE "smart_bins" ADD COLUMN "gateway_id" uuid;
        END IF;
      END $$;
    `);

    // 3. Add FK constraint if not exists
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.table_constraints
          WHERE constraint_name = 'FK_smart_bins_gateway_id'
        ) THEN
          ALTER TABLE "smart_bins"
          ADD CONSTRAINT "FK_smart_bins_gateway_id"
          FOREIGN KEY ("gateway_id") REFERENCES "gateways"("id") ON DELETE SET NULL;
        END IF;
      END $$;
    `);

    // 4. Create index on gateway_id
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_smart_bins_gateway_id" ON "smart_bins" ("gateway_id");
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IDX_smart_bins_gateway_id";
    `);
    await queryRunner.query(`
      ALTER TABLE "smart_bins" DROP CONSTRAINT IF EXISTS "FK_smart_bins_gateway_id";
    `);
    await queryRunner.query(`
      ALTER TABLE "smart_bins" DROP COLUMN IF EXISTS "gateway_id";
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS "gateways";
    `);
  }
}
