import { IsBoolean, IsOptional } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class ApiSettingsDto {
  @ApiPropertyOptional({
    description:
      'Toggle enabling or disabling public citizen endpoints (/public/*)',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  enablePublicApi?: boolean;

  @ApiPropertyOptional({
    description: 'Enforce presence of explicit x-api-version request header',
    example: false,
  })
  @IsOptional()
  @IsBoolean()
  apiVersionHeaderRequired?: boolean;
}
