import { IsEnum, IsNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { BinStatusEnum } from '../entities/bin-status.entity';

export class UpdateBinStatusDto {
  @ApiProperty({
    description:
      'Operational status for the bin (available, offline, maintenance, warning, full)',
    enum: BinStatusEnum,
    example: BinStatusEnum.MAINTENANCE,
  })
  @IsEnum(BinStatusEnum, {
    message:
      'Status must be one of: available, warning, full, offline, maintenance',
  })
  @IsNotEmpty({ message: 'Status cannot be empty' })
  status!: BinStatusEnum;
}
