import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialSchema1784100501403 implements MigrationInterface {
  name = 'InitialSchema1784100501403';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "stations" DROP CONSTRAINT "FK_b9af81f21bedfc01c6becfee590"`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" DROP CONSTRAINT "FK_e9513dcba9cfa7546ed60861ed8"`,
    );
    await queryRunner.query(
      `ALTER TABLE "smart_bins" DROP CONSTRAINT "FK_fbfdaac3cca774fefd9bdee6645"`,
    );
    await queryRunner.query(
      `ALTER TABLE "alerts" DROP CONSTRAINT "FK_b584651c0484d42dfa5bfa996fa"`,
    );
    await queryRunner.query(
      `ALTER TABLE "collection_logs" RENAME COLUMN "notes" TO "note"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."bin_statuses_status_enum" AS ENUM('available', 'warning', 'full', 'offline')`,
    );
    await queryRunner.query(
      `CREATE TABLE "bin_statuses" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "bin_id" uuid NOT NULL, "fill_level_pct" integer NOT NULL DEFAULT '0', "battery_pct" integer, "status" "public"."bin_statuses_status_enum" NOT NULL DEFAULT 'available', "recorded_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_8d424499eccd3922b13177bd4d8" UNIQUE ("bin_id"), CONSTRAINT "REL_8d424499eccd3922b13177bd4d" UNIQUE ("bin_id"), CONSTRAINT "PK_dfc09613e46bf3c18345734eb58" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "sensor_readings" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "bin_id" uuid NOT NULL, "fill_level_pct" integer NOT NULL, "battery_pct" integer, "raw_payload" text, "recorded_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_ae97fcc8df9e5662d9d007d102b" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."pages_status_enum" AS ENUM('draft', 'published', 'archived')`,
    );
    await queryRunner.query(
      `CREATE TABLE "pages" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "title" character varying(150) NOT NULL, "slug" character varying(150) NOT NULL, "content" text, "status" "public"."pages_status_enum" NOT NULL DEFAULT 'draft', "author_id" uuid NOT NULL, "meta_title" character varying(150), "meta_description" character varying(255), "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_fe66ca6a86dc94233e5d7789535" UNIQUE ("slug"), CONSTRAINT "PK_8f21ed625aa34c8391d636b7d3b" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."maintenance_requests_status_enum" AS ENUM('pending', 'in_progress', 'resolved', 'cancelled')`,
    );
    await queryRunner.query(
      `CREATE TABLE "maintenance_requests" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "bin_id" uuid NOT NULL, "reporter_id" uuid NOT NULL, "assigned_to_id" uuid, "description" text NOT NULL, "status" "public"."maintenance_requests_status_enum" NOT NULL DEFAULT 'pending', "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), "resolved_at" TIMESTAMP, CONSTRAINT "PK_c1521eb67c471accae8c531f9fe" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(`ALTER TABLE "stations" DROP COLUMN "admin_id"`);
    await queryRunner.query(`ALTER TABLE "stations" DROP COLUMN "deleted_at"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "owner_id"`);
    await queryRunner.query(`ALTER TABLE "gateways" DROP COLUMN "deleted_at"`);
    await queryRunner.query(
      `ALTER TABLE "smart_bins" DROP COLUMN "deleted_at"`,
    );
    await queryRunner.query(`ALTER TABLE "alerts" DROP COLUMN "gateway_id"`);
    await queryRunner.query(
      `ALTER TABLE "stations" ADD "owner_id" uuid NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "alerts" DROP CONSTRAINT "FK_7a26bcf12df10773cd0089f93ad"`,
    );
    await queryRunner.query(
      `ALTER TABLE "alerts" ALTER COLUMN "bin_id" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "stations" ADD CONSTRAINT "FK_7e1dac3e60fce8ad03173052127" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "bin_statuses" ADD CONSTRAINT "FK_8d424499eccd3922b13177bd4d8" FOREIGN KEY ("bin_id") REFERENCES "smart_bins"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "sensor_readings" ADD CONSTRAINT "FK_025db1d9d45805965b3d3087ccb" FOREIGN KEY ("bin_id") REFERENCES "smart_bins"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "smart_bins" ADD CONSTRAINT "FK_fbfdaac3cca774fefd9bdee6645" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "alerts" ADD CONSTRAINT "FK_7a26bcf12df10773cd0089f93ad" FOREIGN KEY ("bin_id") REFERENCES "smart_bins"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "pages" ADD CONSTRAINT "FK_4cfa4caf7f1c553220d70987fb2" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "maintenance_requests" ADD CONSTRAINT "FK_7a0ebbaff9546eaeed185dd1962" FOREIGN KEY ("bin_id") REFERENCES "smart_bins"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "maintenance_requests" ADD CONSTRAINT "FK_1a6e61cd5a38f141dc18098fa51" FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "maintenance_requests" ADD CONSTRAINT "FK_cd5545aea580900b61a46c981b0" FOREIGN KEY ("assigned_to_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "maintenance_requests" DROP CONSTRAINT "FK_cd5545aea580900b61a46c981b0"`,
    );
    await queryRunner.query(
      `ALTER TABLE "maintenance_requests" DROP CONSTRAINT "FK_1a6e61cd5a38f141dc18098fa51"`,
    );
    await queryRunner.query(
      `ALTER TABLE "maintenance_requests" DROP CONSTRAINT "FK_7a0ebbaff9546eaeed185dd1962"`,
    );
    await queryRunner.query(
      `ALTER TABLE "pages" DROP CONSTRAINT "FK_4cfa4caf7f1c553220d70987fb2"`,
    );
    await queryRunner.query(
      `ALTER TABLE "alerts" DROP CONSTRAINT "FK_7a26bcf12df10773cd0089f93ad"`,
    );
    await queryRunner.query(
      `ALTER TABLE "smart_bins" DROP CONSTRAINT "FK_fbfdaac3cca774fefd9bdee6645"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sensor_readings" DROP CONSTRAINT "FK_025db1d9d45805965b3d3087ccb"`,
    );
    await queryRunner.query(
      `ALTER TABLE "bin_statuses" DROP CONSTRAINT "FK_8d424499eccd3922b13177bd4d8"`,
    );
    await queryRunner.query(
      `ALTER TABLE "stations" DROP CONSTRAINT "FK_7e1dac3e60fce8ad03173052127"`,
    );
    await queryRunner.query(
      `ALTER TABLE "alerts" ALTER COLUMN "bin_id" DROP NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "alerts" ADD CONSTRAINT "FK_7a26bcf12df10773cd0089f93ad" FOREIGN KEY ("bin_id") REFERENCES "smart_bins"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(`ALTER TABLE "stations" DROP COLUMN "owner_id"`);
    await queryRunner.query(`ALTER TABLE "alerts" ADD "gateway_id" uuid`);
    await queryRunner.query(
      `ALTER TABLE "smart_bins" ADD "deleted_at" TIMESTAMP`,
    );
    await queryRunner.query(
      `ALTER TABLE "gateways" ADD "deleted_at" TIMESTAMP`,
    );
    await queryRunner.query(`ALTER TABLE "users" ADD "owner_id" uuid`);
    await queryRunner.query(
      `ALTER TABLE "stations" ADD "deleted_at" TIMESTAMP`,
    );
    await queryRunner.query(`ALTER TABLE "stations" ADD "admin_id" uuid`);
    await queryRunner.query(`DROP TABLE "maintenance_requests"`);
    await queryRunner.query(
      `DROP TYPE "public"."maintenance_requests_status_enum"`,
    );
    await queryRunner.query(`DROP TABLE "pages"`);
    await queryRunner.query(`DROP TYPE "public"."pages_status_enum"`);
    await queryRunner.query(`DROP TABLE "sensor_readings"`);
    await queryRunner.query(`DROP TABLE "bin_statuses"`);
    await queryRunner.query(`DROP TYPE "public"."bin_statuses_status_enum"`);
    await queryRunner.query(
      `ALTER TABLE "collection_logs" RENAME COLUMN "note" TO "notes"`,
    );
    await queryRunner.query(
      `ALTER TABLE "alerts" ADD CONSTRAINT "FK_b584651c0484d42dfa5bfa996fa" FOREIGN KEY ("gateway_id") REFERENCES "gateways"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "smart_bins" ADD CONSTRAINT "FK_fbfdaac3cca774fefd9bdee6645" FOREIGN KEY ("owner_id") REFERENCES "owners"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD CONSTRAINT "FK_e9513dcba9cfa7546ed60861ed8" FOREIGN KEY ("owner_id") REFERENCES "owners"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "stations" ADD CONSTRAINT "FK_b9af81f21bedfc01c6becfee590" FOREIGN KEY ("admin_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }
}
