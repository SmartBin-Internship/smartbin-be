import { IsBoolean, IsNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpdateGatewayStatusDto {
  @ApiProperty({
    description: 'Set gateway online (true) or offline (false)',
    example: true,
  })
  @IsNotEmpty()
  @IsBoolean()
  isOnline!: boolean;
}
