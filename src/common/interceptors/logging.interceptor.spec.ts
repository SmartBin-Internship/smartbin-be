import { of, throwError } from 'rxjs';
import { LoggingInterceptor } from './logging.interceptor';
import { ExecutionContext, CallHandler } from '@nestjs/common';

describe('LoggingInterceptor', () => {
  let interceptor: LoggingInterceptor;

  beforeEach(() => {
    interceptor = new LoggingInterceptor();
  });

  const createMockContext = (
    method = 'GET',
    originalUrl = '/test',
    statusCode = 200,
  ) => {
    return {
      switchToHttp: jest.fn().mockReturnValue({
        getRequest: jest.fn().mockReturnValue({ method, originalUrl }),
        getResponse: jest.fn().mockReturnValue({ statusCode }),
      }),
    } as unknown as ExecutionContext;
  };

  it('should be defined', () => {
    expect(interceptor).toBeDefined();
  });

  it('should log successful requests', (done) => {
    const context = createMockContext('GET', '/api/bins', 200);
    const next: CallHandler = {
      handle: () => of({ data: 'ok' }),
    };

    interceptor.intercept(context, next).subscribe({
      next: (val) => {
        expect(val).toEqual({ data: 'ok' });
      },
      complete: () => done(),
    });
  });

  it('should log failed requests with Error instance', (done) => {
    const context = createMockContext('POST', '/api/bins', 500);
    const next: CallHandler = {
      handle: () => throwError(() => new Error('Server error')),
    };

    interceptor.intercept(context, next).subscribe({
      error: (err) => {
        expect(err.message).toBe('Server error');
        done();
      },
    });
  });

  it('should log failed requests with non-Error object', (done) => {
    const context = createMockContext('POST', '/api/bins', 500);
    const next: CallHandler = {
      handle: () => throwError(() => 'String error'),
    };

    interceptor.intercept(context, next).subscribe({
      error: (err) => {
        expect(err).toBe('String error');
        done();
      },
    });
  });
});
