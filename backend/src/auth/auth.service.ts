import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { hash, verify } from 'argon2';
import type { Env } from '../config/env.js';
import { SessionsService } from '../sessions/sessions.service.js';
import { User, UserStatus } from '../users/entities/user.entity.js';
import { UsersService } from '../users/users.service.js';
import { EmailOtpService } from './email-otp.service.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { ResendEmailOtpDto } from './dto/resend-email-otp.dto/resend-email-otp.dto.js';
import { VerifyEmailDto } from './dto/verify-email.dto/verify-email.dto.js';
import { LoginThrottleService } from './login-throttle.service.js';



@Injectable()
export class AuthService implements OnModuleInit {
  private readonly logger = new Logger(AuthService.name);
  private dummyHash!: string;

  constructor(
    private readonly users: UsersService,
    private readonly sessions: SessionsService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
    private readonly otp: EmailOtpService,
    private readonly throttle: LoginThrottleService,
  ) { }

  async onModuleInit(): Promise<void> {
    this.dummyHash = await hash(randomUUID());
  }



  async register(dto: RegisterDto) {
    const email = dto.email.trim().toLowerCase();
    const phone = this.normalizePhone(dto.phone);

    if (await this.users.findByEmail(email)) {
      throw new ConflictException('Email already registered');
    }
    if (await this.users.findByPhone(phone)) {
      throw new ConflictException('Phone already registered');
    }

    const passwordHash = await hash(dto.password);
    try {
      const user = await this.users.create({
        name: dto.name.trim(),
        email,
        phone,
        passwordHash,
      });
      await this.sendSignupCode(email);
      return this.publicUser(user);
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        throw new ConflictException('Email or phone already registered');
      }
      throw err;
    }
  }



  async verifyEmail(dto: VerifyEmailDto) {
    const email = dto.email.trim().toLowerCase();
    const ok = await this.otp.verify(email, dto.code);
    const user = ok ? await this.users.findByEmail(email) : null;


    if (!ok || !user) throw new BadRequestException('Invalid or expired code');

    if (!user.emailVerifiedAt) await this.users.markEmailVerified(user.id);
    return { message: 'Email verified' };
  }

  async resendEmailOtp(dto: ResendEmailOtpDto) {
    const email = dto.email.trim().toLowerCase();


    await this.otp.enforceSendLimits(email);

    const user = await this.users.findByEmail(email);
    if (user && !user.emailVerifiedAt) {
      await this.otp.createAndSend(email);
    }
    return { message: 'If the account exists and is not verified, a new code was sent' };
  }





  async login(dto: LoginDto, device: string | null, ip: string) {
    const email = dto.email.trim().toLowerCase();

    // Count this attempt first (atomically). If this IP, or this IP + account, has tried too often,
    //  we refuse here, before any argon2 work.
    await this.throttle.begin(ip, email);

    const user = await this.users.findByEmail(email);
    
    const passwordOk = await verify(user?.passwordHash ?? this.dummyHash, dto.password);

    if (!user || !passwordOk) {
      throw new UnauthorizedException('Invalid email or password');
    }

    await this.throttle.recordSuccess(ip, email);

    if (user.status !== UserStatus.ACTIVE) {
      throw new ForbiddenException('Account is not active');
    }

    return this.issueTokens(user, randomUUID(), device);
  }





  async refresh(token: string | undefined, device: string | null) {
    if (!token) throw new UnauthorizedException('Missing refresh token');

    const session = await this.sessions.findByToken(token);
    if (!session) throw new UnauthorizedException('Invalid refresh token');


    if (session.revokedAt) {
      await this.sessions.revokeFamily(session.familyId);
      throw new UnauthorizedException('Refresh token reuse detected');
    }
    if (session.expiresAt.getTime() < Date.now()) {
      throw new UnauthorizedException('Refresh token expired');
    }


    const claimed = await this.sessions.revokeIfActive(session.id);
    if (!claimed) {
      await this.sessions.revokeFamily(session.familyId);
      throw new UnauthorizedException('Refresh token reuse detected');
    }

    const user = await this.users.findById(session.userId);
    if (!user || user.status !== UserStatus.ACTIVE) {
      await this.sessions.revokeFamily(session.familyId);
      throw new UnauthorizedException('Account is not active');
    }

    return this.issueTokens(user, session.familyId, device);
  }

  async logout(token: string | undefined): Promise<void> {
    if (!token) return;
    const session = await this.sessions.findByToken(token);
    if (session) await this.sessions.revokeFamily(session.familyId);
  }

  private async sendSignupCode(email: string) {
    try {
      await this.otp.issue(email);
    } catch (err) {
      this.logger.error(`Could not send signup code: ${(err as Error).message}`);
    }
  }

  private async issueTokens(user: User, familyId: string, device: string | null) {
    const accessToken = await this.jwt.signAsync({ sub: user.id, role: user.role });
    const refresh = await this.sessions.create(
      user.id,
      familyId,
      this.config.get('REFRESH_TTL_DAYS'),
      device,
    );
    return {
      accessToken,
      refreshToken: refresh.token,
      refreshExpiresAt: refresh.expiresAt,
      user: this.publicUser(user),
    };
  }

  private normalizePhone(phone: string): string {
    let digits = phone.replace(/\D/g, '');
    if (digits.startsWith('880')) digits = digits.slice(3);
    if (digits.startsWith('0')) digits = digits.slice(1);
    return `+880${digits}`;
  }

  private publicUser(user: User) {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      trustLevel: user.trustLevel,
      emailVerified: user.emailVerifiedAt !== null,
    };
  }
}