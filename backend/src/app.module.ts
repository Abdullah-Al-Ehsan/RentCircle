
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { validateEnv, type Env } from './config/env.js';
import { HealthModule } from './health/health.module.js';
import { UsersModule } from './users/users.module.js';
import { SessionsModule } from './sessions/sessions.module.js';
import { AuthModule } from './auth/auth.module.js';
import { RedisModule } from './redis/redis.module.js';
import { AdaptersModule } from './adapters/adapters.module.js';
import { SettingsModule } from './settings/settings.module.js';
import { CategoriesModule } from './categories/categories.module.js';
import { ItemsModule } from './items/items.module.js';
import { RentalsModule } from './rentals/rentals.module.js';
import { AuditModule } from './audit/audit.module.js';

@Module({
  imports: [
    HealthModule,
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        type: 'postgres',
        host: config.get('DB_HOST'),
        port: config.get('DB_PORT'),
        username: config.get('DB_USER'),
        password: config.get('DB_PASSWORD'),
        database: config.get('DB_NAME'),
        autoLoadEntities: true,
        synchronize: false,
      }),
    }),
    UsersModule,
    SessionsModule,
    AuthModule,
    RedisModule,
    AdaptersModule,
    SettingsModule,
    CategoriesModule,
    ItemsModule,
    RentalsModule,
    AuditModule,
  ],
  controllers: [],
  providers: [],
})
export class AppModule {}