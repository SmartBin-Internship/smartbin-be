import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateUserLoginEventsTable1788560000000 implements MigrationInterface {
  name = 'CreateUserLoginEventsTable1788560000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "user_login_events" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "user_id" uuid NOT NULL,
        "ip_address" character varying(64),
        "user_agent" text,
        "success" boolean NOT NULL DEFAULT true,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_user_login_events_id" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_user_login_events_user_id_created_at"
      ON "user_login_events" ("user_id", "created_at" DESC)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_user_login_events_user_id_created_at"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "user_login_events"`);
  }
}
