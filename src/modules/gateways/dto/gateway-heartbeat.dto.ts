import { IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class GatewayHeartbeatDto {
  @ApiPropertyOptional({
    description:
      'Hardware Gateway EUI (required if sending to general heartbeat endpoint)',
    example: 'AA555A0000000001',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  eui?: string;

  @ApiPropertyOptional({
    description: 'Firmware version of the gateway',
    example: 'v2.4.1',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  firmwareVersion?: string;

  @ApiPropertyOptional({
    description: 'Current IP address of the gateway',
    example: '192.168.1.150',
  })
  @IsOptional()
  @IsString()
  @MaxLength(45)
  ipAddress?: string;

  @ApiPropertyOptional({
    description: 'Gateway status or telemetry note',
    example: 'healthy',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  statusNote?: string;
}
