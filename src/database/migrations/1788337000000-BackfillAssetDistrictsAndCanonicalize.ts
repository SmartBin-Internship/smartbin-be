import { MigrationInterface, QueryRunner } from 'typeorm';

export class BackfillAssetDistrictsAndCanonicalize1788337000000 implements MigrationInterface {
  name = 'BackfillAssetDistrictsAndCanonicalize1788337000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Backfill smart_bins.district from connected gateway
    await queryRunner.query(`
      UPDATE smart_bins b
      SET district = g.district
      FROM gateways g
      WHERE b.gateway_id = g.id
        AND (b.district IS NULL OR TRIM(b.district) = '')
        AND g.district IS NOT NULL
        AND TRIM(g.district) != ''
    `);

    // 2. Parse known landmarks from location_name for remaining unassigned bins
    // Daun Penh landmarks
    await queryRunner.query(`
      UPDATE smart_bins
      SET district = 'Daun Penh'
      WHERE (district IS NULL OR TRIM(district) = '')
        AND (
          location_name ILIKE '%Daun Penh%'
          OR location_name ILIKE '%Central Market%'
          OR location_name ILIKE '%Royal Palace%'
          OR location_name ILIKE '%Riverside Walk%'
        )
    `);

    // Chamkar Mon landmarks
    await queryRunner.query(`
      UPDATE smart_bins
      SET district = 'Chamkar Mon'
      WHERE (district IS NULL OR TRIM(district) = '')
        AND (
          location_name ILIKE '%Chamkar Mon%'
          OR location_name ILIKE '%Chamkarmon%'
          OR location_name ILIKE '%Independence Monument%'
          OR location_name ILIKE '%Norodom%'
          OR location_name ILIKE '%Tuol Sleng%'
          OR location_name ILIKE '%Diamond Island%'
          OR location_name ILIKE '%Koh Pich%'
        )
    `);

    // Sen Sok
    await queryRunner.query(`
      UPDATE smart_bins
      SET district = 'Sen Sok'
      WHERE (district IS NULL OR TRIM(district) = '')
        AND location_name ILIKE '%Sen Sok%'
    `);

    // Chbar Ampov
    await queryRunner.query(`
      UPDATE smart_bins
      SET district = 'Chbar Ampov'
      WHERE (district IS NULL OR TRIM(district) = '')
        AND location_name ILIKE '%Chbar Ampov%'
    `);

    // 3. Canonicalize existing district strings: trim whitespace
    await queryRunner.query(`
      UPDATE smart_bins SET district = TRIM(district)
      WHERE district IS NOT NULL AND district != TRIM(district)
    `);
    await queryRunner.query(`
      UPDATE gateways SET district = TRIM(district)
      WHERE district IS NOT NULL AND district != TRIM(district)
    `);
    await queryRunner.query(`
      UPDATE users SET district = TRIM(district)
      WHERE district IS NOT NULL AND district != TRIM(district)
    `);

    // 4. Set empty-string districts to NULL for consistency
    await queryRunner.query(`
      UPDATE smart_bins SET district = NULL WHERE TRIM(district) = ''
    `);
    await queryRunner.query(`
      UPDATE gateways SET district = NULL WHERE TRIM(district) = ''
    `);
    await queryRunner.query(`
      UPDATE users SET district = NULL WHERE TRIM(district) = ''
    `);
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  public async down(queryRunner: QueryRunner): Promise<void> {
    // Backfilling is not reversible — the original NULL districts
    // cannot be deterministically reconstructed.
    // This down migration is intentionally left as a no-op.
    void queryRunner;
  }
}
