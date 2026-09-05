import { MigrationInterface, QueryRunner } from 'typeorm';

export class BackfillCollectorDistricts1788337100000 implements MigrationInterface {
  name = 'BackfillCollectorDistricts1788337100000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. For collectors whose district is NULL or empty, extract from route pattern (e.g. "Route 01 - Daun Penh" -> "Daun Penh")
    await queryRunner.query(`
      UPDATE users
      SET district = TRIM(SUBSTRING(location FROM ' - (.*)$'))
      WHERE role = 'collector'
        AND (district IS NULL OR TRIM(district) = '')
        AND location LIKE '% - %'
    `);

    // 2. Direct match known districts in location if format differs
    const districts = [
      'Daun Penh',
      'Chamkar Mon',
      'Toul Kork',
      '7 Makara',
      'Sen Sok',
      'Meanchey',
      'Chroy Changvar',
      'Boeung Keng Kang',
      'Por Senchey',
      'Dangkao',
      'Russey Keo',
      'Chbar Ampov',
    ];

    for (const d of districts) {
      await queryRunner.query(`
        UPDATE users
        SET district = '${d}'
        WHERE role = 'collector'
          AND (district IS NULL OR TRIM(district) = '')
          AND location ILIKE '%${d}%'
      `);
    }

    // 3. Trim all user districts
    await queryRunner.query(`
      UPDATE users SET district = TRIM(district)
      WHERE district IS NOT NULL AND district != TRIM(district)
    `);

    // 4. Set empty-string districts to NULL
    await queryRunner.query(`
      UPDATE users SET district = NULL WHERE TRIM(district) = ''
    `);
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  public async down(queryRunner: QueryRunner): Promise<void> {
    void queryRunner;
  }
}
