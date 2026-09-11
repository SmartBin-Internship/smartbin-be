import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DashboardService } from './dashboard.service';
import { SmartBin } from '../bins/entities/bin.entity';
import { BinStatus, BinStatusEnum } from '../bins/entities/bin-status.entity';
import { Alert } from '../alerts/entities/alert.entity';
import { User, UserRole } from '../users/entities/user.entity';
import { SensorReading } from '../sensor-readings/entities/sensor-reading.entity';
import { Gateway } from '../gateways/entities/gateway.entity';
import { getCanonicalDistrictVariants } from '../../common/utils/district-jurisdiction.util';

describe('DashboardService', () => {
  let service: DashboardService;

  const createMockQueryBuilder = () => ({
    innerJoin: jest.fn().mockReturnThis(),
    innerJoinAndSelect: jest.fn().mockReturnThis(),
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    groupBy: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    withDeleted: jest.fn().mockReturnThis(),
    setParameters: jest.fn().mockReturnThis(),
    getRawOne: jest.fn(),
    getRawMany: jest.fn(),
    getCount: jest.fn().mockResolvedValue(0),
    getMany: jest.fn().mockResolvedValue([]),
  });

  let mockSensorReadingQB: ReturnType<typeof createMockQueryBuilder>;
  let mockBinQB: ReturnType<typeof createMockQueryBuilder>;
  let mockAlertQB: ReturnType<typeof createMockQueryBuilder>;

  const mockBinRepo = {
    find: jest.fn(),
    createQueryBuilder: jest.fn(),
  };

  const mockBinStatusRepo = {
    find: jest.fn(),
  };

  const mockAlertRepo = {
    count: jest.fn(),
    find: jest.fn(),
    createQueryBuilder: jest.fn(),
  };

  const mockUserRepo = {
    count: jest.fn(),
    find: jest.fn(),
    createQueryBuilder: jest.fn(),
  };

  const mockSensorReadingRepo = {
    createQueryBuilder: jest.fn(),
  };

  const mockGatewayRepo = {
    count: jest.fn().mockResolvedValue(4),
    find: jest.fn().mockResolvedValue([]),
    createQueryBuilder: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockSensorReadingQB = createMockQueryBuilder();
    mockBinQB = createMockQueryBuilder();
    mockAlertQB = createMockQueryBuilder();

    mockSensorReadingRepo.createQueryBuilder.mockReturnValue(
      mockSensorReadingQB,
    );
    mockBinRepo.createQueryBuilder.mockReturnValue(mockBinQB);
    mockAlertRepo.createQueryBuilder.mockReturnValue(mockAlertQB);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DashboardService,
        { provide: getRepositoryToken(SmartBin), useValue: mockBinRepo },
        { provide: getRepositoryToken(BinStatus), useValue: mockBinStatusRepo },
        { provide: getRepositoryToken(Alert), useValue: mockAlertRepo },
        { provide: getRepositoryToken(User), useValue: mockUserRepo },
        {
          provide: getRepositoryToken(SensorReading),
          useValue: mockSensorReadingRepo,
        },
        { provide: getRepositoryToken(Gateway), useValue: mockGatewayRepo },
      ],
    }).compile();

    service = module.get<DashboardService>(DashboardService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getMapBins', () => {
    it('should preserve valid 0 coordinates for latitude and longitude', async () => {
      mockBinQB.getMany.mockResolvedValue([
        {
          id: 'bin-0',
          deviceEui: '1122334455667788',
          name: 'Zero Coord Bin',
          locationName: 'Equator Point',
          latitude: 0,
          longitude: 0,
          status: null,
        },
      ]);

      const mapBins = await service.getMapBins();

      expect(mapBins).toHaveLength(1);
      expect(mapBins[0].latitude).toBe(0);
      expect(mapBins[0].longitude).toBe(0);
    });

    it('should apply district filtering for Sub-Admin', async () => {
      mockBinQB.getMany.mockResolvedValue([]);

      await service.getMapBins({
        userId: 'sub-1',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      });

      expect(mockBinQB.andWhere).toHaveBeenCalledWith(
        'LOWER(TRIM(bin.district)) IN (:...subAdminDistVariants)',
        { subAdminDistVariants: getCanonicalDistrictVariants('Daun Penh') },
      );
    });

    it('should fail closed for Sub-Admin with no assigned district', async () => {
      mockBinQB.getMany.mockResolvedValue([]);

      await service.getMapBins({
        userId: 'sub-1',
        role: UserRole.SUB_ADMIN,
        district: null,
      });

      expect(mockBinQB.andWhere).toHaveBeenCalledWith('1 = 0');
    });
  });

  describe('getRecentActivities', () => {
    it('should query alerts independently of resolution status using leftJoinAndSelect for bin', async () => {
      const now = new Date();
      const mockAlertQB = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([
          {
            id: 'alert-1',
            type: 'bin_full',
            message: 'Bin is full',
            isResolved: true,
            triggeredAt: now,
            bin: { name: 'SmartBin A' },
          },
          {
            id: 'alert-2',
            type: 'battery_low',
            message: 'Battery level low',
            isResolved: false,
            triggeredAt: now,
            bin: null,
          },
        ]),
      };

      mockAlertRepo.createQueryBuilder.mockReturnValue(mockAlertQB);

      const activities = await service.getRecentActivities(10);

      expect(mockAlertRepo.createQueryBuilder).toHaveBeenCalledWith('alert');
      expect(mockAlertQB.leftJoinAndSelect).toHaveBeenCalledWith(
        'alert.bin',
        'bin',
        'bin.deleted_at IS NULL',
      );
      expect(mockAlertQB.orderBy).toHaveBeenCalledWith(
        'alert.triggeredAt',
        'DESC',
      );
      expect(mockAlertQB.take).toHaveBeenCalledWith(10);

      expect(activities).toHaveLength(2);
      expect(activities[0]).toEqual({
        id: 'alert-1',
        title: 'SmartBin A BIN FULL',
        description: 'Bin is full',
        time: now,
        type: 'bin_full',
        isResolved: true,
      });
      expect(activities[1]).toEqual({
        id: 'alert-2',
        title: 'Unknown Bin BATTERY LOW',
        description: 'Battery level low',
        time: now,
        type: 'battery_low',
        isResolved: false,
      });
    });
  });

  describe('getStats', () => {
    it('should report 0.0% system uptime when active bins exist but zero readings were recorded', async () => {
      mockBinQB.getMany.mockResolvedValue([
        {
          id: 'bin-1',
          status: null,
          warningThreshold: 80,
          criticalThreshold: 90,
        },
      ]);
      mockUserRepo.count
        .mockResolvedValueOnce(5) // activeOwners
        .mockResolvedValueOnce(2) // activeSubAdmins
        .mockResolvedValueOnce(3); // totalSubAdmins
      mockAlertRepo.count.mockResolvedValue(0);

      mockBinQB.getRawOne.mockResolvedValue({ expectedSlots: '2016' });
      mockSensorReadingQB.getRawOne.mockResolvedValue({
        activeSlots: '0',
        totalReadings: '0',
      });

      const stats = await service.getStats();

      expect(mockBinQB.innerJoin).toHaveBeenCalledWith(
        'bin.status',
        'binStatus',
      );
      expect(stats.systemUptime).toBe('0%');
      expect(stats.activeOwners).toBe(5);
      expect(stats.activeSubAdmins).toBe(2);
      expect(stats.totalSubAdmins).toBe(3);
    });

    it('should scope stats queries to Sub-Admin district', async () => {
      mockBinQB.getMany.mockResolvedValue([]);
      mockBinQB.getRawOne.mockResolvedValue({ expectedSlots: '0' });
      mockSensorReadingQB.getRawOne.mockResolvedValue({ activeSlots: '0' });

      const mockUserQB = createMockQueryBuilder();
      mockUserQB.getCount.mockResolvedValue(1);
      mockUserRepo.createQueryBuilder = jest.fn().mockReturnValue(mockUserQB);

      const mockGatewayQB = createMockQueryBuilder();
      mockGatewayQB.getCount.mockResolvedValue(2);
      mockGatewayRepo.createQueryBuilder = jest
        .fn()
        .mockReturnValue(mockGatewayQB);

      const stats = await service.getStats({
        userId: 'sub-1',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      });

      expect(mockBinQB.andWhere).toHaveBeenCalledWith(
        'LOWER(TRIM(bin.district)) IN (:...subAdminDistVariants)',
        { subAdminDistVariants: getCanonicalDistrictVariants('Daun Penh') },
      );
      expect(stats.totalBins).toBe(0);
    });
  });

  describe('getAnalytics', () => {
    it('should query traffic, growth, and uptime with explicit UTC boundaries and format TO_CHAR directly', async () => {
      mockSensorReadingQB.getRawMany
        .mockResolvedValueOnce([
          { bucket: '0', count: '10' },
          { bucket: '1', count: '5' },
        ])
        .mockResolvedValueOnce([
          {
            dayDate: '2026-08-03',
            activeSlots: '50',
            totalReadings: '100',
            avgRssi: '-75',
            avgSnr: '10',
          },
        ])
        .mockResolvedValueOnce([
          { binId: '1', firstReadingAt: '2026-01-01T00:00:00.000Z' },
        ]); // first readings via MIN() GROUP BY

      mockUserRepo.find.mockResolvedValue([
        { id: '1', createdAt: new Date('2026-01-01T00:00:00Z') },
      ]);

      mockBinRepo.find.mockResolvedValue([
        {
          id: '1',
          createdAt: new Date('2026-01-01T00:00:00Z'),
          deletedAt: null,
          status: {},
        },
      ]);

      const analytics = await service.getAnalytics();

      expect(analytics.telemetryTraffic).toHaveLength(6);
      expect(analytics.platformGrowth).toHaveLength(6);
      expect(analytics.networkUptime).toHaveLength(7);

      expect(mockSensorReadingRepo.createQueryBuilder).toHaveBeenCalledTimes(3);

      // Verify UTC parameter formatting and AT TIME ZONE 'UTC' in traffic query
      const trafficSelectCall = mockSensorReadingQB.select.mock
        .calls[0] as unknown as [string];
      expect(trafficSelectCall[0]).toBe(
        "FLOOR(EXTRACT(HOUR FROM reading.recorded_at AT TIME ZONE 'UTC') / 4)",
      );

      const trafficCall = mockSensorReadingQB.where.mock
        .calls[0] as unknown as [string, { todayStart: string }];
      expect(trafficCall[0]).toContain(
        'reading.recorded_at >= :todayStart AND reading.recorded_at <= :todayEnd',
      );
      expect(trafficCall[1].todayStart).toMatch(
        /^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/,
      );

      // Verify UTC parameter formatting in uptime query
      const uptimeCall = mockSensorReadingQB.where.mock.calls[1] as unknown as [
        string,
        { sevenDaysStart: string },
      ];
      expect(uptimeCall[0]).toContain(
        'sr.recorded_at >= :sevenDaysStart AND sr.recorded_at <= :now',
      );
      expect(uptimeCall[1].sevenDaysStart).toMatch(
        /^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/,
      );

      // Verify TO_CHAR formats sr.recorded_at with AT TIME ZONE 'UTC' for consistent UTC bucketing
      const selectCall = mockSensorReadingQB.select.mock
        .calls[1] as unknown as [string];
      expect(selectCall[0]).toBe(
        "TO_CHAR(sr.recorded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')",
      );
    });

    it('should exclude bins with no telemetry timestamps from expected slot calculation', async () => {
      mockSensorReadingQB.getRawMany
        .mockResolvedValueOnce([]) // No traffic
        .mockResolvedValueOnce([]) // No daily readings
        .mockResolvedValueOnce([]); // No first readings

      mockUserRepo.find.mockResolvedValue([]);
      // Bin has a status row but no recordedAt and no sensor readings —
      // should be excluded rather than using createdAt as activation time (Finding 2)
      mockBinRepo.find.mockResolvedValue([
        {
          id: '1',
          createdAt: new Date('2026-01-01T00:00:00Z'),
          deletedAt: null,
          status: {},
        },
      ]);

      const analytics = await service.getAnalytics();

      expect(analytics.networkUptime).toHaveLength(7);
      // No telemetry timestamps → 0 expected slots → uptimePct should be null
      analytics.networkUptime.forEach((day) => {
        expect(day.uptimePct).toBeNull();
      });
    });

    it('should calculate 0% uptime for outage days when bin has telemetry start but zero readings', async () => {
      const firstReading = new Date('2026-01-01T00:00:00Z');

      mockSensorReadingQB.getRawMany
        .mockResolvedValueOnce([]) // No traffic
        .mockResolvedValueOnce([]) // No daily readings
        .mockResolvedValueOnce([
          { binId: '1', firstReadingAt: firstReading.toISOString() },
        ]);

      mockUserRepo.find.mockResolvedValue([]);
      // Bin has a real recordedAt — so we can compute expected slots
      mockBinRepo.find.mockResolvedValue([
        {
          id: '1',
          createdAt: new Date('2026-01-01T00:00:00Z'),
          deletedAt: null,
          status: { recordedAt: firstReading },
        },
      ]);

      const analytics = await service.getAnalytics();

      expect(analytics.networkUptime).toHaveLength(7);
      // Expected slots exist (bin has known telemetry start), but zero readings → 0%
      analytics.networkUptime.forEach((day) => {
        expect(day.uptimePct).toBe(0);
      });
    });

    it('should exclude unprovisioned bins from expected heartbeat slots denominator in getAnalytics', async () => {
      // Only 2 sensor reading queries: traffic + daily stats.
      // The first-readings query is skipped entirely when no provisioned bins exist.
      mockSensorReadingQB.getRawMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      mockUserRepo.find.mockResolvedValue([]);
      // Bin has no status relation (unprovisioned)
      mockBinRepo.find.mockResolvedValue([
        {
          id: '1',
          createdAt: new Date('2026-01-01T00:00:00Z'),
          deletedAt: null,
          status: null,
        },
      ]);

      const analytics = await service.getAnalytics();

      // First-readings query skipped for unprovisioned bins
      expect(mockSensorReadingRepo.createQueryBuilder).toHaveBeenCalledTimes(2);

      // Expected slots = 0 for unprovisioned bin, so uptimePct should be null (no expected slots)
      analytics.networkUptime.forEach((day) => {
        expect(day.uptimePct).toBeNull();
      });
    });

    it('should prorate expected heartbeat slots based on firstReadingAt when bin was provisioned recently', async () => {
      // Pin "now" to mid-day UTC: "2 hours ago" would otherwise land in the
      // previous UTC day whenever the suite runs in the first two hours after
      // midnight, giving that day non-zero expected slots and failing below.
      jest.useFakeTimers().setSystemTime(new Date('2026-09-09T12:00:00.000Z'));
      try {
        const now = new Date();
        // Bin was created 30 days ago, but first reading was sent today
        const firstReadingAt = new Date(now.getTime() - 2 * 60 * 60 * 1000); // 2 hours ago

        mockSensorReadingQB.getRawMany
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            {
              binId: 'newly-provisioned',
              firstReadingAt: firstReadingAt.toISOString(),
            },
          ]);

        mockUserRepo.find.mockResolvedValue([]);
        mockBinRepo.find.mockResolvedValue([
          {
            id: 'newly-provisioned',
            createdAt: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000), // 30 days ago
            deletedAt: null,
            status: { recordedAt: firstReadingAt },
          },
        ]);

        const analytics = await service.getAnalytics();

        // Previous days (days 0-5 in loop, i.e. 6 to 1 days ago) should have 0 expected slots (uptimePct = null)
        for (let i = 0; i < 6; i++) {
          expect(analytics.networkUptime[i].uptimePct).toBeNull();
        }
      } finally {
        jest.useRealTimers();
      }
    });

    it('should include soft-deleted bins in historical growth months when they existed', async () => {
      const now = new Date();
      const threeMonthsAgo = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 3, 15),
      );
      const oneMonthAgo = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 10),
      );

      mockSensorReadingQB.getRawMany
        .mockResolvedValueOnce([]) // traffic
        .mockResolvedValueOnce([]) // daily stats
        .mockResolvedValueOnce([]); // first readings

      mockUserRepo.find.mockResolvedValue([]);
      // Bin was created 3 months ago and soft-deleted 1 month ago
      mockBinRepo.find.mockResolvedValue([
        {
          id: 'deleted-bin',
          createdAt: threeMonthsAgo,
          deletedAt: oneMonthAgo,
          status: {},
        },
      ]);

      const analytics = await service.getAnalytics();

      // The bin should appear in months where it existed (created <= monthEnd AND deletedAt > monthEnd)
      // and disappear from the current month (deletedAt <= currentMonthEnd)
      const growthMonths = analytics.platformGrowth;
      expect(growthMonths).toHaveLength(6);

      // Months before creation: 0 devices
      // Months between creation and deletion: 1 device
      // Current month (after deletion): 0 devices
      const currentMonthEntry = growthMonths[growthMonths.length - 1];
      expect(currentMonthEntry.devices).toBe(0);

      // At least one intermediate month should show the bin existed
      const intermediateMonths = growthMonths.slice(0, -1);
      const monthsWithDevice = intermediateMonths.filter((m) => m.devices > 0);
      expect(monthsWithDevice.length).toBeGreaterThan(0);
    });
  });

  // ===========================================================================
  // Extra coverage: status classification, signal metrics, alerts, 7d/30d ranges
  // ===========================================================================

  describe('getStats — bin classification and signal metrics', () => {
    it('classifies every bin state and averages RSSI/SNR across provisioned bins', async () => {
      mockBinQB.getMany.mockResolvedValue([
        { id: 'u', status: null },
        {
          id: 'm',
          status: { status: BinStatusEnum.MAINTENANCE, fillLevelPct: 0 },
        },
        {
          id: 'o',
          status: { status: BinStatusEnum.OFFLINE, fillLevelPct: 0 },
        },
        {
          id: 'f',
          status: {
            status: BinStatusEnum.AVAILABLE,
            fillLevelPct: 96,
            rssi: -70,
            snr: 9,
          },
          criticalThreshold: 90,
        },
        {
          id: 'w',
          status: {
            status: BinStatusEnum.AVAILABLE,
            fillLevelPct: 82,
            rssi: -80,
            snr: 7,
          },
          warningThreshold: 80,
        },
        {
          id: 'a',
          status: { status: BinStatusEnum.AVAILABLE, fillLevelPct: 12 },
        },
      ]);
      mockUserRepo.count.mockResolvedValue(1);
      mockAlertQB.getCount.mockResolvedValue(2);
      mockGatewayRepo.count.mockResolvedValue(3);
      mockBinQB.getRawOne.mockResolvedValue({ expectedSlots: '100' });
      mockSensorReadingQB.getRawOne.mockResolvedValue({ activeSlots: '75' });

      const stats = await service.getStats();

      expect(stats).toMatchObject({
        totalBins: 6,
        unprovisionedCount: 1,
        maintenanceCount: 1,
        offlineCount: 1,
        fullCount: 1,
        warningCount: 1,
        availableCount: 1,
        activeAlerts: 2,
        totalGateways: 3,
      });
      expect(stats.rssiAvg).toBe('-75 dBm');
      expect(stats.snrAvg).toBe('8 dB');
      expect(stats.signalAvg).toBe('-75 dBm');
      expect(stats.systemUptime).toBe('75%');
      expect(stats.onlinePercentage).toMatch(/%$/);
    });

    it('falls back to SNR-only signal text and null uptime when no RSSI and no expected slots', async () => {
      mockBinQB.getMany.mockResolvedValue([
        {
          id: 'snr-only',
          status: { status: BinStatusEnum.AVAILABLE, fillLevelPct: 5, snr: 6 },
        },
      ]);
      mockUserRepo.count.mockResolvedValue(0);
      mockAlertQB.getCount.mockResolvedValue(0);
      mockGatewayRepo.count.mockResolvedValue(0);
      mockBinQB.getRawOne.mockResolvedValue({ expectedSlots: '0' });
      mockSensorReadingQB.getRawOne.mockResolvedValue({ activeSlots: '0' });

      const stats = await service.getStats();

      expect(stats.rssiAvg).toBeNull();
      expect(stats.snrAvg).toBe('6 dB');
      expect(stats.signalAvg).toBe('6 dB');
      expect(stats.systemUptime).toBeNull();
    });
  });

  describe('getMapBins — derived status and field fallbacks', () => {
    it('maps each status bucket and fills defaults for missing fields', async () => {
      mockBinQB.getMany.mockResolvedValue([
        { id: 'x1', status: null, latitude: null, longitude: null },
        {
          id: 'x2',
          locationName: null,
          gateway: { name: 'GW-1', district: 'Toul Kork' },
          status: { status: BinStatusEnum.MAINTENANCE, fillLevelPct: 0 },
        },
        {
          id: 'x3',
          status: { status: BinStatusEnum.OFFLINE, fillLevelPct: 0 },
        },
        {
          id: 'x4',
          criticalThreshold: 90,
          status: { status: BinStatusEnum.AVAILABLE, fillLevelPct: 95 },
        },
        {
          id: 'x5',
          warningThreshold: 80,
          status: { status: BinStatusEnum.AVAILABLE, fillLevelPct: 85 },
        },
        {
          id: 'x6',
          status: { status: BinStatusEnum.AVAILABLE, fillLevelPct: 3 },
        },
      ]);

      const result = await service.getMapBins();

      expect(result.map((b) => b.status)).toEqual([
        'unprovisioned',
        'maintenance',
        'offline',
        'full',
        'warning',
        'available',
      ]);
      expect(result[0].latitude).toBeNull();
      expect(result[1].locationName).toBe('Unspecified Location');
      expect(result[1].district).toBe('Toul Kork');
      expect(result[1].gatewayName).toBe('GW-1');
    });
  });

  describe('getActiveAlerts', () => {
    it('projects alert rows and defaults missing bin details', async () => {
      mockAlertQB.getMany.mockResolvedValue([
        {
          id: 'a1',
          binId: 'b1',
          type: 'bin_full',
          message: 'full',
          triggeredAt: new Date(),
          bin: {
            name: 'Bin 1',
            locationName: null,
            district: null,
            gateway: { district: 'Daun Penh' },
            gatewayId: 'g1',
          },
        },
        {
          id: 'a2',
          binId: 'b2',
          type: 'battery_low',
          message: 'low',
          triggeredAt: new Date(),
          bin: null,
        },
      ]);

      const alerts = await service.getActiveAlerts(5);

      expect(mockAlertQB.take).toHaveBeenCalledWith(5);
      expect(alerts[0]).toMatchObject({
        binName: 'Bin 1',
        locationName: 'Unknown Location',
        district: 'Daun Penh',
        gatewayId: 'g1',
      });
      expect(alerts[1]).toMatchObject({
        binName: 'Unknown Bin',
        locationName: 'Unknown Location',
        district: null,
        gatewayId: null,
      });
    });

    it('fails closed for a Sub-Admin with no district', async () => {
      mockAlertQB.getMany.mockResolvedValue([]);

      await service.getActiveAlerts(10, {
        userId: 'sub-1',
        role: UserRole.SUB_ADMIN,
        district: null,
      });

      expect(mockAlertQB.andWhere).toHaveBeenCalledWith('1 = 0');
    });

    it('scopes to the Sub-Admin district when one is set', async () => {
      mockAlertQB.getMany.mockResolvedValue([]);

      await service.getActiveAlerts(10, {
        userId: 'sub-1',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      });

      expect(mockAlertQB.andWhere).toHaveBeenCalledWith(
        'LOWER(TRIM(bin.district)) IN (:...subAdminDistVariants)',
        { subAdminDistVariants: getCanonicalDistrictVariants('Daun Penh') },
      );
    });
  });

  describe('getRecentActivities — Sub-Admin scoping', () => {
    it('fails closed with no district', async () => {
      mockAlertQB.getMany.mockResolvedValue([]);
      await service.getRecentActivities(10, {
        userId: 'sub-1',
        role: UserRole.SUB_ADMIN,
        district: null,
      });
      expect(mockAlertQB.andWhere).toHaveBeenCalledWith('1 = 0');
    });
  });

  describe('getAnalytics — 7d and 30d ranges', () => {
    const emptySensorRuns = () => {
      mockSensorReadingQB.getRawMany
        .mockResolvedValueOnce([{ dayKey: '2020-01-01', count: '3' }]) // traffic
        .mockResolvedValueOnce([]) // daily stats
        .mockResolvedValueOnce([]); // first readings
      mockUserRepo.find.mockResolvedValue([]);
      mockBinRepo.find.mockResolvedValue([]);
      mockGatewayRepo.count.mockResolvedValue(2);
    };

    it('builds a 7-day telemetry series', async () => {
      emptySensorRuns();
      const analytics = await service.getAnalytics('7d');
      expect(analytics.telemetryTraffic).toHaveLength(7);
      expect(analytics.platformGrowth).toHaveLength(6);
      expect(analytics.networkUptime).toHaveLength(7);
      expect(analytics.telemetryTraffic[0].gatewayLoadPct).not.toBeUndefined();
    });

    it('builds a 30-day telemetry series and nulls gateway load when there are no gateways', async () => {
      mockSensorReadingQB.getRawMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      mockUserRepo.find.mockResolvedValue([]);
      mockBinRepo.find.mockResolvedValue([]);
      mockGatewayRepo.count.mockResolvedValue(0);

      const analytics = await service.getAnalytics('30d');

      expect(analytics.telemetryTraffic).toHaveLength(7);
      expect(
        analytics.telemetryTraffic.every((t) => t.gatewayLoadPct === null),
      ).toBe(true);
    });

    it('applies Sub-Admin district scoping for the 7d range', async () => {
      emptySensorRuns();
      const userQB = createMockQueryBuilder();
      userQB.getMany.mockResolvedValue([]);
      mockUserRepo.createQueryBuilder = jest.fn().mockReturnValue(userQB);
      const gatewayQB = createMockQueryBuilder();
      gatewayQB.getCount.mockResolvedValue(1);
      mockGatewayRepo.createQueryBuilder = jest.fn().mockReturnValue(gatewayQB);
      const binQB2 = createMockQueryBuilder();
      binQB2.getMany.mockResolvedValue([]);
      mockBinRepo.createQueryBuilder = jest.fn().mockReturnValue(binQB2);

      await service.getAnalytics('7d', {
        userId: 'sub-1',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      });

      expect(mockSensorReadingQB.andWhere).toHaveBeenCalledWith(
        'LOWER(TRIM(bin.district)) IN (:...subAdminDistVariants)',
        { subAdminDistVariants: getCanonicalDistrictVariants('Daun Penh') },
      );
    });
  });
});
