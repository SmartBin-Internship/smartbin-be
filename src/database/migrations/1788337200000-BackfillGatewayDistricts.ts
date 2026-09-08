import { MigrationInterface, QueryRunner } from 'typeorm';

export class BackfillGatewayDistricts1788337200000 implements MigrationInterface {
  name = 'BackfillGatewayDistricts1788337200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Backfill gateways.district from connected non-deleted smart_bins (using most frequent non-empty district)
    await queryRunner.query(`
      UPDATE gateways g
      SET district = sub.district
      FROM (
        SELECT gateway_id, district
        FROM (
          SELECT
            gateway_id,
            district,
            ROW_NUMBER() OVER (
              PARTITION BY gateway_id
              ORDER BY COUNT(*) DESC, district ASC
            ) AS rn
          FROM smart_bins
          WHERE gateway_id IS NOT NULL
            AND district IS NOT NULL
            AND TRIM(district) != ''
            AND deleted_at IS NULL
          GROUP BY gateway_id, district
        ) ranked
        WHERE rn = 1
      ) sub
      WHERE g.id = sub.gateway_id
        AND (g.district IS NULL OR TRIM(g.district) = '')
    `);

    // 2. Fallback for gateways without active bins: backfill from soft-deleted smart_bins
    await queryRunner.query(`
      UPDATE gateways g
      SET district = sub.district
      FROM (
        SELECT gateway_id, district
        FROM (
          SELECT
            gateway_id,
            district,
            ROW_NUMBER() OVER (
              PARTITION BY gateway_id
              ORDER BY COUNT(*) DESC, district ASC
            ) AS rn
          FROM smart_bins
          WHERE gateway_id IS NOT NULL
            AND district IS NOT NULL
            AND TRIM(district) != ''
          GROUP BY gateway_id, district
        ) ranked
        WHERE rn = 1
      ) sub
      WHERE g.id = sub.gateway_id
        AND (g.district IS NULL OR TRIM(g.district) = '')
    `);

    // 3. For remaining unassigned gateways, match known districts & landmarks from location_name, name, and description
    // Daun Penh landmarks
    await queryRunner.query(`
      UPDATE gateways
      SET district = 'Daun Penh'
      WHERE (district IS NULL OR TRIM(district) = '')
        AND (
          location_name ILIKE '%Daun Penh%'
          OR name ILIKE '%Daun Penh%'
          OR description ILIKE '%Daun Penh%'
          OR location_name ILIKE '%Central Market%'
          OR name ILIKE '%Central Market%'
          OR description ILIKE '%Central Market%'
          OR location_name ILIKE '%Royal Palace%'
          OR name ILIKE '%Royal Palace%'
          OR description ILIKE '%Royal Palace%'
          OR location_name ILIKE '%Riverside Walk%'
          OR name ILIKE '%Riverside Walk%'
          OR description ILIKE '%Riverside Walk%'
        )
    `);

    // Chamkar Mon landmarks
    await queryRunner.query(`
      UPDATE gateways
      SET district = 'Chamkar Mon'
      WHERE (district IS NULL OR TRIM(district) = '')
        AND (
          location_name ILIKE '%Chamkar Mon%'
          OR name ILIKE '%Chamkar Mon%'
          OR description ILIKE '%Chamkar Mon%'
          OR location_name ILIKE '%Chamkarmon%'
          OR name ILIKE '%Chamkarmon%'
          OR description ILIKE '%Chamkarmon%'
          OR location_name ILIKE '%Independence Monument%'
          OR name ILIKE '%Independence Monument%'
          OR description ILIKE '%Independence Monument%'
          OR location_name ILIKE '%Norodom%'
          OR name ILIKE '%Norodom%'
          OR description ILIKE '%Norodom%'
          OR location_name ILIKE '%Tuol Sleng%'
          OR name ILIKE '%Tuol Sleng%'
          OR description ILIKE '%Tuol Sleng%'
          OR location_name ILIKE '%Diamond Island%'
          OR name ILIKE '%Diamond Island%'
          OR description ILIKE '%Diamond Island%'
          OR location_name ILIKE '%Koh Pich%'
          OR name ILIKE '%Koh Pich%'
          OR description ILIKE '%Koh Pich%'
        )
    `);

    // Other known municipal districts
    const districtPatterns: Array<{ name: string; patterns: string[] }> = [
      { name: 'Sen Sok', patterns: ['%Sen Sok%'] },
      { name: 'Chbar Ampov', patterns: ['%Chbar Ampov%'] },
      { name: 'Toul Kork', patterns: ['%Toul Kork%', '%Tuol Kork%'] },
      { name: '7 Makara', patterns: ['%7 Makara%', '%Prampi Makara%'] },
      { name: 'Boeung Keng Kang', patterns: ['%Boeung Keng Kang%', '%BKK%'] },
      { name: 'Meanchey', patterns: ['%Meanchey%', '%Mean Chey%'] },
      { name: 'Chroy Changvar', patterns: ['%Chroy Changvar%'] },
      { name: 'Por Senchey', patterns: ['%Por Senchey%', '%Pur Senchey%'] },
      { name: 'Dangkao', patterns: ['%Dangkao%'] },
      { name: 'Russey Keo', patterns: ['%Russey Keo%', '%Russei Keo%'] },
    ];

    for (const item of districtPatterns) {
      const conditions = item.patterns
        .map(
          (p) =>
            `(location_name ILIKE '${p}' OR name ILIKE '${p}' OR description ILIKE '${p}')`,
        )
        .join(' OR ');

      await queryRunner.query(`
        UPDATE gateways
        SET district = '${item.name}'
        WHERE (district IS NULL OR TRIM(district) = '')
          AND (${conditions})
      `);
    }

    // 4. Backfill any connected smart_bins whose district is still empty from newly populated gateways
    await queryRunner.query(`
      UPDATE smart_bins b
      SET district = g.district
      FROM gateways g
      WHERE b.gateway_id = g.id
        AND (b.district IS NULL OR TRIM(b.district) = '')
        AND g.district IS NOT NULL
        AND TRIM(g.district) != ''
    `);

    // 5. Canonicalize district strings: trim whitespace
    await queryRunner.query(`
      UPDATE gateways SET district = TRIM(district)
      WHERE district IS NOT NULL AND district != TRIM(district)
    `);

    // 6. Set empty-string districts to NULL for consistency
    await queryRunner.query(`
      UPDATE gateways SET district = NULL WHERE TRIM(district) = ''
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
