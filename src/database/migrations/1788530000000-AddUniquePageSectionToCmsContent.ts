import { MigrationInterface, QueryRunner } from 'typeorm';

const CONSTRAINT_NAME = 'UQ_cms_contents_page_section';
const DUPLICATE_SUFFIX = '-duplicate-';

/**
 * Adds a unique `(page, section)` constraint to `cms_contents`.
 *
 * The public site resolves a page section by matching that exact pair, so two
 * rows for the same pair make the rendered content ambiguous. Nothing in the
 * database prevented that: the admin client filtered already-used sections out
 * of its picker and re-read the list just before saving, but both checks are
 * separate from the POST that follows them, so two admins creating the same
 * section concurrently could both pass and both insert. This constraint is the
 * only place that race can be decided; `CmsService` maps the unique violation
 * to a 409.
 *
 * A deployed database can already hold duplicates created before this, so `up`
 * re-keys the extra rows instead of deleting them — content an admin wrote is
 * not something a migration should destroy. Per `(page, section)` group it
 * keeps the row the public site is showing right now (a published row before a
 * draft/unpublished one, then the oldest, matching `findPublishedContent`'s
 * `section ASC, createdAt ASC` and the client's first-match lookup) and moves
 * every other row to `<section>-duplicate-<id>`. Those rows keep all their
 * content and stay visible in the admin content list — where the editor
 * already flags a section key the page no longer defines — but no longer
 * collide, and the public site ignores them since the key matches no section.
 */
export class AddUniquePageSectionToCmsContent1788530000000 implements MigrationInterface {
  name = 'AddUniquePageSectionToCmsContent1788530000000';

  private async hasConstraint(queryRunner: QueryRunner): Promise<boolean> {
    const rows = (await queryRunner.query(
      `SELECT 1 FROM pg_constraint WHERE conname = $1`,
      [CONSTRAINT_NAME],
    )) as unknown[];
    return rows.length > 0;
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    const table = await queryRunner.getTable('cms_contents');
    if (!table) return;
    if (await this.hasConstraint(queryRunner)) return;

    // `section` is varchar(255); the re-keyed value must still fit, so the
    // original key is truncated to leave room for the suffix and the uuid.
    await queryRunner.query(
      `UPDATE "cms_contents" AS c
          SET "section" = left(c."section", 200) || $1 || c."id"::text
         FROM (
           SELECT "id",
                  row_number() OVER (
                    PARTITION BY "page", "section"
                    ORDER BY ("status" = 'published') DESC, "created_at" ASC, "id" ASC
                  ) AS rank
             FROM "cms_contents"
         ) AS ranked
        WHERE ranked."id" = c."id" AND ranked.rank > 1`,
      [DUPLICATE_SUFFIX],
    );

    await queryRunner.query(
      `ALTER TABLE "cms_contents"
         ADD CONSTRAINT "${CONSTRAINT_NAME}" UNIQUE ("page", "section")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const table = await queryRunner.getTable('cms_contents');
    if (!table) return;
    if (!(await this.hasConstraint(queryRunner))) return;

    await queryRunner.query(
      `ALTER TABLE "cms_contents" DROP CONSTRAINT "${CONSTRAINT_NAME}"`,
    );

    // Restore the section keys `up` moved aside. Truncation there is not
    // reversible, so a key longer than 200 characters stays truncated — the
    // suffix and uuid are what this strips.
    await queryRunner.query(
      `UPDATE "cms_contents"
          SET "section" = regexp_replace("section", $1, '')
        WHERE "section" ~ $1`,
      [
        `${DUPLICATE_SUFFIX}[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`,
      ],
    );
  }
}
