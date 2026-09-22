import { BadRequestException } from '@nestjs/common';

export class InvalidIotPayloadException extends BadRequestException {
  constructor(message = 'Invalid IoT sensor payload') {
    super(message);
  }
}
