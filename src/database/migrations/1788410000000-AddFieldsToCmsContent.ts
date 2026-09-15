import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds `cms_contents.fields` (jsonb, nullable) so a content record can carry
 * an arbitrary per-field map (gallery/cards/products/faqs references, etc.)
 * alongside the existing flat heading/body/image columns. The flat columns
 * stay as the derived "legacy" summary the public site and content list
 * already read; `fields` is the admin editor's full per-section state.
 */
export class AddFieldsToCmsContent1788410000000 implements MigrationInterface {
  name = 'AddFieldsToCmsContent1788410000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const table = await queryRunner.getTable('cms_contents');
    if (!table) return;

    const hasFields = table.columns.some((c) => c.name === 'fields');
    if (hasFields) return;

    await queryRunner.query(
      `ALTER TABLE "cms_contents" ADD "fields" jsonb`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const table = await queryRunner.getTable('cms_contents');
    if (!table) return;

    const hasFields = table.columns.some((c) => c.name === 'fields');
    if (!hasFields) return;

    await queryRunner.query(`ALTER TABLE "cms_contents" DROP COLUMN "fields"`);
  }
}
