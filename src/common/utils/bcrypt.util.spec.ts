import * as bcrypt from 'bcrypt';
import { comparePassword, hashPassword } from './bcrypt.util';

jest.mock('bcrypt');

describe('bcrypt util', () => {
  afterEach(() => jest.resetAllMocks());

  it('hashes with 10 salt rounds by default', async () => {
    (bcrypt.hash as jest.Mock).mockResolvedValue('hashed');

    await expect(hashPassword('secret')).resolves.toBe('hashed');
    expect(bcrypt.hash).toHaveBeenCalledWith('secret', 10);
  });

  it('hashes with the given salt rounds', async () => {
    (bcrypt.hash as jest.Mock).mockResolvedValue('hashed');

    await hashPassword('secret', 4);
    expect(bcrypt.hash).toHaveBeenCalledWith('secret', 4);
  });

  it('compares a plain password against a hash', async () => {
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);

    await expect(comparePassword('secret', 'hashed')).resolves.toBe(true);
    expect(bcrypt.compare).toHaveBeenCalledWith('secret', 'hashed');
  });
});
