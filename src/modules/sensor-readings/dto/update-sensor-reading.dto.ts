import { PartialType, OmitType } from '@nestjs/swagger';
import { CreateSensorReadingDto } from './create-sensor-reading.dto';

/** Readings are append-only; kept for completeness */
export class UpdateSensorReadingDto extends PartialType(
  OmitType(CreateSensorReadingDto, ['binId'] as const),
) {}
