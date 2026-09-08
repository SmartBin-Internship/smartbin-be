import { MigrationInterface, QueryRunner } from 'typeorm';

export class BackfillOwnerDistricts1788337300000 implements MigrationInterface {
  name = 'BackfillOwnerDistricts1788337300000';

  public async up(queryRunner: QueryRunner): Promise<void> {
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
        WHERE role = 'owner'
          AND (district IS NULL OR TRIM(district) = '')
          AND location ILIKE '%${d}%'
      `);
    }

    // Trim all user districts
    await queryRunner.query(`
      UPDATE users SET district = TRIM(district)
      WHERE district IS NOT NULL AND district != TRIM(district)
    `);

    // Set empty-string districts to NULL
    await queryRunner.query(`
      UPDATE users SET district = NULL WHERE TRIM(district) = ''
    `);
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  public async down(queryRunner: QueryRunner): Promise<void> {
    void queryRunner;
  }
}
