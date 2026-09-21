import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds `version` (int, default 1) to `cms_contents` and `cms_products` — the
 * optimistic-concurrency token `CmsService.applyVersionedUpdate` compares in
 * an atomic `WHERE id = ? AND version = ?` update, so two admins editing the
 * same record can no longer silently overwrite each other.
 */
export class AddVersionToCmsContentAndCmsProduct1788520000000 implements MigrationInterface {
  name = 'AddVersionToCmsContentAndCmsProduct1788520000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const tableName of ['cms_contents', 'cms_products']) {
      const table = await queryRunner.getTable(tableName);
      if (!table) continue;

      const hasVersion = table.columns.some((c) => c.name === 'version');
      if (hasVersion) continue;

      await queryRunner.query(
        `ALTER TABLE "${tableName}" ADD "version" integer NOT NULL DEFAULT 1`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const tableName of ['cms_contents', 'cms_products']) {
      const table = await queryRunner.getTable(tableName);
      if (!table) continue;

      const hasVersion = table.columns.some((c) => c.name === 'version');
      if (!hasVersion) continue;

      await queryRunner.query(
        `ALTER TABLE "${tableName}" DROP COLUMN "version"`,
      );
    }
  }
}
