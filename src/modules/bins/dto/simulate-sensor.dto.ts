import { IsUUID, IsInt, Min, Max, IsOptional, IsNumber } from 'class-validator';

export class SimulateSensorDto {
  @IsUUID()
  binId!: string;

  @IsInt()
  @Min(0)
  @Max(100)
  fillLevelPct!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  batteryPct?: number;

  // Bounded to the realistic RSSI range for LoRaWAN/cellular sensors
  // (roughly -150 to 0 dBm). Without this, an in-range @IsInt() value
  // like 2147483648 passes validation but overflows Postgres's 4-byte
  // integer column and surfaces as an unhandled 500.
  @IsOptional()
  @IsInt()
  @Min(-150)
  @Max(0)
  rssi?: number;

  @IsOptional()
  @IsNumber()
  snr?: number;
}
