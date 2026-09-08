import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Replaces `cms_products.category` (Smart Bins / Waste Analytics / …) with
 * `cms_products.capacity` (5L / 10L / 20L / 50L). Existing rows are mapped to
 * the default 50L capacity and can be re-edited afterwards in the CMS.
 */
export class RenameCmsProductCategoryToCapacity1788400000000 implements MigrationInterface {
  name = 'RenameCmsProductCategoryToCapacity1788400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const table = await queryRunner.getTable('cms_products');
    if (!table) return;

    const hasCategory = table.columns.some((c) => c.name === 'category');
    const hasCapacity = table.columns.some((c) => c.name === 'capacity');
    if (hasCapacity) return;

    await queryRunner.query(
      `CREATE TYPE "public"."cms_products_capacity_enum" AS ENUM('5L', '10L', '20L', '50L')`,
    );

    await queryRunner.query(
      `DROP INDEX IF EXISTS "public"."IDX_b723adb10f3c89ba3e9c41e215"`,
    );

    await queryRunner.query(
      `ALTER TABLE "cms_products" ADD "capacity" "public"."cms_products_capacity_enum" NOT NULL DEFAULT '50L'`,
    );
    await queryRunner.query(
      `ALTER TABLE "cms_products" ALTER COLUMN "capacity" DROP DEFAULT`,
    );

    if (hasCategory) {
      await queryRunner.query(
        `ALTER TABLE "cms_products" DROP COLUMN "category"`,
      );
    }
    await queryRunner.query(
      `DROP TYPE IF EXISTS "public"."cms_products_category_enum"`,
    );

    await queryRunner.query(
      `CREATE INDEX "IDX_b723adb10f3c89ba3e9c41e215" ON "cms_products" ("capacity", "status")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const table = await queryRunner.getTable('cms_products');
    if (!table) return;

    const hasCapacity = table.columns.some((c) => c.name === 'capacity');
    if (!hasCapacity) return;

    await queryRunner.query(
      `CREATE TYPE "public"."cms_products_category_enum" AS ENUM('Smart Bins', 'Waste Analytics', 'Collections', 'Sensors')`,
    );

    await queryRunner.query(
      `DROP INDEX IF EXISTS "public"."IDX_b723adb10f3c89ba3e9c41e215"`,
    );

    await queryRunner.query(
      `ALTER TABLE "cms_products" ADD "category" "public"."cms_products_category_enum" NOT NULL DEFAULT 'Smart Bins'`,
    );
    await queryRunner.query(
      `ALTER TABLE "cms_products" ALTER COLUMN "category" DROP DEFAULT`,
    );

    await queryRunner.query(
      `ALTER TABLE "cms_products" DROP COLUMN "capacity"`,
    );
    await queryRunner.query(
      `DROP TYPE IF EXISTS "public"."cms_products_capacity_enum"`,
    );

    await queryRunner.query(
      `CREATE INDEX "IDX_b723adb10f3c89ba3e9c41e215" ON "cms_products" ("category", "status")`,
    );
  }
}
