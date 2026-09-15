import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateLoginAttemptsTable1788510000000 implements MigrationInterface {
  name = 'CreateLoginAttemptsTable1788510000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "login_attempts" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "identifier" character varying(512) NOT NULL,
        "attempts" integer NOT NULL DEFAULT 1,
        "locked_until" TIMESTAMP WITH TIME ZONE,
        "last_attempt_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_login_attempts_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_login_attempts_identifier" UNIQUE ("identifier")
      );
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_login_attempts_identifier" ON "login_attempts" ("identifier");
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IDX_login_attempts_identifier";
    `);

    await queryRunner.query(`DROP TABLE IF EXISTS "login_attempts"`);
  }
}
