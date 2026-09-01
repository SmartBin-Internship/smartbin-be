import { MigrationInterface, QueryRunner } from 'typeorm';

export class CmsInitialSchema1788231961064 implements MigrationInterface {
  name = 'CmsInitialSchema1788231961064';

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
        `SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
         WHERE n.nspname = 'public' AND t.typname = $1`,
        [enumName],
      )) as unknown[];

      if (result.length === 0) {
        await queryRunner.query(createSql);
        await this.recordCreated(queryRunner, 'type', enumName);
      }
    };

    const createIndexIfNotExists = async (
      indexName: string,
      createSql: string,
    ) => {
      const result = (await queryRunner.query(
        `SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = $1`,
        [indexName],
      )) as unknown[];

      if (result.length === 0) {
        await queryRunner.query(createSql);
        await this.recordCreated(queryRunner, 'index', indexName);
      }
    };

    await createEnumIfNotExists(
      'cms_contents_type_enum',
      `CREATE TYPE "public"."cms_contents_type_enum" AS ENUM('page', 'news', 'announcement')`,
    );

    await createEnumIfNotExists(
      'cms_contents_page_enum',
      `CREATE TYPE "public"."cms_contents_page_enum" AS ENUM('home', 'about', 'products', 'contact', 'livemap')`,
    );

    await createEnumIfNotExists(
      'cms_contents_status_enum',
      `CREATE TYPE "public"."cms_contents_status_enum" AS ENUM('draft', 'published', 'unpublished')`,
    );

    await createTableIfNotExists(
      'cms_contents',
      `CREATE TABLE IF NOT EXISTS "cms_contents" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "type" "public"."cms_contents_type_enum" NOT NULL,
        "title" character varying(255) NOT NULL,
        "page" "public"."cms_contents_page_enum" NOT NULL,
        "section" character varying(255) NOT NULL,
        "heading" character varying(255) NOT NULL,
        "body" text NOT NULL,
        "status" "public"."cms_contents_status_enum" NOT NULL DEFAULT 'draft',
        "image" character varying(500),
        "image_url" character varying(500),
        "button_label" character varying(255),
        "button_url" character varying(500),
        "publish_date" TIMESTAMP WITH TIME ZONE,
        "start_date" TIMESTAMP WITH TIME ZONE,
        "end_date" TIMESTAMP WITH TIME ZONE,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_d719ea0401814bb5af2b119d26f" PRIMARY KEY ("id")
      )`,
    );

    await createIndexIfNotExists(
      'IDX_19fbbe0f66385fc49433e77dc5',
      `CREATE INDEX "IDX_19fbbe0f66385fc49433e77dc5" ON "cms_contents" ("page", "status")`,
    );

    await createEnumIfNotExists(
      'cms_faqs_category_enum',
      `CREATE TYPE "public"."cms_faqs_category_enum" AS ENUM('General', 'SmartBin Usage', 'Collection', 'Billing', 'Troubleshooting')`,
    );

    await createEnumIfNotExists(
      'cms_faqs_status_enum',
      `CREATE TYPE "public"."cms_faqs_status_enum" AS ENUM('draft', 'published', 'unpublished')`,
    );

    await createTableIfNotExists(
      'cms_faqs',
      `CREATE TABLE IF NOT EXISTS "cms_faqs" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "order" integer NOT NULL DEFAULT '0',
        "question" character varying(500) NOT NULL,
        "answer" text NOT NULL,
        "category" "public"."cms_faqs_category_enum" NOT NULL,
        "status" "public"."cms_faqs_status_enum" NOT NULL DEFAULT 'draft',
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_d7e447db0d50322ee2eaccb6da9" PRIMARY KEY ("id")
      )`,
    );

    await createIndexIfNotExists(
      'IDX_601f9422fc46d0f94bcc9b4578',
      `CREATE INDEX "IDX_601f9422fc46d0f94bcc9b4578" ON "cms_faqs" ("category", "status")`,
    );

    await createEnumIfNotExists(
      'cms_products_category_enum',
      `CREATE TYPE "public"."cms_products_category_enum" AS ENUM('Smart Bins', 'Waste Analytics', 'Collections', 'Sensors')`,
    );

    await createEnumIfNotExists(
      'cms_products_status_enum',
      `CREATE TYPE "public"."cms_products_status_enum" AS ENUM('draft', 'published', 'unpublished')`,
    );

    await createTableIfNotExists(
      'cms_products',
      `CREATE TABLE IF NOT EXISTS "cms_products" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "name" character varying(255) NOT NULL,
        "category" "public"."cms_products_category_enum" NOT NULL,
        "tagline" character varying(255) NOT NULL,
        "description" text NOT NULL,
        "price" character varying(50),
        "badge" character varying(100),
        "release_date" TIMESTAMP WITH TIME ZONE,
        "images" jsonb NOT NULL DEFAULT '[]',
        "features" jsonb NOT NULL DEFAULT '[]',
        "benefits" jsonb NOT NULL DEFAULT '[]',
        "specifications" jsonb NOT NULL DEFAULT '[]',
        "applications" jsonb NOT NULL DEFAULT '[]',
        "status" "public"."cms_products_status_enum" NOT NULL DEFAULT 'draft',
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_0cddb8cd1c1edb0edf0f0d0632a" PRIMARY KEY ("id")
      )`,
    );

    await createIndexIfNotExists(
      'IDX_b723adb10f3c89ba3e9c41e215',
      `CREATE INDEX "IDX_b723adb10f3c89ba3e9c41e215" ON "cms_products" ("category", "status")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const dropIndexIfCreated = async (indexName: string) => {
      if (await this.wasCreatedByMigration(queryRunner, 'index', indexName)) {
        await queryRunner.query(`DROP INDEX IF EXISTS "public"."${indexName}"`);
        await this.removeCreatedRecord(queryRunner, 'index', indexName);
      }
    };

    const dropTableIfCreated = async (tableName: string) => {
      if (await this.wasCreatedByMigration(queryRunner, 'table', tableName)) {
        await queryRunner.query(`DROP TABLE IF EXISTS "${tableName}"`);
        await this.removeCreatedRecord(queryRunner, 'table', tableName);
      }
    };

    const dropTypeIfCreated = async (enumName: string) => {
      if (await this.wasCreatedByMigration(queryRunner, 'type', enumName)) {
        await queryRunner.query(`DROP TYPE IF EXISTS "public"."${enumName}"`);
        await this.removeCreatedRecord(queryRunner, 'type', enumName);
      }
    };

    await dropIndexIfCreated('IDX_b723adb10f3c89ba3e9c41e215');
    await dropTableIfCreated('cms_products');
    await dropTypeIfCreated('cms_products_status_enum');
    await dropTypeIfCreated('cms_products_category_enum');

    await dropIndexIfCreated('IDX_601f9422fc46d0f94bcc9b4578');
    await dropTableIfCreated('cms_faqs');
    await dropTypeIfCreated('cms_faqs_status_enum');
    await dropTypeIfCreated('cms_faqs_category_enum');

    await dropIndexIfCreated('IDX_19fbbe0f66385fc49433e77dc5');
    await dropTableIfCreated('cms_contents');
    await dropTypeIfCreated('cms_contents_status_enum');
    await dropTypeIfCreated('cms_contents_page_enum');
    await dropTypeIfCreated('cms_contents_type_enum');
  }
}
