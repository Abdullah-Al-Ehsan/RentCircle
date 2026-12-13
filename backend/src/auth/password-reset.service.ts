
import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { hash } from 'argon2';
import { EmailAdapter } from '../adapters/email.adapter.js';
import { failClosed } from '../common/fail-closed.js';
import type { Env } from '../config/env.js';
import { RedisService } from '../redis/redis.service.js';
import { SessionsService } from '../sessions/sessions.service.js';
import { UserStatus } from '../users/entities/user.entity.js';
import { UsersService } from '../users/users.service.js';


const TOKEN_TTL_SECONDS = 30 * 60;
const COOLDOWN_SECONDS = 60;
const HOURLY_LIMIT = 5;
const HOUR_SECONDS = 60 * 60;

const SENT_MESSAGE = 'If the account exists, a reset link was sent';
const UNAVAILABLE = 'Password reset is temporarily unavailable. Please try again in a moment';



@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService<Env, true>,
    private readonly users: UsersService,
    private readonly sessions: SessionsService,
    private readonly emailAdapter: EmailAdapter,
  ) {}

  private tokenKey(tokenHash: string) {
    return `pwreset:token:${tokenHash}`;
  }
  private userKey(userId: string) {
    return `pwreset:user:${userId}`;
  }
  private cooldownKey(email: string) {
    return `pwreset:cooldown:${email}`;
  }
  private hourlyKey(email: string) {
    return `pwreset:hourly:${email}`;
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }


  // Always answers the same, whether or not the email has an account.
  async requestReset(rawEmail: string): Promise<{ message: string }> {
    const email = rawEmail.trim().toLowerCase();
    await this.enforceSendLimits(email);

    const user = await this.users.findByEmail(email);
    if (user && user.status === UserStatus.ACTIVE) {
      const token = await this.storeToken(user.id);
    // Not awaited on purpose: a slow email provider must not make the response slower for real accounts.
      void this.deliver(email, token);
    }
    return { message: SENT_MESSAGE };
  }




  async reset(token: string, newPassword: string): Promise<{ message: string }> {
    const userId = await failClosed(this.logger, UNAVAILABLE, () =>
      this.consumeToken(this.hashToken(token)),
    );
    const user = userId ? await this.users.findById(userId) : null;
    if (!user) throw new BadRequestException('Invalid or expired token');

    await this.users.updatePasswordHash(user.id, await hash(newPassword));
    await this.sessions.revokeAllForUser(user.id);
    // They just proved they control this mailbox.
    if (!user.emailVerifiedAt) await this.users.markEmailVerified(user.id);

    return { message: 'Password updated' };
  }





  // One request per 60 seconds and 5 per hour, for any email address.
  private async enforceSendLimits(email: string): Promise<void> {
    await failClosed(this.logger, UNAVAILABLE, async () => {
      const redis = this.redis.client;

      const free = await redis.set(this.cooldownKey(email), '1', 'EX', COOLDOWN_SECONDS, 'NX');
      if (free !== 'OK') {
        throw new HttpException(
          'Please wait 60 seconds before requesting another reset link',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }

      const count = await redis.incr(this.hourlyKey(email));
      await redis.expire(this.hourlyKey(email), HOUR_SECONDS, 'NX');
      if (count > HOURLY_LIMIT) {
        throw new HttpException(
          'Too many reset requests. Try again later',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    });
  }



  
  // Stores only the hash of the token. A new token replaces the user's older one.
  private async storeToken(userId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const tokenHash = this.hashToken(token);

    await failClosed(this.logger, UNAVAILABLE, async () => {
      const redis = this.redis.client;
      const oldHash = await redis.get(this.userKey(userId));

      const tx = redis.multi();
      if (oldHash) tx.del(this.tokenKey(oldHash));
      tx.set(this.tokenKey(tokenHash), userId, 'EX', TOKEN_TTL_SECONDS);
      tx.set(this.userKey(userId), tokenHash, 'EX', TOKEN_TTL_SECONDS);

      const replies = await tx.exec();
      if (!replies || replies.some(([err]) => err)) {
        throw new Error('Redis transaction failed');
      }
    });
    return token;
  }




  // GETDEL reads and deletes in one atomic step, so a token works exactly once.
  private async consumeToken(tokenHash: string): Promise<string | null> {
    const redis = this.redis.client;
    const userId = await redis.getdel(this.tokenKey(tokenHash));
    if (userId) await redis.del(this.userKey(userId));
    return userId;
  }

  private async deliver(to: string, token: string): Promise<void> {
    const base = this.config.get('APP_BASE_URL').replace(/\/+$/, '');
    const link = `${base}/reset-password?token=${token}`;
    try {
      await this.emailAdapter.send(
        to,
        'Reset your RentCircle password',
        `Someone asked to reset the password for your RentCircle account.\n\n` +
          `Open this link within 30 minutes to choose a new password:\n${link}\n\n` +
          `If you did not ask for this, ignore this email. Your password stays the same.`,
      );
    } catch (err) {
      // A failed email must never break the request.
      this.logger.error(`Failed to send reset email: ${(err as Error).message}`);
    }
  }
}