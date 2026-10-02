import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsOptional,
  IsString,
  IsObject,
  IsArray,
  IsNumber,
  IsBoolean,
  ValidateNested,
} from 'class-validator';

export class ChirpStackDeviceInfo {
  @ApiPropertyOptional({ description: 'Tenant ID' })
  @IsOptional()
  @IsString()
  tenantId?: string;

  @ApiPropertyOptional({ description: 'Tenant Name' })
  @IsOptional()
  @IsString()
  tenantName?: string;

  @ApiPropertyOptional({ description: 'Application ID' })
  @IsOptional()
  @IsString()
  applicationId?: string;

  @ApiPropertyOptional({ description: 'Application Name' })
  @IsOptional()
  @IsString()
  applicationName?: string;

  @ApiPropertyOptional({ description: 'Device Profile ID' })
  @IsOptional()
  @IsString()
  deviceProfileId?: string;

  @ApiPropertyOptional({ description: 'Device Profile Name' })
  @IsOptional()
  @IsString()
  deviceProfileName?: string;

  @ApiPropertyOptional({ description: 'Device Name' })
  @IsOptional()
  @IsString()
  deviceName?: string;

  @ApiPropertyOptional({
    description: 'LoRaWAN Device EUI (hex string)',
    example: '0102030405060708',
  })
  @IsOptional()
  @IsString()
  devEui?: string;

  @ApiPropertyOptional({ description: 'Custom device tags' })
  @IsOptional()
  @IsObject()
  tags?: Record<string, string>;
}

export class ChirpStackRxInfo {
  @ApiPropertyOptional({ description: 'Gateway EUI / ID' })
  @IsOptional()
  @IsString()
  gatewayId?: string;

  @ApiPropertyOptional({ description: 'Uplink ID' })
  @IsOptional()
  uplinkId?: number | string;

  @ApiPropertyOptional({ description: 'Gateway timestamp' })
  @IsOptional()
  @IsString()
  gwTime?: string;

  @ApiPropertyOptional({ description: 'Network server timestamp' })
  @IsOptional()
  @IsString()
  nsTime?: string;

  @ApiPropertyOptional({
    description: 'RSSI (Received Signal Strength Indicator)',
    example: -75,
  })
  @IsOptional()
  @IsNumber()
  rssi?: number;

  @ApiPropertyOptional({
    description: 'SNR (Signal-to-Noise Ratio)',
    example: 8.5,
  })
  @IsOptional()
  @IsNumber()
  snr?: number;

  @ApiPropertyOptional({ description: 'Channel index' })
  @IsOptional()
  @IsNumber()
  channel?: number;

  @ApiPropertyOptional({ description: 'Gateway GPS location' })
  @IsOptional()
  @IsObject()
  location?: {
    latitude?: number;
    longitude?: number;
    altitude?: number;
  };
}

export class ChirpStackUplinkDto {
  @ApiPropertyOptional({ description: 'Deduplication ID' })
  @IsOptional()
  @IsString()
  deduplicationId?: string;

  @ApiPropertyOptional({ description: 'ISO timestamp of uplink' })
  @IsOptional()
  @IsString()
  time?: string;

  @ApiPropertyOptional({ description: 'Device information metadata' })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ChirpStackDeviceInfo)
  deviceInfo?: ChirpStackDeviceInfo;

  @ApiPropertyOptional({
    description: 'Fallback direct devEui (e.g. ChirpStack v3)',
  })
  @IsOptional()
  @IsString()
  devEUI?: string;

  @ApiPropertyOptional({ description: 'Fallback direct devEui' })
  @IsOptional()
  @IsString()
  devEui?: string;

  @ApiPropertyOptional({ description: 'Device address' })
  @IsOptional()
  @IsString()
  devAddr?: string;

  @ApiPropertyOptional({ description: 'ADR status' })
  @IsOptional()
  @IsBoolean()
  adr?: boolean;

  @ApiPropertyOptional({ description: 'Data rate' })
  @IsOptional()
  @IsNumber()
  dr?: number;

  @ApiPropertyOptional({ description: 'Frame counter' })
  @IsOptional()
  @IsNumber()
  fCnt?: number;

  @ApiPropertyOptional({ description: 'LoRaWAN fPort' })
  @IsOptional()
  @IsNumber()
  fPort?: number;

  @ApiPropertyOptional({ description: 'Confirmed uplink' })
  @IsOptional()
  @IsBoolean()
  confirmed?: boolean;

  @ApiPropertyOptional({
    description: 'Base64 encoded raw application payload',
  })
  @IsOptional()
  @IsString()
  data?: string;

  @ApiPropertyOptional({
    description:
      'Decoded JSON telemetry object produced by ChirpStack codec (e.g. { fillLevel: 75, battery: 90 })',
    example: { fillLevel: 75, battery: 90 },
  })
  @IsOptional()
  @IsObject()
  object?: Record<string, any>;

  @ApiPropertyOptional({
    description: 'List of receiving gateways',
    type: [ChirpStackRxInfo],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ChirpStackRxInfo)
  rxInfo?: ChirpStackRxInfo[];

  @ApiPropertyOptional({ description: 'Transmission info' })
  @IsOptional()
  @IsObject()
  txInfo?: Record<string, any>;
}
