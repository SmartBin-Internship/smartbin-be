import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { PublicService } from './public.service';
import { SmartBin } from '../bins/entities/bin.entity';
import { BinStatusEnum } from '../bins/entities/bin-status.entity';

describe('PublicService', () => {
  let service: PublicService;
  const binRepo = { find: jest.fn() };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PublicService,
        { provide: getRepositoryToken(SmartBin), useValue: binRepo },
      ],
    }).compile();
    service = module.get(PublicService);
  });

  afterEach(() => jest.clearAllMocks());

  const bin = (overrides: Partial<SmartBin>): SmartBin =>
    ({
      id: 'b1',
      name: 'Bin 1',
      locationName: 'Market',
      latitude: 11.5,
      longitude: 104.9,
      warningThreshold: 80,
      criticalThreshold: 90,
      status: null,
      ...overrides,
    }) as unknown as SmartBin;

  it('projects only public-safe fields', async () => {
    binRepo.find.mockResolvedValue([
      bin({
        status: {
          fillLevelPct: 30,
          batteryPct: 88,
          status: BinStatusEnum.AVAILABLE,
          recordedAt: new Date('2026-09-01T00:00:00Z'),
        },
      } as Partial<SmartBin>),
    ]);

    const [result] = await service.getBins();

    expect(result).toEqual({
      id: 'b1',
      name: 'Bin 1',
      locationName: 'Market',
      latitude: 11.5,
      longitude: 104.9,
      status: 'available',
      fillLevelPct: 30,
      batteryPct: 88,
      recordedAt: '2026-09-01T00:00:00.000Z',
    });
    expect(result).not.toHaveProperty('ownerId');
    expect(result).not.toHaveProperty('deviceEui');
  });

  it('treats a bin with no reading as offline', async () => {
    binRepo.find.mockResolvedValue([bin({})]);
    const [result] = await service.getBins();
    expect(result.status).toBe('offline');
    expect(result.fillLevelPct).toBeNull();
  });

  it('derives full / warning from fill thresholds', async () => {
    binRepo.find.mockResolvedValue([
      bin({
        status: {
          fillLevelPct: 95,
          batteryPct: 50,
          status: BinStatusEnum.AVAILABLE,
          recordedAt: new Date(),
        },
      } as Partial<SmartBin>),
    ]);
    const [result] = await service.getBins();
    expect(result.status).toBe('full');
  });

  it('honors a persisted full status even when fill is below thresholds', async () => {
    binRepo.find.mockResolvedValue([
      bin({
        status: {
          fillLevelPct: 0,
          batteryPct: 50,
          status: BinStatusEnum.FULL,
          recordedAt: new Date(),
        },
      } as Partial<SmartBin>),
    ]);
    const [result] = await service.getBins();
    expect(result.status).toBe('full');
  });

  it('honors a persisted warning status even when fill is below thresholds', async () => {
    binRepo.find.mockResolvedValue([
      bin({
        status: {
          fillLevelPct: 5,
          batteryPct: 50,
          status: BinStatusEnum.WARNING,
          recordedAt: new Date(),
        },
      } as Partial<SmartBin>),
    ]);
    const [result] = await service.getBins();
    expect(result.status).toBe('warning');
  });

  it('collapses maintenance to offline', async () => {
    binRepo.find.mockResolvedValue([
      bin({
        status: {
          fillLevelPct: 10,
          batteryPct: 50,
          status: BinStatusEnum.MAINTENANCE,
          recordedAt: new Date(),
        },
      } as Partial<SmartBin>),
    ]);
    const [result] = await service.getBins();
    expect(result.status).toBe('offline');
  });
});
