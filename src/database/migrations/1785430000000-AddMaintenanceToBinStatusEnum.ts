import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddMaintenanceToBinStatusEnum1785430000000 implements MigrationInterface {
  name = 'AddMaintenanceToBinStatusEnum1785430000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."bin_statuses_status_enum" ADD VALUE IF NOT EXISTS 'maintenance'`,
    );
  }
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  public async down(queryRunner: QueryRunner): Promise<void> {}
}
