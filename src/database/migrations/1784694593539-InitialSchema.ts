import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialSchema1784694593539 implements MigrationInterface {
  name = 'InitialSchema1784694593539';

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

    // Ensure uuid-ossp extension is created if missing
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);

    const createTableIfNotExists = async (
      tableName: string,
      createSql: string,
    ) => {
      const exists = await queryRunner.hasTable(tableName);
      if (!exists) {
        await queryRunner.query(createSql);
        await this.recordCreated(queryRunner, 'table', tableName);
      }
    };

    const createEnumIfNotExists = async (
      enumName: string,
      createSql: string,
    ) => {
      const result = (await queryRunner.query(
        `SELECT 1 FROM pg_type WHERE typname = $1`,
        [enumName],
      )) as unknown[];
      if (result.length === 0) {
        await queryRunner.query(createSql);
        await this.recordCreated(queryRunner, 'type', enumName);
      }
    };

    const addFkIfNotExists = async (constraintName: string, sql: string) => {
      const result = (await queryRunner.query(
        `SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = $1`,
        [constraintName],
      )) as unknown[];
      if (result.length === 0) {
        await queryRunner.query(sql);
        await this.recordCreated(queryRunner, 'constraint', constraintName);
      }
    };

    // Create Tables IF NOT EXISTS
    await createTableIfNotExists(
      'stations',
      `CREATE TABLE IF NOT EXISTS "stations" (
          "id" uuid NOT NULL DEFAULT uuid_generate_v4(), 
          "owner_id" uuid NOT NULL, 
          "name" character varying(150) NOT NULL, 
          "location_name" character varying(255), 
          "latitude" numeric(9,6), 
          "longitude" numeric(9,6), 
          "created_at" TIMESTAMP NOT NULL DEFAULT now(), 
          "updated_at" TIMESTAMP NOT NULL DEFAULT now(), 
          CONSTRAINT "PK_f047974bd453c85b08bab349367" PRIMARY KEY ("id")
      )`,
    );

    await createTableIfNotExists(
      'collection_logs',
      `CREATE TABLE IF NOT EXISTS "collection_logs" (
          "id" uuid NOT NULL DEFAULT uuid_generate_v4(), 
          "bin_id" uuid NOT NULL, 
          "collector_id" uuid NOT NULL, 
          "note" text, 
          "collected_at" TIMESTAMP NOT NULL DEFAULT now(), 
          CONSTRAINT "PK_92eda0265d57b3e2f10f61c1a3c" PRIMARY KEY ("id")
      )`,
    );

    await createEnumIfNotExists(
      'users_role_enum',
      `CREATE TYPE "public"."users_role_enum" AS ENUM('super_admin', 'owner', 'collector')`,
    );

    await createTableIfNotExists(
      'users',
      `CREATE TABLE IF NOT EXISTS "users" (
          "id" uuid NOT NULL DEFAULT uuid_generate_v4(), 
          "name" character varying(100) NOT NULL, 
          "email" character varying(255) NOT NULL, 
          "password_hash" character varying NOT NULL, 
          "role" "public"."users_role_enum" NOT NULL DEFAULT 'owner', 
          "is_active" boolean NOT NULL DEFAULT true, 
          "created_at" TIMESTAMP NOT NULL DEFAULT now(), 
          "updated_at" TIMESTAMP NOT NULL DEFAULT now(), 
          CONSTRAINT "UQ_97672ac88f789774dd47f7c8be3" UNIQUE ("email"), 
          CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY ("id")
      )`,
    );

    await createTableIfNotExists(
      'gateways',
      `CREATE TABLE IF NOT EXISTS "gateways" (
          "id" uuid NOT NULL DEFAULT uuid_generate_v4(), 
          "eui" character varying(100) NOT NULL, 
          "name" character varying(150) NOT NULL, 
          "is_online" boolean NOT NULL DEFAULT false, 
          "last_seen_at" TIMESTAMP, 
          "created_at" TIMESTAMP NOT NULL DEFAULT now(), 
          "updated_at" TIMESTAMP NOT NULL DEFAULT now(), 
          CONSTRAINT "UQ_78d34acefffe382e9c592c1782c" UNIQUE ("eui"), 
          CONSTRAINT "PK_b53153080a6907017cf44cb7f58" PRIMARY KEY ("id")
      )`,
    );

    await createEnumIfNotExists(
      'bin_statuses_status_enum',
      `CREATE TYPE "public"."bin_statuses_status_enum" AS ENUM('available', 'warning', 'full', 'offline')`,
    );

    await createTableIfNotExists(
      'bin_statuses',
      `CREATE TABLE IF NOT EXISTS "bin_statuses" (
          "id" uuid NOT NULL DEFAULT uuid_generate_v4(), 
          "bin_id" uuid NOT NULL, 
          "fill_level_pct" integer NOT NULL DEFAULT '0', 
          "battery_pct" integer, 
          "status" "public"."bin_statuses_status_enum" NOT NULL DEFAULT 'available', 
          "recorded_at" TIMESTAMP NOT NULL DEFAULT now(), 
          CONSTRAINT "UQ_8d424499eccd3922b13177bd4d8" UNIQUE ("bin_id"), 
          CONSTRAINT "REL_8d424499eccd3922b13177bd4d" UNIQUE ("bin_id"), 
          CONSTRAINT "PK_dfc09613e46bf3c18345734eb58" PRIMARY KEY ("id")
      )`,
    );

    await createTableIfNotExists(
      'sensor_readings',
      `CREATE TABLE IF NOT EXISTS "sensor_readings" (
          "id" uuid NOT NULL DEFAULT uuid_generate_v4(), 
          "bin_id" uuid NOT NULL, 
          "fill_level_pct" integer NOT NULL, 
          "battery_pct" integer, 
          "raw_payload" text, 
          "recorded_at" TIMESTAMP NOT NULL DEFAULT now(), 
          CONSTRAINT "PK_ae97fcc8df9e5662d9d007d102b" PRIMARY KEY ("id")
      )`,
    );

    await createTableIfNotExists(
      'smart_bins',
      `CREATE TABLE IF NOT EXISTS "smart_bins" (
          "id" uuid NOT NULL DEFAULT uuid_generate_v4(), 
          "owner_id" uuid NOT NULL, 
          "station_id" uuid, 
          "gateway_id" uuid, 
          "device_eui" character varying(100) NOT NULL, 
          "name" character varying(150) NOT NULL, 
          "latitude" numeric(9,6), 
          "longitude" numeric(9,6), 
          "bin_depth_cm" numeric(6,2) NOT NULL DEFAULT '100', 
          "warning_threshold" integer NOT NULL DEFAULT '80', 
          "critical_threshold" integer NOT NULL DEFAULT '90', 
          "created_at" TIMESTAMP NOT NULL DEFAULT now(), 
          "updated_at" TIMESTAMP NOT NULL DEFAULT now(), 
          CONSTRAINT "UQ_0e90baccf1924f47fc1d892c1c8" UNIQUE ("device_eui"), 
          CONSTRAINT "PK_277992546b698569d3f61406684" PRIMARY KEY ("id")
      )`,
    );

    await createEnumIfNotExists(
      'alerts_type_enum',
      `CREATE TYPE "public"."alerts_type_enum" AS ENUM('bin_warning', 'bin_full', 'bin_offline', 'battery_low', 'gateway_offline')`,
    );

    await createTableIfNotExists(
      'alerts',
      `CREATE TABLE IF NOT EXISTS "alerts" (
          "id" uuid NOT NULL DEFAULT uuid_generate_v4(), 
          "bin_id" uuid NOT NULL, 
          "type" "public"."alerts_type_enum" NOT NULL, 
          "message" text NOT NULL, 
          "is_resolved" boolean NOT NULL DEFAULT false, 
          "triggered_at" TIMESTAMP NOT NULL DEFAULT now(), 
          "resolved_at" TIMESTAMP, 
          CONSTRAINT "PK_60f895662df096bfcdfab7f4b96" PRIMARY KEY ("id")
      )`,
    );

    await createEnumIfNotExists(
      'pages_status_enum',
      `CREATE TYPE "public"."pages_status_enum" AS ENUM('draft', 'published', 'archived')`,
    );

    await createTableIfNotExists(
      'pages',
      `CREATE TABLE IF NOT EXISTS "pages" (
          "id" uuid NOT NULL DEFAULT uuid_generate_v4(), 
          "title" character varying(150) NOT NULL, 
          "slug" character varying(150) NOT NULL, 
          "content" text, 
          "status" "public"."pages_status_enum" NOT NULL DEFAULT 'draft', 
          "author_id" uuid NOT NULL, 
          "meta_title" character varying(150), 
          "meta_description" character varying(255), 
          "created_at" TIMESTAMP NOT NULL DEFAULT now(), 
          "updated_at" TIMESTAMP NOT NULL DEFAULT now(), 
          CONSTRAINT "UQ_fe66ca6a86dc94233e5d7789535" UNIQUE ("slug"), 
          CONSTRAINT "PK_8f21ed625aa34c8391d636b7d3b" PRIMARY KEY ("id")
      )`,
    );

    await createEnumIfNotExists(
      'maintenance_requests_status_enum',
      `CREATE TYPE "public"."maintenance_requests_status_enum" AS ENUM('pending', 'in_progress', 'resolved', 'cancelled')`,
    );

    await createTableIfNotExists(
      'maintenance_requests',
      `CREATE TABLE IF NOT EXISTS "maintenance_requests" (
          "id" uuid NOT NULL DEFAULT uuid_generate_v4(), 
          "bin_id" uuid NOT NULL, 
          "reporter_id" uuid NOT NULL, 
          "assigned_to_id" uuid, 
          "description" text NOT NULL, 
          "status" "public"."maintenance_requests_status_enum" NOT NULL DEFAULT 'pending', 
          "created_at" TIMESTAMP NOT NULL DEFAULT now(), 
          "updated_at" TIMESTAMP NOT NULL DEFAULT now(), 
          "resolved_at" TIMESTAMP, 
          CONSTRAINT "PK_c1521eb67c471accae8c531f9fe" PRIMARY KEY ("id")
      )`,
    );

    // Foreign Keys
    await addFkIfNotExists(
      'FK_7e1dac3e60fce8ad03173052127',
      `ALTER TABLE "stations" ADD CONSTRAINT "FK_7e1dac3e60fce8ad03173052127" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await addFkIfNotExists(
      'FK_d254e3891c5d47f58df4d60da6e',
      `ALTER TABLE "collection_logs" ADD CONSTRAINT "FK_d254e3891c5d47f58df4d60da6e" FOREIGN KEY ("bin_id") REFERENCES "smart_bins"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await addFkIfNotExists(
      'FK_472cb2b991fcaa7e2d802899cbc',
      `ALTER TABLE "collection_logs" ADD CONSTRAINT "FK_472cb2b991fcaa7e2d802899cbc" FOREIGN KEY ("collector_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await addFkIfNotExists(
      'FK_8d424499eccd3922b13177bd4d8',
      `ALTER TABLE "bin_statuses" ADD CONSTRAINT "FK_8d424499eccd3922b13177bd4d8" FOREIGN KEY ("bin_id") REFERENCES "smart_bins"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await addFkIfNotExists(
      'FK_025db1d9d45805965b3d3087ccb',
      `ALTER TABLE "sensor_readings" ADD CONSTRAINT "FK_025db1d9d45805965b3d3087ccb" FOREIGN KEY ("bin_id") REFERENCES "smart_bins"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await addFkIfNotExists(
      'FK_fbfdaac3cca774fefd9bdee6645',
      `ALTER TABLE "smart_bins" ADD CONSTRAINT "FK_fbfdaac3cca774fefd9bdee6645" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await addFkIfNotExists(
      'FK_39b058f8112a7a9b5ee60900115',
      `ALTER TABLE "smart_bins" ADD CONSTRAINT "FK_39b058f8112a7a9b5ee60900115" FOREIGN KEY ("station_id") REFERENCES "stations"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await addFkIfNotExists(
      'FK_892cc358c4e5ce9679def30715a',
      `ALTER TABLE "smart_bins" ADD CONSTRAINT "FK_892cc358c4e5ce9679def30715a" FOREIGN KEY ("gateway_id") REFERENCES "gateways"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await addFkIfNotExists(
      'FK_7a26bcf12df10773cd0089f93ad',
      `ALTER TABLE "alerts" ADD CONSTRAINT "FK_7a26bcf12df10773cd0089f93ad" FOREIGN KEY ("bin_id") REFERENCES "smart_bins"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await addFkIfNotExists(
      'FK_4cfa4caf7f1c553220d70987fb2',
      `ALTER TABLE "pages" ADD CONSTRAINT "FK_4cfa4caf7f1c553220d70987fb2" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await addFkIfNotExists(
      'FK_7a0ebbaff9546eaeed185dd1962',
      `ALTER TABLE "maintenance_requests" ADD CONSTRAINT "FK_7a0ebbaff9546eaeed185dd1962" FOREIGN KEY ("bin_id") REFERENCES "smart_bins"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await addFkIfNotExists(
      'FK_1a6e61cd5a38f141dc18098fa51',
      `ALTER TABLE "maintenance_requests" ADD CONSTRAINT "FK_1a6e61cd5a38f141dc18098fa51" FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await addFkIfNotExists(
      'FK_cd5545aea580900b61a46c981b0',
      `ALTER TABLE "maintenance_requests" ADD CONSTRAINT "FK_cd5545aea580900b61a46c981b0" FOREIGN KEY ("assigned_to_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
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

    const dropConstraintIfCreated = async (
      tableName: string,
      constraintName: string,
    ) => {
      if (
        (await this.wasCreatedByMigration(
          queryRunner,
          'constraint',
          constraintName,
        ))
      ) {
        await queryRunner.query(
          `ALTER TABLE IF EXISTS "${tableName}" DROP CONSTRAINT IF EXISTS "${constraintName}"`,
        );
        await this.removeCreatedRecord(
          queryRunner,
          'constraint',
          constraintName,
        );
      }
    };

    const dropTableIfCreated = async (tableName: string) => {
      if (
        (await this.wasCreatedByMigration(queryRunner, 'table', tableName))
      ) {
        await queryRunner.query(`DROP TABLE IF EXISTS "${tableName}"`);
        await this.removeCreatedRecord(queryRunner, 'table', tableName);
      }
    };

    const dropTypeIfCreated = async (enumName: string) => {
      if (
        (await this.wasCreatedByMigration(queryRunner, 'type', enumName))
      ) {
        await queryRunner.query(`DROP TYPE IF EXISTS "public"."${enumName}"`);
        await this.removeCreatedRecord(queryRunner, 'type', enumName);
      }
    };

    // Drop constraints
    await dropConstraintIfCreated(
      'maintenance_requests',
      'FK_cd5545aea580900b61a46c981b0',
    );
    await dropConstraintIfCreated(
      'maintenance_requests',
      'FK_1a6e61cd5a38f141dc18098fa51',
    );
    await dropConstraintIfCreated(
      'maintenance_requests',
      'FK_7a0ebbaff9546eaeed185dd1962',
    );
    await dropConstraintIfCreated('pages', 'FK_4cfa4caf7f1c553220d70987fb2');
    await dropConstraintIfCreated('alerts', 'FK_7a26bcf12df10773cd0089f93ad');
    await dropConstraintIfCreated(
      'smart_bins',
      'FK_892cc358c4e5ce9679def30715a',
    );
    await dropConstraintIfCreated(
      'smart_bins',
      'FK_39b058f8112a7a9b5ee60900115',
    );
    await dropConstraintIfCreated(
      'smart_bins',
      'FK_fbfdaac3cca774fefd9bdee6645',
    );
    await dropConstraintIfCreated(
      'sensor_readings',
      'FK_025db1d9d45805965b3d3087ccb',
    );
    await dropConstraintIfCreated(
      'bin_statuses',
      'FK_8d424499eccd3922b13177bd4d8',
    );
    await dropConstraintIfCreated(
      'collection_logs',
      'FK_472cb2b991fcaa7e2d802899cbc',
    );
    await dropConstraintIfCreated(
      'collection_logs',
      'FK_d254e3891c5d47f58df4d60da6e',
    );
    await dropConstraintIfCreated('stations', 'FK_7e1dac3e60fce8ad03173052127');

    // Drop tables & types
    await dropTableIfCreated('maintenance_requests');
    await dropTypeIfCreated('maintenance_requests_status_enum');
    await dropTableIfCreated('pages');
    await dropTypeIfCreated('pages_status_enum');
    await dropTableIfCreated('alerts');
    await dropTypeIfCreated('alerts_type_enum');
    await dropTableIfCreated('smart_bins');
    await dropTableIfCreated('sensor_readings');
    await dropTableIfCreated('bin_statuses');
    await dropTypeIfCreated('bin_statuses_status_enum');
    await dropTableIfCreated('gateways');
    await dropTableIfCreated('users');
    await dropTypeIfCreated('users_role_enum');
    await dropTableIfCreated('collection_logs');
    await dropTableIfCreated('stations');
  }
}
