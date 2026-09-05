import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { BadRequestException } from '@nestjs/common';
import { AnalyticsService, RequestUser } from './analytics.service';
import { DateRange, AnalyticsFilterDto } from './dto/analytics-filter.dto';
import { ExportFormat } from './dto/export-report.dto';
import { UserRole } from '../users/entities/user.entity';
import { WASTE_ESTIMATION } from '../../common/constants/waste-metrics.constant';

describe('AnalyticsService', () => {
  let service: AnalyticsService;
  let dataSource: jest.Mocked<Partial<DataSource>>;

  const mockAdminUser: RequestUser = {
    userId: '00000000-0000-0000-0000-000000000000',
    email: 'admin@smartbin.io',
    role: UserRole.SUPER_ADMIN,
  };

  const mockOwnerUser: RequestUser = {
    userId: '11111111-1111-1111-1111-111111111111',
    email: 'owner@smartbin.io',
    role: UserRole.OWNER,
  };

  const mockSubAdminUser: RequestUser = {
    userId: '22222222-2222-2222-2222-222222222222',
    email: 'subadmin@smartbin.io',
    role: UserRole.SUB_ADMIN,
    district: 'District 1',
  };

  const mockSubAdminUnassigned: RequestUser = {
    userId: '33333333-3333-3333-3333-333333333333',
    email: 'subadmin_unassigned@smartbin.io',
    role: UserRole.SUB_ADMIN,
    district: undefined,
  };

  beforeEach(async () => {
    dataSource = {
      query: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AnalyticsService,
        {
          provide: DataSource,
          useValue: dataSource,
        },
      ],
    }).compile();

    service = module.get<AnalyticsService>(AnalyticsService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('getEffectiveOwnerId', () => {
    it('should force ownerId to caller userId if role is OWNER', () => {
      const filter: AnalyticsFilterDto = {
        ownerId: '22222222-2222-2222-2222-222222222222',
      };
      const effectiveId = service.getEffectiveOwnerId(filter, mockOwnerUser);
      expect(effectiveId).toBe(mockOwnerUser.userId);
    });

    it('should allow custom ownerId if role is SUPER_ADMIN', () => {
      const filter: AnalyticsFilterDto = {
        ownerId: '22222222-2222-2222-2222-222222222222',
      };
      const effectiveId = service.getEffectiveOwnerId(filter, mockAdminUser);
      expect(effectiveId).toBe('22222222-2222-2222-2222-222222222222');
    });

    it('should return undefined if SUPER_ADMIN provides no ownerId', () => {
      const filter: AnalyticsFilterDto = {};
      const effectiveId = service.getEffectiveOwnerId(filter, mockAdminUser);
      expect(effectiveId).toBeUndefined();
    });
  });

  describe('getEffectiveDistrict', () => {
    it('should enforce user district for SUB_ADMIN and ignore filter district', () => {
      const filter: AnalyticsFilterDto = { district: 'Foreign District' };
      const result = service.getEffectiveDistrict(filter, mockSubAdminUser);
      expect(result).toEqual({ district: 'District 1', failClosed: false });
    });

    it('should fail closed for SUB_ADMIN without district assigned', () => {
      const filter: AnalyticsFilterDto = { district: 'Any District' };
      const result = service.getEffectiveDistrict(
        filter,
        mockSubAdminUnassigned,
      );
      expect(result).toEqual({ failClosed: true });
    });

    it('should use filter district for SUPER_ADMIN when provided', () => {
      const filter: AnalyticsFilterDto = { district: 'District 2' };
      const result = service.getEffectiveDistrict(filter, mockAdminUser);
      expect(result).toEqual({ district: 'District 2', failClosed: false });
    });

    it('should return no district and failClosed false for SUPER_ADMIN when not provided', () => {
      const filter: AnalyticsFilterDto = {};
      const result = service.getEffectiveDistrict(filter, mockAdminUser);
      expect(result).toEqual({ failClosed: false });
    });
  });

  describe('resolveDateIntervals', () => {
    it('should resolve default 7 days interval when range is not provided', () => {
      const intervals = service.resolveDateIntervals({});
      expect(intervals.durationDays).toBe(7);
      expect(intervals.currentStart).toBeDefined();
      expect(intervals.currentEnd).toBeDefined();
      expect(intervals.prevStart).toBeDefined();
      expect(intervals.prevEnd).toBeDefined();
    });

    it('should resolve preset 24h, 30d, 90d, 1y intervals properly', () => {
      expect(
        service.resolveDateIntervals({ range: DateRange.TWENTY_FOUR_HOURS })
          .durationDays,
      ).toBe(1);
      expect(
        service.resolveDateIntervals({ range: DateRange.THIRTY_DAYS })
          .durationDays,
      ).toBe(30);
      expect(
        service.resolveDateIntervals({ range: DateRange.NINETY_DAYS })
          .durationDays,
      ).toBe(90);
      expect(
        service.resolveDateIntervals({ range: DateRange.ONE_YEAR })
          .durationDays,
      ).toBe(365);
    });

    it('should resolve custom date ranges accurately', () => {
      const filter: AnalyticsFilterDto = {
        startDate: '2026-08-01T00:00:00.000Z',
        endDate: '2026-08-10T00:00:00.000Z',
      };
      const intervals = service.resolveDateIntervals(filter);
      expect(intervals.durationDays).toBe(9);
      expect(intervals.currentStart.toISOString()).toBe(
        '2026-08-01T00:00:00.000Z',
      );
      expect(intervals.currentEnd.toISOString()).toBe(
        '2026-08-10T00:00:00.000Z',
      );
    });

    it('should handle date-only strings and expand endDate to end of day', () => {
      const filter: AnalyticsFilterDto = {
        startDate: '2026-08-01',
        endDate: '2026-08-01',
      };
      const intervals = service.resolveDateIntervals(filter);
      expect(intervals.durationDays).toBe(1);
      expect(intervals.currentStart.toISOString()).toBe(
        '2026-08-01T00:00:00.000Z',
      );
      expect(intervals.currentEnd.toISOString()).toBe(
        '2026-08-01T23:59:59.999Z',
      );
    });

    it('should throw BadRequestException for invalid startDate or endDate', () => {
      expect(() =>
        service.resolveDateIntervals({ startDate: 'invalid-date' }),
      ).toThrow(BadRequestException);

      expect(() =>
        service.resolveDateIntervals({ endDate: 'invalid-date' }),
      ).toThrow(BadRequestException);

      expect(() =>
        service.resolveDateIntervals({
          startDate: '2026-08-20',
          endDate: '2026-08-10',
        }),
      ).toThrow(BadRequestException);
    });
  });

  describe('getPlatformStats', () => {
    it('should return aggregated platform statistics with comparison metrics for admin', async () => {
      (dataSource.query as jest.Mock)
        .mockResolvedValueOnce([
          {
            total_bins: '50',
            available_count: '30',
            warning_count: '10',
            full_count: '5',
            offline_count: '3',
            maintenance_count: '2',
            avg_fill_level: '62',
          },
        ]) // bin status
        .mockResolvedValueOnce([
          {
            total_gateways: '5',
            online_gateways: '4',
            offline_gateways: '1',
          },
        ]) // gateways
        .mockResolvedValueOnce([
          {
            total_owners: '12',
            active_owners: '10',
            total_collectors: '8',
            active_collectors: '7',
          },
        ]) // users
        .mockResolvedValueOnce([{ total_kg: '15000', total_trips: '120' }]) // curr waste
        .mockResolvedValueOnce([{ total_kg: '12000', total_trips: '100' }]) // prev waste
        .mockResolvedValueOnce([
          {
            total_alerts: '25',
            resolved_alerts: '22',
            active_alerts: '3',
            critical_alerts: '5',
            overflows_prevented: '18',
            avg_response_mins: '24',
          },
        ]) // curr alerts
        .mockResolvedValueOnce([
          {
            total_alerts: '20',
            resolved_alerts: '17',
            active_alerts: '3',
            critical_alerts: '4',
            overflows_prevented: '15',
            avg_response_mins: '28',
          },
        ]); // prev alerts

      const result = await service.getPlatformStats(
        { range: DateRange.SEVEN_DAYS },
        mockAdminUser,
      );

      expect(result.smartBins.total).toBe(50);
      expect(result.smartBins.available).toBe(30);
      expect(result.gateways.total).toBe(5);
      expect(result.gateways.onlineRatePct).toBe(80);
      expect(result.users.totalOwners).toBe(12);
      expect(result.wasteAndOperations.totalWasteTons).toBe(15);
      expect(result.wasteAndOperations.wasteTrendPct).toBe(25);
      expect(result.wasteAndOperations.collectionTrips).toBe(120);
      expect(result.wasteAndOperations.overflowsPrevented).toBe(18);
      expect(result.wasteAndOperations.avgResponseTimeMins).toBe(24);
      expect(result.wasteAndOperations.responseDiffMins).toBe(-4);
      expect(result.alerts.resolutionRatePct).toBe(88);
    });

    it('should scope platform stats queries to ownerId for OWNER user', async () => {
      (dataSource.query as jest.Mock)
        .mockResolvedValueOnce([{ total_bins: '5' }])
        .mockResolvedValueOnce([{ total_gateways: '1' }])
        .mockResolvedValueOnce([{ total_owners: '1', active_owners: '1' }])
        .mockResolvedValueOnce([{ total_kg: '2000', total_trips: '10' }])
        .mockResolvedValueOnce([{ total_kg: '1500', total_trips: '8' }])
        .mockResolvedValueOnce([{ total_alerts: '3', resolved_alerts: '3' }])
        .mockResolvedValueOnce([{ total_alerts: '2', resolved_alerts: '2' }]);

      await service.getPlatformStats({}, mockOwnerUser);

      // Verify that query parameters include the caller's owner ID
      const queryCalls = (dataSource.query as jest.Mock).mock.calls;
      expect(queryCalls[0][1]).toContain(mockOwnerUser.userId); // bin status params
      expect(queryCalls[1][1]).toContain(mockOwnerUser.userId); // gateway params
      expect(queryCalls[2][1]).toContain(mockOwnerUser.userId); // user params
    });

    it('should scope platform stats queries to effective district for SUB_ADMIN user', async () => {
      (dataSource.query as jest.Mock)
        .mockResolvedValueOnce([{ total_bins: '10' }])
        .mockResolvedValueOnce([{ total_gateways: '2' }])
        .mockResolvedValueOnce([{ total_owners: '3', active_owners: '3' }])
        .mockResolvedValueOnce([{ total_kg: '4000', total_trips: '20' }])
        .mockResolvedValueOnce([{ total_kg: '3000', total_trips: '15' }])
        .mockResolvedValueOnce([{ total_alerts: '5', resolved_alerts: '5' }])
        .mockResolvedValueOnce([{ total_alerts: '4', resolved_alerts: '4' }]);

      await service.getPlatformStats(
        { district: 'Arbitrary District' },
        mockSubAdminUser,
      );

      const queryCalls = (dataSource.query as jest.Mock).mock.calls;
      expect(queryCalls[0][0]).toContain('b.district');
      expect(queryCalls[0][1]).toContain('district 1');
    });

    it('should return zeroed metrics if SUB_ADMIN has no district assigned', async () => {
      const result = await service.getPlatformStats({}, mockSubAdminUnassigned);
      expect(result.smartBins.total).toBe(0);
      expect(result.gateways.total).toBe(0);
      expect(dataSource.query).not.toHaveBeenCalled();
    });

    it('should construct waste query using documented WASTE_ESTIMATION capacity constant', async () => {
      (dataSource.query as jest.Mock)
        .mockResolvedValueOnce([{ total_bins: '1' }])
        .mockResolvedValueOnce([{ total_gateways: '1' }])
        .mockResolvedValueOnce([{ total_owners: '1' }])
        .mockResolvedValueOnce([{ total_kg: '100', total_trips: '5' }])
        .mockResolvedValueOnce([{ total_kg: '80', total_trips: '4' }])
        .mockResolvedValueOnce([{ total_alerts: '0' }])
        .mockResolvedValueOnce([{ total_alerts: '0' }]);

      await service.getPlatformStats({}, mockAdminUser);

      const queryCalls = (dataSource.query as jest.Mock).mock.calls;
      const wasteQuery = queryCalls[3][0];
      expect(wasteQuery).toContain(
        `${WASTE_ESTIMATION.NOMINAL_BIN_CAPACITY_KG} * (cl.fill_level_before / 100.0)`,
      );
    });
  });

  describe('getDeviceUsage', () => {
    it('should return smartbin and gateway usage distributions and telemetry metrics', async () => {
      (dataSource.query as jest.Mock)
        .mockResolvedValueOnce([
          {
            total_bins: '40',
            fill_0_25: '10',
            fill_26_50: '15',
            fill_51_75: '10',
            fill_76_100: '5',
            battery_high: '25',
            battery_medium: '12',
            battery_low: '3',
            status_available: '25',
            status_warning: '8',
            status_full: '4',
            status_offline: '2',
            status_maintenance: '1',
          },
        ]) // distribution
        .mockResolvedValueOnce([
          {
            id: 'bin-1',
            name: 'Bin 1',
            device_eui: 'EUI001',
            location_name: 'District 1',
            current_fill_level: '85',
            battery_pct: '92',
            status: 'full',
            pickups_count: '14',
            total_kg_collected: '1200.0',
          },
        ]) // top bins
        .mockResolvedValueOnce([
          {
            id: 'gw-1',
            eui: 'GWEUI01',
            name: 'Gateway 1',
            location_name: 'Tower 1',
            is_online: true,
            last_seen_at: new Date(),
            connected_bins_count: '15',
            active_bins_count: '14',
          },
        ]) // gateways
        .mockResolvedValueOnce([
          {
            total_readings: '8500',
            avg_rssi: '-78',
            avg_snr: '9.2',
          },
        ]); // telemetry

      const result = await service.getDeviceUsage(
        { range: DateRange.THIRTY_DAYS },
        mockAdminUser,
      );

      expect(result.smartBins.total).toBe(40);
      expect(result.smartBins.fillLevelDistribution.critical_76_100).toBe(5);
      expect(result.smartBins.topUtilizedBins[0].name).toBe('Bin 1');
      expect(result.gateways.total).toBe(1);
      expect(result.gateways.online).toBe(1);
      expect(result.gateways.avgBinsPerGateway).toBe(15);
      expect(result.telemetry.totalReadings).toBe(8500);
      expect(result.telemetry.avgRssi).toBe(-78);
    });

    it('should scope device usage queries to caller userId for OWNER user', async () => {
      (dataSource.query as jest.Mock)
        .mockResolvedValueOnce([{ total_bins: '4' }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ total_readings: '200' }]);

      await service.getDeviceUsage({}, mockOwnerUser);

      const queryCalls = (dataSource.query as jest.Mock).mock.calls;
      expect(queryCalls[0][1]).toContain(mockOwnerUser.userId);
      expect(queryCalls[1][1]).toContain(mockOwnerUser.userId);
      expect(queryCalls[2][1]).toContain(mockOwnerUser.userId);
      expect(queryCalls[3][1]).toContain(mockOwnerUser.userId);
    });
  });

  describe('getOwnerAnalytics', () => {
    it('should return aggregate owner statistics and owner leaderboard for admin', async () => {
      (dataSource.query as jest.Mock).mockResolvedValueOnce([
        {
          owner_id: 'owner-1',
          owner_name: 'John Doe',
          owner_email: 'john@example.com',
          owner_phone: '+85512345678',
          owner_location: 'Daun Penh',
          is_active: true,
          registered_at: new Date('2026-01-01'),
          total_bins: '10',
          online_bins: '9',
          offline_bins: '1',
          alerting_bins: '2',
          avg_fill_level: '65',
          total_pickups: '45',
          total_waste_kg: '4200.5',
          active_alerts: '1',
          last_collection_at: new Date('2026-08-25'),
        },
      ]);

      const result = await service.getOwnerAnalytics({}, mockAdminUser);

      expect(result.summary.totalOwners).toBe(1);
      expect(result.summary.activeOwners).toBe(1);
      expect(result.summary.totalBinsManaged).toBe(10);
      expect(result.summary.totalWasteCollectedTons).toBe(4.2);
      expect(result.owners[0].name).toBe('John Doe');
      expect(result.owners[0].totalWasteKg).toBe(4200.5);
    });

    it('should strictly filter by caller userId for OWNER user, protecting other owners', async () => {
      (dataSource.query as jest.Mock).mockResolvedValueOnce([
        {
          owner_id: mockOwnerUser.userId,
          owner_name: 'Jane Owner',
          owner_email: 'jane@owner.io',
          is_active: true,
          total_bins: 5,
        },
      ]);

      await service.getOwnerAnalytics(
        { ownerId: 'other-owner-id' },
        mockOwnerUser,
      );

      const queryCalls = (dataSource.query as jest.Mock).mock.calls;
      const params = queryCalls[0][1];
      expect(params).toContain(mockOwnerUser.userId);
      expect(params).not.toContain('other-owner-id');
    });
  });

  describe('getPlatformPerformance', () => {
    it('should calculate MTTR, overflow prevention, alert resolution and collection efficiency', async () => {
      (dataSource.query as jest.Mock)
        .mockResolvedValueOnce([
          {
            total_alerts: '30',
            resolved_alerts: '27',
            overflows_prevented: '20',
            avg_response_mins: '18',
            critical_total: '6',
            critical_resolved: '6',
            high_total: '10',
            high_resolved: '9',
            medium_total: '10',
            medium_resolved: '9',
            low_total: '4',
            low_resolved: '3',
          },
        ]) // curr performance alerts
        .mockResolvedValueOnce([
          {
            total_alerts: '25',
            resolved_alerts: '20',
            overflows_prevented: '15',
            avg_response_mins: '25',
            critical_total: '5',
            critical_resolved: '4',
            high_total: '8',
            high_resolved: '7',
            medium_total: '8',
            medium_resolved: '6',
            low_total: '4',
            low_resolved: '3',
          },
        ]) // prev performance alerts
        .mockResolvedValueOnce([
          {
            total_collections: '100',
            avg_fill_before: '84',
            optimal_collections: '82',
            standard_collections: '14',
            premature_collections: '4',
          },
        ]) // curr collection efficiency
        .mockResolvedValueOnce([
          {
            total_collections: '90',
            avg_fill_before: '80',
            optimal_collections: '70',
            standard_collections: '15',
            premature_collections: '5',
          },
        ]) // prev collection efficiency
        .mockResolvedValueOnce([
          {
            total_packets: '12000',
            avg_rssi: '-72',
            avg_snr: '10.5',
          },
        ]); // telemetry

      const result = await service.getPlatformPerformance(
        { range: DateRange.SEVEN_DAYS },
        mockAdminUser,
      );

      expect(result.overflowPrevention.overflowsPrevented).toBe(20);
      expect(result.responseTime.avgResponseTimeMins).toBe(18);
      expect(result.responseTime.diffMins).toBe(-7);
      expect(result.alertResolution.resolutionRatePct).toBe(90);
      expect(result.alertResolution.bySeverity.critical.resolved).toBe(6);
      expect(result.collectionEfficiency.efficiencyRatePct).toBe(82);
      expect(result.telemetryQuality.signalQuality).toBe('Excellent');
    });
  });

  describe('getKpiSummary', () => {
    it('should return KPI cards and trends scoped to user', async () => {
      (dataSource.query as jest.Mock)
        .mockResolvedValueOnce([{ total_kg: '6000' }])
        .mockResolvedValueOnce([{ total_kg: '5000' }])
        .mockResolvedValueOnce([{ total_trips: '50' }])
        .mockResolvedValueOnce([{ total_trips: '45' }])
        .mockResolvedValueOnce([{ overflows_prevented: '10' }])
        .mockResolvedValueOnce([{ overflows_prevented: '8' }])
        .mockResolvedValueOnce([{ avg_response_mins: '15' }])
        .mockResolvedValueOnce([{ avg_response_mins: '20' }]);

      const result = await service.getKpiSummary({}, mockOwnerUser);
      expect(result.wasteCollected).toBe('6 Tons');
      expect(result.collectionsDone).toBe(50);
      expect(result.overflowPrevented).toBe(10);
      expect(result.avgPickupTime).toBe('15 mins');

      const queryCalls = (dataSource.query as jest.Mock).mock.calls;
      expect(queryCalls[0][1]).toContain(mockOwnerUser.userId);
    });
  });

  describe('getWeeklyTrends', () => {
    it('should return daily fill level and pickup trend', async () => {
      (dataSource.query as jest.Mock).mockResolvedValueOnce([
        { day_date: '2026-08-25', avg_fill: 55, pickup_count: 4 },
        { day_date: '2026-08-26', avg_fill: 70, pickup_count: 6 },
      ]);

      const result = await service.getWeeklyTrends({}, mockOwnerUser);
      expect(result).toHaveLength(2);
      expect(result[0].fillLevel).toBe(55);
      expect(result[0].pickups).toBe(4);
    });
  });

  describe('getDistrictAnalytics', () => {
    it('should return district level aggregated stats', async () => {
      (dataSource.query as jest.Mock).mockResolvedValueOnce([
        {
          district: 'Daun Penh',
          total_bins: 15,
          avg_fill_level: 80,
          total_pickups: 35,
        },
      ]);

      const result = await service.getDistrictAnalytics({}, mockOwnerUser);
      expect(result).toHaveLength(1);
      expect(result[0].district).toBe('Daun Penh');
      expect(result[0].status).toBe('Critical');
    });
  });

  describe('exportReport', () => {
    it('should generate CSV export stream with all formatted analytics sections', async () => {
      // Mock for all 6 parallel calls inside exportReport
      (dataSource.query as jest.Mock)
        // getPlatformStats
        .mockResolvedValueOnce([{ total_bins: 10 }])
        .mockResolvedValueOnce([{ total_gateways: 2 }])
        .mockResolvedValueOnce([{ total_owners: 3 }])
        .mockResolvedValueOnce([{ total_kg: 5000, total_trips: 40 }])
        .mockResolvedValueOnce([{ total_kg: 4000, total_trips: 35 }])
        .mockResolvedValueOnce([
          {
            total_alerts: 10,
            resolved_alerts: 9,
            overflows_prevented: 8,
            avg_response_mins: 15,
          },
        ])
        .mockResolvedValueOnce([
          {
            total_alerts: 8,
            resolved_alerts: 7,
            overflows_prevented: 6,
            avg_response_mins: 20,
          },
        ])
        // getDeviceUsage
        .mockResolvedValueOnce([
          {
            total_bins: 10,
            fill_0_25: 2,
            fill_26_50: 3,
            fill_51_75: 3,
            fill_76_100: 2,
          },
        ])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          { total_readings: 1000, avg_rssi: -75, avg_snr: 8.0 },
        ])
        // getOwnerAnalytics
        .mockResolvedValueOnce([])
        // getPlatformPerformance
        .mockResolvedValueOnce([{ total_alerts: 10, resolved_alerts: 9 }])
        .mockResolvedValueOnce([{ total_alerts: 8, resolved_alerts: 7 }])
        .mockResolvedValueOnce([
          { total_collections: 40, optimal_collections: 35 },
        ])
        .mockResolvedValueOnce([
          { total_collections: 35, optimal_collections: 30 },
        ])
        .mockResolvedValueOnce([
          { total_packets: 1000, avg_rssi: -75, avg_snr: 8.0 },
        ])
        // getDistrictAnalytics
        .mockResolvedValueOnce([
          {
            district: 'Central',
            total_bins: 10,
            avg_fill_level: 60,
            total_pickups: 20,
          },
        ])
        // getWeeklyTrends
        .mockResolvedValueOnce([
          { day_date: '2026-08-28', avg_fill: 65, pickup_count: 5 },
        ]);

      const csvResult = await service.exportReport(
        {},
        ExportFormat.CSV,
        mockAdminUser,
      );
      expect(csvResult.contentType).toBe('text/csv; charset=utf-8');
      expect(csvResult.filename).toContain('.csv');
      expect(csvResult.stream).toBeDefined();

      const chunks: Buffer[] = [];
      for await (const chunk of csvResult.stream) {
        chunks.push(Buffer.from(chunk));
      }
      const csvString = Buffer.concat(chunks).toString('utf-8');
      expect(csvString).toContain('SMARTBIN ANALYTICS & PERFORMANCE REPORT');
      expect(csvString).toContain('EXECUTIVE PLATFORM SUMMARY');
    });

    it('should generate PDF formatted text report stream when format is PDF', async () => {
      (dataSource.query as jest.Mock)
        // getPlatformStats
        .mockResolvedValueOnce([{ total_bins: 10 }])
        .mockResolvedValueOnce([{ total_gateways: 2 }])
        .mockResolvedValueOnce([{ total_owners: 3 }])
        .mockResolvedValueOnce([{ total_kg: 5000, total_trips: 40 }])
        .mockResolvedValueOnce([{ total_kg: 4000, total_trips: 35 }])
        .mockResolvedValueOnce([
          {
            total_alerts: 10,
            resolved_alerts: 9,
            overflows_prevented: 8,
            avg_response_mins: 15,
          },
        ])
        .mockResolvedValueOnce([
          {
            total_alerts: 8,
            resolved_alerts: 7,
            overflows_prevented: 6,
            avg_response_mins: 20,
          },
        ])
        // getDeviceUsage
        .mockResolvedValueOnce([{ total_bins: 10 }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ total_readings: 1000 }])
        // getOwnerAnalytics
        .mockResolvedValueOnce([])
        // getPlatformPerformance
        .mockResolvedValueOnce([{ total_alerts: 10 }])
        .mockResolvedValueOnce([{ total_alerts: 8 }])
        .mockResolvedValueOnce([{ total_collections: 40 }])
        .mockResolvedValueOnce([{ total_collections: 35 }])
        .mockResolvedValueOnce([{ total_packets: 1000 }])
        // getDistrictAnalytics
        .mockResolvedValueOnce([])
        // getWeeklyTrends
        .mockResolvedValueOnce([]);

      const pdfResult = await service.exportReport(
        {},
        ExportFormat.PDF,
        mockOwnerUser,
      );
      expect(pdfResult.contentType).toBe('text/plain; charset=utf-8');
      expect(pdfResult.filename).toContain('.txt');
      expect(pdfResult.stream).toBeDefined();
    });

    it('should generate export report with enforced district for SUB_ADMIN user', async () => {
      (dataSource.query as jest.Mock)
        // getPlatformStats
        .mockResolvedValueOnce([{ total_bins: 5 }])
        .mockResolvedValueOnce([{ total_gateways: 1 }])
        .mockResolvedValueOnce([{ total_owners: 1 }])
        .mockResolvedValueOnce([{ total_kg: 2000, total_trips: 15 }])
        .mockResolvedValueOnce([{ total_kg: 1500, total_trips: 10 }])
        .mockResolvedValueOnce([{ total_alerts: 4, resolved_alerts: 4 }])
        .mockResolvedValueOnce([{ total_alerts: 3, resolved_alerts: 3 }])
        // getDeviceUsage
        .mockResolvedValueOnce([{ total_bins: 5 }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ total_readings: 500 }])
        // getOwnerAnalytics
        .mockResolvedValueOnce([])
        // getPlatformPerformance
        .mockResolvedValueOnce([{ total_alerts: 4 }])
        .mockResolvedValueOnce([{ total_alerts: 3 }])
        .mockResolvedValueOnce([{ total_collections: 15 }])
        .mockResolvedValueOnce([{ total_collections: 10 }])
        .mockResolvedValueOnce([{ total_packets: 500 }])
        // getDistrictAnalytics
        .mockResolvedValueOnce([])
        // getWeeklyTrends
        .mockResolvedValueOnce([]);

      const csvResult = await service.exportReport(
        { district: 'Foreign District' },
        ExportFormat.CSV,
        mockSubAdminUser,
      );

      const chunks: Buffer[] = [];
      for await (const chunk of csvResult.stream) {
        chunks.push(Buffer.from(chunk));
      }
      const csvString = Buffer.concat(chunks).toString('utf-8');
      expect(csvString).toContain('District Filter,District 1 (Enforced)');
    });
  });
});
