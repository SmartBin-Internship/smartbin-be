import { MigrationInterface, QueryRunner } from 'typeorm';

export class RefactorToFiveCoreTables1785318213213 implements MigrationInterface {
  name = 'RefactorToFiveCoreTables1785318213213';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "smart_bins" DROP CONSTRAINT IF EXISTS "FK_39b058f8112a7a9b5ee60900115"`,
    );
    await queryRunner.query(
      `ALTER TABLE "smart_bins" DROP CONSTRAINT IF EXISTS "FK_892cc358c4e5ce9679def30715a"`,
    );
    await queryRunner.query(
      `ALTER TABLE "smart_bins" DROP COLUMN IF EXISTS "station_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "smart_bins" DROP COLUMN IF EXISTS "gateway_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "bin_statuses" ADD COLUMN IF NOT EXISTS "last_collected_at" TIMESTAMP`,
    );
    await queryRunner.query(
      `ALTER TABLE "smart_bins" ADD COLUMN IF NOT EXISTS "location_name" character varying(255)`,
    );
    await queryRunner.query(
      `ALTER TABLE "smart_bins" ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMP`,
    );

    // Update alerts_type_enum
    await queryRunner.query(
      `ALTER TYPE "public"."alerts_type_enum" RENAME TO "alerts_type_enum_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."alerts_type_enum" AS ENUM('bin_warning', 'bin_full', 'bin_offline', 'battery_low', 'sensor_fault', 'damage_reported')`,
    );
    await queryRunner.query(
      `ALTER TABLE "alerts" ALTER COLUMN "type" TYPE "public"."alerts_type_enum" USING "type"::"text"::"public"."alerts_type_enum"`,
    );
    await queryRunner.query(`DROP TYPE "public"."alerts_type_enum_old"`);

    // Drop obsolete tables & unused types
    await queryRunner.query(`DROP TABLE IF EXISTS "collection_logs" CASCADE`);
    await queryRunner.query(
      `DROP TABLE IF EXISTS "maintenance_requests" CASCADE`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "pages" CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS "stations" CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS "gateways" CASCADE`);
    await queryRunner.query(`DROP TYPE IF EXISTS "public"."pages_status_enum"`);
    await queryRunner.query(
      `DROP TYPE IF EXISTS "public"."maintenance_requests_status_enum"`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."alerts_type_enum_old" AS ENUM('bin_warning', 'bin_full', 'bin_offline', 'battery_low', 'gateway_offline')`,
    );
    await queryRunner.query(
      `ALTER TABLE "alerts" ALTER COLUMN "type" TYPE "public"."alerts_type_enum_old" USING "type"::"text"::"public"."alerts_type_enum_old"`,
    );
    await queryRunner.query(`DROP TYPE "public"."alerts_type_enum"`);
    await queryRunner.query(
      `ALTER TYPE "public"."alerts_type_enum_old" RENAME TO "alerts_type_enum"`,
    );
    await queryRunner.query(
      `ALTER TABLE "smart_bins" DROP COLUMN "deleted_at"`,
    );
    await queryRunner.query(
      `ALTER TABLE "smart_bins" DROP COLUMN "location_name"`,
    );
    await queryRunner.query(
      `ALTER TABLE "bin_statuses" DROP COLUMN "last_collected_at"`,
    );
    await queryRunner.query(`ALTER TABLE "smart_bins" ADD "gateway_id" uuid`);
    await queryRunner.query(`ALTER TABLE "smart_bins" ADD "station_id" uuid`);
    await queryRunner.query(
      `ALTER TABLE "smart_bins" ADD CONSTRAINT "FK_892cc358c4e5ce9679def30715a" FOREIGN KEY ("gateway_id") REFERENCES "gateways"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "smart_bins" ADD CONSTRAINT "FK_39b058f8112a7a9b5ee60900115" FOREIGN KEY ("station_id") REFERENCES "stations"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }
}
