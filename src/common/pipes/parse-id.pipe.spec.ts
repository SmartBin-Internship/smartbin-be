import { BadRequestException } from '@nestjs/common';
import { ParseIdPipe } from './parse-id.pipe';

describe('ParseIdPipe', () => {
  const metadata = { type: 'param' as const, data: 'id' };

  it('passes a v4 UUID through unchanged', async () => {
    const id = '3f2b8c1e-9a4d-4e6f-8b1a-2c3d4e5f6a7b';

    await expect(ParseIdPipe.transform(id, metadata)).resolves.toBe(id);
  });

  it('rejects a value that is not a v4 UUID', async () => {
    await expect(ParseIdPipe.transform('not-a-uuid', metadata)).rejects.toThrow(
      BadRequestException,
    );
  });
});
