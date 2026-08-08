import { IsArray, IsUUID } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class AssignBinsDto {
  /** Array of SmartBin UUIDs to assign to this owner @example ["d3b07384-d113-424a-8d02-1a4034878a87"] */
  @ApiProperty({
    description: 'Array of SmartBin UUIDs to assign to this owner',
    example: ['d3b07384-d113-424a-8d02-1a4034878a87'],
  })
  @IsArray()
  @IsUUID('4', { each: true, message: 'Each bin ID must be a valid UUID' })
  binIds: string[];
}
