import { ArgumentMetadata, BadRequestException } from '@nestjs/common';
import { ValidationPipe } from '../../../common/pipes/validation.pipe';
import { QueryPublicContentDto } from './query-public-content.dto';

describe('QueryPublicContentDto', () => {
  const pipe = new ValidationPipe();
  const meta: ArgumentMetadata = {
    type: 'query',
    metatype: QueryPublicContentDto,
    data: '',
  };

  it('accepts a supported language with a valid page', async () => {
    await expect(
      pipe.transform({ page: 'about', lang: 'km' }, meta),
    ).resolves.toMatchObject({ page: 'about', lang: 'km' });
  });

  it('rejects an unsupported public language', async () => {
    await expect(
      pipe.transform({ page: 'about', lang: 'fr' }, meta),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
