import { BadRequestException } from '@nestjs/common';
import { InvalidIotPayloadException } from './invalid-iot-payload.exception';

describe('InvalidIotPayloadException', () => {
  it('is a 400 with the default message', () => {
    const error = new InvalidIotPayloadException();

    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getStatus()).toBe(400);
    expect(error.message).toBe('Invalid IoT sensor payload');
  });

  it('accepts a custom message', () => {
    expect(new InvalidIotPayloadException('Missing binId').message).toBe(
      'Missing binId',
    );
  });
});
