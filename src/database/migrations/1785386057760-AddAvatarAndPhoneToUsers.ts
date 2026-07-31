import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAvatarAndPhoneToUsers1785386057760 implements MigrationInterface {
  name = 'AddAvatarAndPhoneToUsers1785386057760';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" ADD "avatar_url" character varying(500)`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD "phone" character varying(20)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "phone"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "avatar_url"`);
  }
}
