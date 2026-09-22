import { HttpException, HttpStatus } from '@nestjs/common';
import { ArgumentsHost } from '@nestjs/common';
import { HttpExceptionFilter } from './http-exception.filter';

describe('HttpExceptionFilter', () => {
  let filter: HttpExceptionFilter;
  let mockJson: jest.Mock;
  let mockStatus: jest.Mock;
  let mockResponse: { status: jest.Mock; headersSent?: boolean };
  let mockRequest: { method: string; url: string };
  let mockHost: ArgumentsHost;

  beforeEach(() => {
    filter = new HttpExceptionFilter();
    mockJson = jest.fn();
    mockStatus = jest.fn().mockReturnValue({ json: mockJson });

    mockResponse = {
      status: mockStatus,
      headersSent: false,
    };

    mockRequest = {
      method: 'GET',
      url: '/test',
    };

    mockHost = {
      getType: jest.fn().mockReturnValue('http'),
      switchToHttp: () => ({
        getResponse: () => mockResponse,
        getRequest: () => mockRequest,
      }),
    } as unknown as ArgumentsHost;
  });

  it('should format standard HttpException response', () => {
    const exception = new HttpException(
      'Forbidden resource',
      HttpStatus.FORBIDDEN,
    );

    filter.catch(exception, mockHost);

    expect(mockStatus).toHaveBeenCalledWith(HttpStatus.FORBIDDEN);
    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        statusCode: HttpStatus.FORBIDDEN,
        message: 'Forbidden resource',
        timestamp: expect.any(String),
      }),
    );
  });

  it('should format object-based HttpException response with error field', () => {
    const exception = new HttpException(
      { message: ['email is invalid'], error: 'Bad Request', statusCode: 400 },
      HttpStatus.BAD_REQUEST,
    );

    filter.catch(exception, mockHost);

    expect(mockStatus).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        statusCode: HttpStatus.BAD_REQUEST,
        message: ['email is invalid'],
        error: 'Bad Request',
        timestamp: expect.any(String),
      }),
    );
  });

  it('should format unknown Error as internal server error', () => {
    const exception = new Error('Database connection failed');

    filter.catch(exception, mockHost);

    expect(mockStatus).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        timestamp: expect.any(String),
      }),
    );
  });

  it('should ignore non-http execution contexts (e.g. ws or rpc)', () => {
    (mockHost.getType as jest.Mock).mockReturnValue('ws');

    filter.catch(
      new HttpException('WS error', HttpStatus.BAD_REQUEST),
      mockHost,
    );

    expect(mockStatus).not.toHaveBeenCalled();
    expect(mockJson).not.toHaveBeenCalled();
  });

  it('should not send response if headers have already been sent', () => {
    mockResponse.headersSent = true;

    filter.catch(
      new HttpException('Already sent', HttpStatus.BAD_REQUEST),
      mockHost,
    );

    expect(mockStatus).not.toHaveBeenCalled();
    expect(mockJson).not.toHaveBeenCalled();
  });
});
