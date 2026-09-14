import { DocumentBuilder } from '@nestjs/swagger';

export const swaggerConfig = new DocumentBuilder()
  .setTitle('SmartBin Back-Office & Owner Web API')
  .setDescription(
    'API documentation for SmartBin Platform. ' +
      'Supports Super Admin Owner Management, IoT telemetry ingestion, real-time bin monitoring, and profile management.',
  )
  .setVersion('1.0.0')
  .addBearerAuth(
    {
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
      name: 'Authorization',
      description:
        'Paste your JWT token (Bearer prefix is added automatically)',
    },
    'JWT-auth',
  )
  .addApiKey(
    {
      type: 'apiKey',
      name: 'x-api-key',
      in: 'header',
      description:
        'Machine API Key for IoT workers and gateways (x-api-key header)',
    },
    'Api-Key',
  )
  .addTag('Authentication', 'Owner and Admin login and session management')
  .addTag(
    'Owner Management',
    'Super Admin CRUD operations for Owner accounts and SmartBin assignments',
  )
  .addTag('Users', 'Profile management and account settings')
  .addTag('Dashboard', 'KPI metrics, map telemetry, and analytics trends')
  .addTag('Bins', 'Smart bin monitoring and status tracking')
  .addTag(
    'Gateways',
    'LoRaWAN and SmartBin Gateway management, assignments, and heartbeat monitoring',
  )
  .addTag('Alerts', 'System-generated notifications')
  .addTag(
    'Public',
    'Unauthenticated read-only endpoints consumed by the public marketing website',
  )
  .addTag(
    'CMS',
    'Super Admin management of public website content, products, and FAQs',
  )
  .addTag(
    'System Settings',
    'Super Admin runtime configuration for authentication, notifications, api, and maintenance',
  )
  .build();
