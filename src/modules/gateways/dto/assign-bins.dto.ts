import { IsArray, IsUUID, ArrayNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class AssignBinsToGatewayDto {
  @ApiProperty({
    description: 'Array of SmartBin UUIDs to assign to this Gateway',
    type: [String],
    example: ['11111111-1111-1111-1111-111111111111'],
  })
  @IsArray()
  @ArrayNotEmpty({ message: 'binIds array cannot be empty' })
  @IsUUID('4', { each: true, message: 'Each binId must be a valid UUID' })
  binIds!: string[];
}
