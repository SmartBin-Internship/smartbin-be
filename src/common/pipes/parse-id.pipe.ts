import { ParseUUIDPipe } from '@nestjs/common';

export const ParseIdPipe = new ParseUUIDPipe({ version: '4' });
