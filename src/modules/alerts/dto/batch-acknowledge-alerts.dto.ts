import { ApiProperty } from '@nestjs/swagger';
import { ArrayNotEmpty, IsArray, IsUUID } from 'class-validator';

export class BatchAcknowledgeAlertsDto {
  @ApiProperty({
    description: 'List of Alert UUIDs to acknowledge',
    example: ['d9b2d63d-a233-4123-8478-f033a3ef5611'],
  })
  @IsArray()
  @ArrayNotEmpty()
  @IsUUID('4', { each: true, message: 'Each alert ID must be a valid UUID' })
  ids!: string[];
}
