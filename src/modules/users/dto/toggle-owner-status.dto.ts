import { IsBoolean, IsNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ToggleOwnerStatusDto {
  /** Account active status @example false */
  @ApiProperty({
    description:
      'Account active status (true to activate, false to deactivate)',
    example: false,
  })
  @IsNotEmpty()
  @IsBoolean()
  isActive: boolean;
}
