import { ArgumentMetadata, BadRequestException } from '@nestjs/common';
import { ValidationPipe } from '../../../common/pipes/validation.pipe';
import { QueryPublicProductsDto } from './query-public-products.dto';

describe('QueryPublicProductsDto', () => {
  const pipe = new ValidationPipe();
  const meta: ArgumentMetadata = {
    type: 'query',
    metatype: QueryPublicProductsDto,
    data: '',
  };

  it('accepts a supported public language', async () => {
    await expect(pipe.transform({ lang: 'km' }, meta)).resolves.toMatchObject({
      lang: 'km',
    });
  });

  it('rejects an unsupported public language', async () => {
    await expect(pipe.transform({ lang: 'fr' }, meta)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
