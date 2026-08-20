import { ValidationPipe } from './validation.pipe';

describe('ValidationPipe', () => {
  it('should be defined with standard options', () => {
    const pipe = new ValidationPipe();
    expect(pipe).toBeDefined();
  });
});
