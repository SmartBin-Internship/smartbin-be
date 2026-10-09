import { MigrationInterface, QueryRunner } from 'typeorm';

const TABLES = ['cms_contents', 'cms_products', 'cms_faqs'] as const;

/**
 * Adds `translations` (jsonb, default `{}`) to the three CMS tables so the
 * public website can be served in Khmer and Chinese as well as English.
 *
 * English keeps living in each table's existing columns — it is the source
 * language and always complete — and `translations` holds optional per-locale
 * overlays (`{ "km": { ... }, "zh": { ... } }`) that `/public/*?lang=` merges
 * over it. Existing rows get `{}`, i.e. no translations yet, so every locale
 * renders exactly the English it did before this migration.
 */
export class AddTranslationsToCms1788580000000 implements MigrationInterface {
  name = 'AddTranslationsToCms1788580000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const tableName of TABLES) {
      const table = await queryRunner.getTable(tableName);
      if (!table || table.columns.some((c) => c.name === 'translations')) {
        continue;
      }
      await queryRunner.query(
        `ALTER TABLE "${tableName}" ADD "translations" jsonb NOT NULL DEFAULT '{}'`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const tableName of TABLES) {
      const table = await queryRunner.getTable(tableName);
      if (!table || !table.columns.some((c) => c.name === 'translations')) {
        continue;
      }
      await queryRunner.query(
        `ALTER TABLE "${tableName}" DROP COLUMN "translations"`,
      );
    }
  }
}
