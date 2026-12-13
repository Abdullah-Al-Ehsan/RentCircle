import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { UsersModule } from '../users/users.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import type { Env } from '../config/env.js';
import { SessionsModule } from '../sessions/sessions.module.js';
import { EmailOtpService } from './email-otp.service.js';
import { LoginThrottleService } from './login-throttle.service.js';
import { PasswordResetService } from './password-reset.service.js';

@Module({
  imports: [
    UsersModule,
    SessionsModule,
    JwtModule.registerAsync({
      global: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        secret: config.get('JWT_ACCESS_SECRET'),
        signOptions: { expiresIn: config.get('JWT_ACCESS_TTL_SECONDS') },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, EmailOtpService, LoginThrottleService, PasswordResetService],
})
export class AuthModule {}