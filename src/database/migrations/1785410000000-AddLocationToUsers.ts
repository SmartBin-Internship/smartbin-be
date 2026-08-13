import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddLocationToUsers1785410000000 implements MigrationInterface {
  name = 'AddLocationToUsers1785410000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "location" character varying(255)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN IF EXISTS "location"`,
    );
  }
}
