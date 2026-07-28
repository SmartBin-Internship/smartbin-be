import { MigrationInterface, QueryRunner } from 'typeorm';
import * as bcrypt from 'bcrypt';

export class SeedSuperAdmin1784694593540 implements MigrationInterface {
  name = 'SeedSuperAdmin1784694593540';

  private async ensureTrackingTable(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "_migration_created_objects" (
        "migration" character varying NOT NULL,
        "object_type" character varying NOT NULL,
        "object_name" character varying NOT NULL,
        PRIMARY KEY ("migration", "object_type", "object_name")
      )
    `);
  }

  private async recordCreated(
    queryRunner: QueryRunner,
    objectType: string,
    objectName: string,
  ): Promise<void> {
    await queryRunner.query(
      `INSERT INTO "_migration_created_objects" ("migration", "object_type", "object_name")
       VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING`,
      [this.name, objectType, objectName],
    );
  }

  private async wasCreatedByMigration(
    queryRunner: QueryRunner,
    objectType: string,
    objectName: string,
  ): Promise<boolean> {
    const hasTrackingTable = await queryRunner.hasTable(
      '_migration_created_objects',
    );
    if (!hasTrackingTable) return false;

    const result = (await queryRunner.query(
      `SELECT 1 FROM "_migration_created_objects" 
       WHERE "migration" = $1 AND "object_type" = $2 AND "object_name" = $3`,
      [this.name, objectType, objectName],
    )) as unknown[];
    return result.length > 0;
  }

  private async removeCreatedRecord(
    queryRunner: QueryRunner,
    objectType: string,
    objectName: string,
  ): Promise<void> {
    const hasTrackingTable = await queryRunner.hasTable(
      '_migration_created_objects',
    );
    if (!hasTrackingTable) return;

    await queryRunner.query(
      `DELETE FROM "_migration_created_objects" 
       WHERE "migration" = $1 AND "object_type" = $2 AND "object_name" = $3`,
      [this.name, objectType, objectName],
    );
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    await this.ensureTrackingTable(queryRunner);

    const rawEmail = process.env.SUPER_ADMIN_EMAIL || 'admin@smartbin.com';
    const email = rawEmail.trim().toLowerCase();

    // Check if user pre-existed before seeding
    const existingUser = (await queryRunner.query(
      `SELECT id FROM "users" WHERE LOWER("email") = $1`,
      [email],
    )) as Array<{ id: string }>;

    if (existingUser.length > 0) {
      // User already exists; preserve existing account without modifying credentials or role
      return;
    }

    let passwordHash = process.env.SUPER_ADMIN_PASSWORD_HASH;

    if (!passwordHash) {
      const password = process.env.SUPER_ADMIN_PASSWORD;
      if (password) {
        passwordHash = await bcrypt.hash(password, 10);
      } else {
        throw new Error(
          '[SeedSuperAdmin] Neither SUPER_ADMIN_PASSWORD nor SUPER_ADMIN_PASSWORD_HASH ' +
            'is set. Provide one via environment variables or your CI secrets manager. ' +
            'Never commit credentials to source control.',
        );
      }
    }

    const result = (await queryRunner.query(
      `
      INSERT INTO "users" ("id", "name", "email", "password_hash", "role", "is_active")
      VALUES (
        uuid_generate_v4(),
        'Super Admin',
        $1,
        $2,
        'super_admin',
        true
      )
      RETURNING "id";
      `,
      [email, passwordHash],
    )) as Array<{ id: string }>;

    if (result.length > 0) {
      await this.recordCreated(queryRunner, 'user', result[0].id);
    }
  }

  private async hasTrackingRecordsForMigration(
    queryRunner: QueryRunner,
  ): Promise<boolean> {
    const hasTrackingTable = await queryRunner.hasTable(
      '_migration_created_objects',
    );
    if (!hasTrackingTable) return false;

    const result = (await queryRunner.query(
      `SELECT 1 FROM "_migration_created_objects" WHERE "migration" = $1 LIMIT 1`,
      [this.name],
    )) as unknown[];
    return result.length > 0;
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const hasTrackingTable = await queryRunner.hasTable(
      '_migration_created_objects',
    );
    if (!hasTrackingTable) return;

    const trackedRecords = (await queryRunner.query(
      `SELECT "object_name" FROM "_migration_created_objects" 
       WHERE "migration" = $1 AND "object_type" = 'user'`,
      [this.name],
    )) as Array<{ object_name: string }>;

    for (const record of trackedRecords) {
      const userId = record.object_name;
      await queryRunner.query(`DELETE FROM "users" WHERE "id" = $1;`, [userId]);
      await this.removeCreatedRecord(queryRunner, 'user', userId);
    }
  }
}
