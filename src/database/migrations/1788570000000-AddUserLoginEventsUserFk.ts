import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUserLoginEventsUserFk1788570000000 implements MigrationInterface {
  name = 'AddUserLoginEventsUserFk1788570000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Drop orphan rows whose user was already deleted
    await queryRunner.query(`
      DELETE FROM "user_login_events" ule
      WHERE NOT EXISTS (
        SELECT 1 FROM "users" u WHERE u.id = ule.user_id
      )
    `);

    await queryRunner.query(`
      ALTER TABLE "user_login_events"
      ADD CONSTRAINT "FK_user_login_events_user_id"
      FOREIGN KEY ("user_id")
      REFERENCES "users"("id")
      ON DELETE CASCADE
      ON UPDATE NO ACTION
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "user_login_events"
      DROP CONSTRAINT IF EXISTS "FK_user_login_events_user_id"
    `);
  }
}
