import { MigrationInterface, QueryRunner } from 'typeorm';
import * as bcrypt from 'bcrypt';

export class FixSuperAdminSeedingAndTracking1785209726928 implements MigrationInterface {
  name = 'FixSuperAdminSeedingAndTracking1785209726928';

  private async ensureTrackingTable(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "_migration_created_objects" (
        "migration" character varying NOT NULL,
        "object_type" character varying NOT NULL,
        "object_name" character varying NOT NULL,
        "created_at" TIMESTAMP DEFAULT now(),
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

    const email = (process.env.SUPER_ADMIN_EMAIL || 'admin@smartbin.com')
      .trim()
      .toLowerCase();

    // Check if user pre-existed before seeding
    const existingUsers = (await queryRunner.query(
      `SELECT "id", "role" FROM "users" WHERE LOWER("email") = $1`,
      [email],
    )) as Array<{ id: string; role: string }>;

    if (existingUsers.length > 0) {
      const existingUser = existingUsers[0];
      // Ensure super_admin role if not set, but do not record in tracking table so rollback won't delete existing account
      if (existingUser.role !== 'super_admin') {
        await queryRunner.query(
          `UPDATE "users" SET "role" = 'super_admin' WHERE "id" = $1`,
          [existingUser.id],
        );
      }
      return;
    }

    let passwordHash = process.env.SUPER_ADMIN_PASSWORD_HASH;

    if (!passwordHash) {
      const password = process.env.SUPER_ADMIN_PASSWORD || 'Admin@123';
      passwordHash = await bcrypt.hash(password, 10);
    }

    // Insert user and obtain returned UUID for precise tracking
    const insertResult = (await queryRunner.query(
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

    if (insertResult.length > 0 && insertResult[0].id) {
      const createdUserId = insertResult[0].id;
      // Record exact user UUID created by this migration
      await this.recordCreated(queryRunner, 'user', createdUserId);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const hasTrackingTable = await queryRunner.hasTable(
      '_migration_created_objects',
    );
    if (!hasTrackingTable) return;

    // Fetch ONLY user IDs created by this specific migration instance
    const trackedRecords = (await queryRunner.query(
      `SELECT "object_name" FROM "_migration_created_objects" 
       WHERE "migration" = $1 AND "object_type" = 'user'`,
      [this.name],
    )) as Array<{ object_name: string }>;

    for (const record of trackedRecords) {
      const userId = record.object_name;
      // Safely delete ONLY user created by this migration
      await queryRunner.query(`DELETE FROM "users" WHERE "id" = $1;`, [userId]);
      await this.removeCreatedRecord(queryRunner, 'user', userId);
    }
  }
}
