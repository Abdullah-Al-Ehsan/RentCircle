
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { Env } from '../config/env.js';
import { parseOrigins } from './cors-origins.js';



export function configureApp(app: INestApplication): void {
  const config = app.get<ConfigService<Env, true>>(ConfigService);



  // Browsers may call the API only from the listed origins. Without CORS_ORIGINS
  // the only allowed origin is the frontend (APP_BASE_URL). Bad values throw here.

  const corsOrigins = config.get('CORS_ORIGINS');
  const origins = parseOrigins(corsOrigins?.trim() ? corsOrigins : config.get('APP_BASE_URL'));

  app.use(helmet());
  app.enableCors({
    origin: origins,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
    maxAge: 600,
  });
  app.use(cookieParser());
  app.setGlobalPrefix('api/v1', { exclude: ['health'] });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
}