import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds `version` (int, default 1) to `cms_faqs`, completing the set started by
 * `AddVersionToCmsContentAndCmsProduct1788520000000`.
 *
 * FAQs were left out on the grounds that they are edited one record at a time,
 * but that only rules out the multi-section publish race — not two admins with
 * the same FAQ open. The form submits question, answer and category together,
 * so the later save was overwriting the earlier one's fields with values read
 * before it landed. `CmsService.applyVersionedUpdate` compares this column in
 * an atomic `WHERE id = ? AND version = ?` update and rejects that write with
 * a 409 instead.
 */
export class AddVersionToCmsFaq1788540000000 implements MigrationInterface {
  name = 'AddVersionToCmsFaq1788540000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const table = await queryRunner.getTable('cms_faqs');
    if (!table) return;

    const hasVersion = table.columns.some((c) => c.name === 'version');
    if (hasVersion) return;

    await queryRunner.query(
      `ALTER TABLE "cms_faqs" ADD "version" integer NOT NULL DEFAULT 1`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const table = await queryRunner.getTable('cms_faqs');
    if (!table) return;

    const hasVersion = table.columns.some((c) => c.name === 'version');
    if (!hasVersion) return;

    await queryRunner.query(`ALTER TABLE "cms_faqs" DROP COLUMN "version"`);
  }
}
