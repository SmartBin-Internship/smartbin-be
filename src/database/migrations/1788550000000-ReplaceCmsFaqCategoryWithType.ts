import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Replaces `cms_faqs.category` (General / SmartBin Usage / Collection /
 * Billing / Troubleshooting) with `cms_faqs.type` (general / products /
 * installation / monitoring / collection / support) — see `CmsFaqType` for why
 * the old set was retired.
 *
 * Unlike the analogous product change (`RenameCmsProductCategoryToCapacity`,
 * which collapsed every row to one default because litre sizes could not be
 * derived from the old categories), the old topics do map onto the new ones, so
 * existing rows are carried across rather than reset:
 *
 *   General          -> general
 *   SmartBin Usage   -> products
 *   Collection       -> collection
 *   Billing          -> support     (no billing domain exists; support is the
 *                                    nearest surface that answers such a question)
 *   Troubleshooting  -> support
 *
 * `down()` reverses this, but lossily: `support` cannot be split back into
 * `Billing` vs `Troubleshooting`, so it returns as `Troubleshooting`, and
 * `installation` / `monitoring` have no pre-existing equivalent and fall back to
 * `General`.
 */
export class ReplaceCmsFaqCategoryWithType1788550000000 implements MigrationInterface {
  name = 'ReplaceCmsFaqCategoryWithType1788550000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const table = await queryRunner.getTable('cms_faqs');
    if (!table) return;

    const hasCategory = table.columns.some((c) => c.name === 'category');
    const hasType = table.columns.some((c) => c.name === 'type');
    if (hasType || !hasCategory) return;

    await queryRunner.query(
      `CREATE TYPE "public"."cms_faqs_type_enum" AS ENUM('general', 'products', 'installation', 'monitoring', 'collection', 'support')`,
    );

    await queryRunner.query(
      `DROP INDEX IF EXISTS "public"."IDX_601f9422fc46d0f94bcc9b4578"`,
    );

    // Added with a default so the NOT NULL column can land on existing rows,
    // then backfilled from `category` before the default is dropped.
    await queryRunner.query(
      `ALTER TABLE "cms_faqs" ADD "type" "public"."cms_faqs_type_enum" NOT NULL DEFAULT 'general'`,
    );
    await queryRunner.query(
      `UPDATE "cms_faqs" SET "type" = (CASE "category"::text
         WHEN 'SmartBin Usage' THEN 'products'
         WHEN 'Collection' THEN 'collection'
         WHEN 'Billing' THEN 'support'
         WHEN 'Troubleshooting' THEN 'support'
         ELSE 'general'
       END)::"public"."cms_faqs_type_enum"`,
    );
    await queryRunner.query(
      `ALTER TABLE "cms_faqs" ALTER COLUMN "type" DROP DEFAULT`,
    );

    await queryRunner.query(`ALTER TABLE "cms_faqs" DROP COLUMN "category"`);
    await queryRunner.query(
      `DROP TYPE IF EXISTS "public"."cms_faqs_category_enum"`,
    );

    await queryRunner.query(
      `CREATE INDEX "IDX_601f9422fc46d0f94bcc9b4578" ON "cms_faqs" ("type", "status")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const table = await queryRunner.getTable('cms_faqs');
    if (!table) return;

    const hasType = table.columns.some((c) => c.name === 'type');
    if (!hasType) return;

    await queryRunner.query(
      `CREATE TYPE "public"."cms_faqs_category_enum" AS ENUM('General', 'SmartBin Usage', 'Collection', 'Billing', 'Troubleshooting')`,
    );

    await queryRunner.query(
      `DROP INDEX IF EXISTS "public"."IDX_601f9422fc46d0f94bcc9b4578"`,
    );

    await queryRunner.query(
      `ALTER TABLE "cms_faqs" ADD "category" "public"."cms_faqs_category_enum" NOT NULL DEFAULT 'General'`,
    );
    await queryRunner.query(
      `UPDATE "cms_faqs" SET "category" = (CASE "type"::text
         WHEN 'products' THEN 'SmartBin Usage'
         WHEN 'collection' THEN 'Collection'
         WHEN 'support' THEN 'Troubleshooting'
         ELSE 'General'
       END)::"public"."cms_faqs_category_enum"`,
    );
    await queryRunner.query(
      `ALTER TABLE "cms_faqs" ALTER COLUMN "category" DROP DEFAULT`,
    );

    await queryRunner.query(`ALTER TABLE "cms_faqs" DROP COLUMN "type"`);
    await queryRunner.query(
      `DROP TYPE IF EXISTS "public"."cms_faqs_type_enum"`,
    );

    await queryRunner.query(
      `CREATE INDEX "IDX_601f9422fc46d0f94bcc9b4578" ON "cms_faqs" ("category", "status")`,
    );
  }
}
