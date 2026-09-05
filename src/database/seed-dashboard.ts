import 'dotenv/config';
import AppDataSource from '../data-source';
import { User, UserRole } from '../modules/users/entities/user.entity';
import { SmartBin } from '../modules/bins/entities/bin.entity';
import {
  BinStatus,
  BinStatusEnum,
} from '../modules/bins/entities/bin-status.entity';
import {
  Alert,
  AlertType,
  getDefaultSeverityForType,
} from '../modules/alerts/entities/alert.entity';
import { Gateway } from '../modules/gateways/entities/gateway.entity';
import * as bcrypt from 'bcrypt';

async function seed() {
  console.log('Starting Dashboard Seed...');
  await AppDataSource.initialize();
  console.log('Database connected.');

  const userRepo = AppDataSource.getRepository(User);
  const gatewayRepo = AppDataSource.getRepository(Gateway);
  const binRepo = AppDataSource.getRepository(SmartBin);
  const statusRepo = AppDataSource.getRepository(BinStatus);
  const alertRepo = AppDataSource.getRepository(Alert);

  // 1. Ensure the specified Owner exists
  const ownerEmail = (process.env.SEED_OWNER_EMAIL || 'owner@smartbin.gov.kh')
    .trim()
    .toLowerCase();

  let owner: User;
  const existingUser = await userRepo.findOne({ where: { email: ownerEmail } });
  if (existingUser) {
    if (existingUser.role !== UserRole.OWNER || !existingUser.isActive) {
      throw new Error(
        `SEED_OWNER_EMAIL matches an existing account but it is not an active OWNER ` +
          `(role=${existingUser.role}, isActive=${existingUser.isActive}). ` +
          `Fix the account or use a different email.`,
      );
    }
    owner = existingUser;
  } else {
    let hashedPassword = process.env.SEED_OWNER_PASSWORD_HASH;

    if (!hashedPassword) {
      const rawPassword = process.env.SEED_OWNER_PASSWORD;
      if (!rawPassword) {
        throw new Error(
          '[SeedDashboard] SEED_OWNER_PASSWORD environment variable is missing. Aborting seed — default fallback passwords are forbidden.',
        );
      }
      hashedPassword = await bcrypt.hash(rawPassword, 10);
    }

    owner = userRepo.create({
      name: 'Phnom Penh Municipal Waste Dept',
      email: ownerEmail,
      passwordHash: hashedPassword,
      role: UserRole.OWNER,
    });
    await userRepo.save(owner);
    console.log(`Created default Owner user (${ownerEmail})`);
  }

  // 2. Define Sample Gateways
  const sampleGateways = [
    {
      eui: 'AA555A0000000001',
      name: 'Gateway #01 - Daun Penh Station',
      description: 'Main central Daun Penh district LoRaWAN gateway station',
      locationName: 'Daun Penh · Sector 7 Tower',
      district: 'Daun Penh',
      latitude: 11.5682,
      longitude: 104.922,
      isOnline: true,
      lastSeenAt: new Date(),
    },
    {
      eui: 'AA555A0000000002',
      name: 'Gateway #02 - Chamkar Mon Station',
      description: 'Chamkar Mon district LoRaWAN gateway station',
      locationName: 'Chamkar Mon · Central Hub',
      district: 'Chamkar Mon',
      latitude: 11.545,
      longitude: 104.92,
      isOnline: true,
      lastSeenAt: new Date(),
    },
    {
      eui: 'AA555A0000000003',
      name: 'Gateway #03 - Chbar Ampov Station',
      description: 'Chbar Ampov riverside station',
      locationName: 'Chbar Ampov · Station 3',
      district: 'Chbar Ampov',
      latitude: 11.53,
      longitude: 104.945,
      isOnline: false,
      lastSeenAt: null,
    },
  ];

  const savedGateways: Record<string, Gateway> = {};
  for (const gwData of sampleGateways) {
    let gw = await gatewayRepo.findOne({
      where: { eui: gwData.eui },
      withDeleted: true,
    });

    if (!gw) {
      gw = gatewayRepo.create(gwData);
      await gatewayRepo.save(gw);
      console.log(`📡 Created Gateway: ${gw.name} (${gw.eui})`);
    } else {
      if (gw.deletedAt) {
        await gatewayRepo.restore(gw.id);
        gw.deletedAt = null;
      }
      Object.assign(gw, gwData);
      await gatewayRepo.save(gw);
      console.log(`🔄 Updated Gateway: ${gw.name} (${gw.eui})`);
    }
    savedGateways[gw.eui] = gw;
  }

  // 3. Define Sample Phnom Penh SmartBins
  const sampleBins = [
    {
      deviceEui: 'EUI-PP-001001',
      gatewayEui: 'AA555A0000000001',
      name: 'Bin #001 - Central Market',
      locationName: 'Central Market · Sector 7-C',
      district: 'Daun Penh',
      latitude: 11.5696,
      longitude: 104.9212,
      fillLevel: 45,
      battery: 95,
      status: BinStatusEnum.AVAILABLE,
    },
    {
      deviceEui: 'EUI-PP-001002',
      gatewayEui: 'AA555A0000000001',
      name: 'Bin #002 - Royal Palace',
      locationName: 'Riverside Walk · Sector 1-A',
      district: 'Daun Penh',
      latitude: 11.5638,
      longitude: 104.9315,
      fillLevel: 94,
      battery: 88,
      status: BinStatusEnum.FULL,
      alert: {
        type: AlertType.BIN_FULL,
        message: 'Bin capacity reached 94% in Riverside Walk',
      },
    },
    {
      deviceEui: 'EUI-PP-001003',
      gatewayEui: 'AA555A0000000002',
      name: 'Bin #003 - Independence Monument',
      locationName: 'Norodom Blvd · Sector 4-B',
      district: 'Chamkar Mon',
      latitude: 11.5534,
      longitude: 104.9282,
      fillLevel: 82,
      battery: 70,
      status: BinStatusEnum.WARNING,
      alert: {
        type: AlertType.BIN_WARNING,
        message: 'Bin capacity reached warning threshold (82%)',
      },
    },
    {
      deviceEui: 'EUI-PP-001004',
      gatewayEui: 'AA555A0000000002',
      name: 'Bin #004 - Tuol Sleng',
      locationName: 'Street 113 · Sector 3-C',
      district: 'Chamkar Mon',
      latitude: 11.545,
      longitude: 104.9175,
      fillLevel: 30,
      battery: 99,
      status: BinStatusEnum.AVAILABLE,
    },
    {
      deviceEui: 'EUI-PP-001005',
      name: 'Bin #005 - Koh Pich Harbor',
      locationName: 'Diamond Island Promenade',
      district: 'Chamkar Mon',
      latitude: 11.5512,
      longitude: 104.9395,
      fillLevel: 0,
      battery: 15,
      status: BinStatusEnum.OFFLINE,
      alert: {
        type: AlertType.BIN_OFFLINE,
        message: 'No heartbeat sensor reading received for > 2 hours',
      },
    },
  ];

  for (const item of sampleBins) {
    const assignedGateway = item.gatewayEui
      ? savedGateways[item.gatewayEui]
      : null;

    let bin = await binRepo.findOne({
      where: { deviceEui: item.deviceEui },
      withDeleted: true,
    });

    if (!bin) {
      bin = binRepo.create({
        ownerId: owner.id,
        gatewayId: assignedGateway?.id || null,
        deviceEui: item.deviceEui,
        name: item.name,
        locationName: item.locationName,
        latitude: item.latitude,
        longitude: item.longitude,
        warningThreshold: 80,
        criticalThreshold: 90,
      });
      await binRepo.save(bin);
      console.log(`🗑️ Created SmartBin: ${bin.name}`);
    } else {
      if (bin.deletedAt) {
        await binRepo.restore(bin.id);
        bin.deletedAt = null;
      }
      bin.ownerId = owner.id;
      bin.gatewayId = assignedGateway?.id || null;
      bin.name = item.name;
      bin.locationName = item.locationName;
      bin.latitude = item.latitude;
      bin.longitude = item.longitude;
      bin.warningThreshold = 80;
      bin.criticalThreshold = 90;
      await binRepo.save(bin);
      console.log(`🔄 Restored/Updated SmartBin: ${bin.name}`);
    }

    let status = await statusRepo.findOne({ where: { binId: bin.id } });
    if (!status) {
      status = statusRepo.create({
        binId: bin.id,
        fillLevelPct: item.fillLevel,
        batteryPct: item.battery,
        status: item.status,
      });
      await statusRepo.save(status);
    } else {
      status.fillLevelPct = item.fillLevel;
      status.batteryPct = item.battery;
      status.status = item.status;
      await statusRepo.save(status);
    }

    if (item.alert) {
      const existingAlert = await alertRepo.findOne({
        where: { binId: bin.id, isResolved: false },
      });
      if (!existingAlert) {
        const newAlert = alertRepo.create({
          binId: bin.id,
          type: item.alert.type,
          severity: getDefaultSeverityForType(item.alert.type),
          message: item.alert.message,
          isResolved: false,
        });
        await alertRepo.save(newAlert);
        console.log(`⚠️ Created Alert for ${bin.name}`);
      }
    }
  }

  console.log('🎉 Dashboard Seed completed successfully!');
  await AppDataSource.destroy();
}

seed().catch((err) => {
  console.error('❌ Seed error:', err);
  process.exit(1);
});
