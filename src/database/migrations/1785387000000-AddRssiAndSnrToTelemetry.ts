import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

export class AddRssiAndSnrToTelemetry1785387000000 implements MigrationInterface {
  name = 'AddRssiAndSnrToTelemetry1785387000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const binStatusesTable = await queryRunner.getTable('bin_statuses');
    if (binStatusesTable) {
      if (!binStatusesTable.columns.find((c) => c.name === 'rssi')) {
        await queryRunner.addColumn(
          'bin_statuses',
          new TableColumn({
            name: 'rssi',
            type: 'integer',
            isNullable: true,
          }),
        );
      }

      if (!binStatusesTable.columns.find((c) => c.name === 'snr')) {
        await queryRunner.addColumn(
          'bin_statuses',
          new TableColumn({
            name: 'snr',
            type: 'numeric',
            precision: 5,
            scale: 2,
            isNullable: true,
          }),
        );
      }
    }

    const sensorReadingsTable = await queryRunner.getTable('sensor_readings');
    if (sensorReadingsTable) {
      if (!sensorReadingsTable.columns.find((c) => c.name === 'rssi')) {
        await queryRunner.addColumn(
          'sensor_readings',
          new TableColumn({
            name: 'rssi',
            type: 'integer',
            isNullable: true,
          }),
        );
      }

      if (!sensorReadingsTable.columns.find((c) => c.name === 'snr')) {
        await queryRunner.addColumn(
          'sensor_readings',
          new TableColumn({
            name: 'snr',
            type: 'numeric',
            precision: 5,
            scale: 2,
            isNullable: true,
          }),
        );
      }
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const sensorReadingsTable = await queryRunner.getTable('sensor_readings');
    if (sensorReadingsTable) {
      if (sensorReadingsTable.columns.find((c) => c.name === 'snr')) {
        await queryRunner.dropColumn('sensor_readings', 'snr');
      }
      if (sensorReadingsTable.columns.find((c) => c.name === 'rssi')) {
        await queryRunner.dropColumn('sensor_readings', 'rssi');
      }
    }

    const binStatusesTable = await queryRunner.getTable('bin_statuses');
    if (binStatusesTable) {
      if (binStatusesTable.columns.find((c) => c.name === 'snr')) {
        await queryRunner.dropColumn('bin_statuses', 'snr');
      }
      if (binStatusesTable.columns.find((c) => c.name === 'rssi')) {
        await queryRunner.dropColumn('bin_statuses', 'rssi');
      }
    }
  }
}
