import {
  ArgumentMetadata,
  ValidationPipe as NestValidationPipe,
} from '@nestjs/common';
import { ChirpStackUplinkDto } from '../../modules/iot/dto/chirpstack-uplink.dto';

export class ValidationPipe extends NestValidationPipe {
  constructor() {
    super({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      disableErrorMessages: process.env.NODE_ENV === 'production',
    });
  }

  override async transform(
    value: unknown,
    metadata: ArgumentMetadata,
  ): Promise<unknown> {
    if (metadata.metatype === ChirpStackUplinkDto) {
      return value;
    }
    return (await super.transform(value, metadata)) as unknown;
  }
}
