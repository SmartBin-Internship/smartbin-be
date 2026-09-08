import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddDistrictAndRoles1788336923612 implements MigrationInterface {
  name = 'AddDistrictAndRoles1788336923612';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."users_role_enum" ADD VALUE IF NOT EXISTS 'sub_admin'`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."users_role_enum" ADD VALUE IF NOT EXISTS 'technician'`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "district" character varying(100)`,
    );
    await queryRunner.query(
      `ALTER TABLE "gateways" ADD COLUMN IF NOT EXISTS "district" character varying(100)`,
    );
    await queryRunner.query(
      `ALTER TABLE "smart_bins" ADD COLUMN IF NOT EXISTS "district" character varying(100)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "smart_bins" DROP COLUMN IF EXISTS "district"`,
    );
    await queryRunner.query(
      `ALTER TABLE "gateways" DROP COLUMN IF EXISTS "district"`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN IF EXISTS "district"`,
    );
  }
}
