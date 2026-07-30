import { MigrationInterface, QueryRunner } from 'typeorm';

export class EnhanceFiveCoreTablesMigrationSafety1785319000000
  implements MigrationInterface
{
  name = 'EnhanceFiveCoreTablesMigrationSafety1785319000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Fix Issue 3: Backfill station coordinates & location name into smart_bins before station reference removal
    await queryRunner.query(`
      DO $$ 
      BEGIN 
          IF EXISTS (SELECT FROM information_schema.tables WHERE table_name = 'stations') AND
             EXISTS (SELECT FROM information_schema.columns WHERE table_name = 'smart_bins' AND column_name = 'station_id') THEN
              UPDATE "smart_bins" sb
              SET 
                "latitude" = COALESCE(sb."latitude", st."latitude"),
                "longitude" = COALESCE(sb."longitude", st."longitude"),
                "location_name" = COALESCE(sb."location_name", st."name")
              FROM "stations" st
              WHERE sb."station_id" = st."id";
          END IF;
      END $$;
    `);

    // Fix Issue 2: Copy latest collection time from collection_logs into bin_statuses before log table removal
    await queryRunner.query(`
      DO $$ 
      BEGIN 
          IF EXISTS (SELECT FROM information_schema.tables WHERE table_name = 'collection_logs') THEN
              UPDATE "bin_statuses" bs
              SET "last_collected_at" = sub.max_collected
              FROM (
                  SELECT "bin_id", MAX("collected_at") as max_collected
                  FROM "collection_logs"
                  GROUP BY "bin_id"
              ) sub
              WHERE bs."bin_id" = sub."bin_id";
          END IF;
      END $$;
    `);

    // Fix Issue 1: Clean up and re-map obsolete alert types before enum modification
    await queryRunner.query(`
      DO $$ 
      BEGIN 
          IF EXISTS (SELECT FROM information_schema.tables WHERE table_name = 'alerts') THEN
              UPDATE "alerts" 
              SET "type" = 'bin_offline' 
              WHERE "type"::text NOT IN ('bin_warning', 'bin_full', 'bin_offline', 'battery_low', 'sensor_fault', 'damage_reported');
          END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Revert alert remappings if necessary or perform safe rollback checks
    await queryRunner.query(`
      DO $$
      BEGIN
          -- Optional rollback operations for data backfills
          NULL;
      END $$;
    `);
  }
}
