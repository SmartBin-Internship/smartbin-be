import { ValidationPipe } from './validation.pipe';
import { ChirpStackUplinkDto } from '../../modules/iot/dto/chirpstack-uplink.dto';

describe('ValidationPipe', () => {
  it('should be defined with standard options', () => {
    const pipe = new ValidationPipe();
    expect(pipe).toBeDefined();
  });

  it('should bypass strict whitelist validation when metatype is ChirpStackUplinkDto', async () => {
    const pipe = new ValidationPipe();
    const payload = {
      deviceInfo: { devEui: '123' },
      extraUnknownFieldThatChirpstackSends: true,
    };
    const result = await pipe.transform(payload, {
      type: 'body',
      metatype: ChirpStackUplinkDto,
    });
    expect(result).toBe(payload);
  });
});
