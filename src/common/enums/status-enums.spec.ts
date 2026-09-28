import { BinStatusEnum } from './bin-status.enum';
import { MaintenanceStatus } from './maintenance-status.enum';
import { BinStatusEnum as BinStatusSource } from '../../modules/bins/entities/bin-status.entity';
import { MaintenanceStatus as MaintenanceStatusSource } from '../../modules/maintenance-requests/entities/maintenance-request.entity';

describe('common status enum re-exports', () => {
  it('re-exports BinStatusEnum from the bins entity', () => {
    expect(BinStatusEnum).toBe(BinStatusSource);
    expect(BinStatusEnum.FULL).toBe('full');
  });

  it('re-exports MaintenanceStatus from the maintenance-request entity', () => {
    expect(MaintenanceStatus).toBe(MaintenanceStatusSource);
    expect(MaintenanceStatus.IN_PROGRESS).toBe('in_progress');
  });
});
