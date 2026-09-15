import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Drops the `news`/`announcement` members of `cms_contents_type_enum` —
 * those content types were never reachable from the admin UI (the create
 * form's type selector that could set them was removed before shipping) and
 * the product decision is to only ever support `page` content, since the
 * Home page's "New Arrival" section already covers that need.
 */
export class RemoveCmsContentNewsAnnouncementType1788420000000 implements MigrationInterface {
  name = 'RemoveCmsContentNewsAnnouncementType1788420000000';

  private async enumLabels(queryRunner: QueryRunner): Promise<string[]> {
    const rows = (await queryRunner.query(
      `SELECT e.enumlabel FROM pg_enum e
       JOIN pg_type t ON t.oid = e.enumtypid
       WHERE t.typname = 'cms_contents_type_enum'`,
    )) as { enumlabel: string }[];
    return rows.map((row) => row.enumlabel);
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    const labels = await this.enumLabels(queryRunner);
    if (!labels.includes('news') && !labels.includes('announcement')) return;

    await queryRunner.query(
      `DELETE FROM "cms_contents" WHERE "type" IN ('news', 'announcement')`,
    );

    await queryRunner.query(
      `ALTER TYPE "public"."cms_contents_type_enum" RENAME TO "cms_contents_type_enum_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."cms_contents_type_enum" AS ENUM('page')`,
    );
    await queryRunner.query(
      `ALTER TABLE "cms_contents" ALTER COLUMN "type" TYPE "public"."cms_contents_type_enum" USING "type"::text::"public"."cms_contents_type_enum"`,
    );
    await queryRunner.query(`DROP TYPE "public"."cms_contents_type_enum_old"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const labels = await this.enumLabels(queryRunner);
    if (labels.includes('news') && labels.includes('announcement')) return;

    await queryRunner.query(
      `ALTER TYPE "public"."cms_contents_type_enum" RENAME TO "cms_contents_type_enum_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."cms_contents_type_enum" AS ENUM('page', 'news', 'announcement')`,
    );
    await queryRunner.query(
      `ALTER TABLE "cms_contents" ALTER COLUMN "type" TYPE "public"."cms_contents_type_enum" USING "type"::text::"public"."cms_contents_type_enum"`,
    );
    await queryRunner.query(`DROP TYPE "public"."cms_contents_type_enum_old"`);
  }
}
