import { DocumentBuilder } from '@nestjs/swagger';

export const swaggerConfig = new DocumentBuilder()
  .setTitle('SmartBin Owner Web API')
  .setDescription(
    'API documentation for SmartBin Owner Web Portal. ' +
      'Supports IoT telemetry ingestion, real-time bin monitoring, and owner profile management.',
  )
  .setVersion('1.0.0')
  .addBearerAuth(
    {
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
      name: 'Authorization',
      description: 'Enter JWT token in format: Bearer <token>',
    },
    'JWT-auth',
  )
  .addTag('Authentication', 'Owner login and session management')
  .addTag(
    'Users',
    'Profile management (avatar_url, phone) and account settings',
  )
  .addTag('Bins', 'Smart bin monitoring and status tracking')
  .addTag('Alerts', 'System-generated notifications')
  .build();
