import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailAdapter } from '../adapters/email.adapter.js';
import type { Env } from '../config/env.js';
import { RedisService } from '../redis/redis.service.js';

const CODE_TTL_SECONDS = 10 * 60;
const COOLDOWN_SECONDS = 60;
const HOURLY_LIMIT = 5;
const HOUR_SECONDS = 60 * 60;
const MAX_GUESSES = 5;

@Injectable()
export class EmailOtpService {
  private readonly logger = new Logger(EmailOtpService.name);

  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService<Env, true>,
    private readonly emailAdapter: EmailAdapter,
  ) {}

  private codeKey(email: string) {
    return `otp:email:code:${email}`;
  }
  private attemptsKey(email: string) {
    return `otp:email:attempts:${email}`;
  }
  private cooldownKey(email: string) {
    return `otp:email:cooldown:${email}`;
  }
  private hourlyKey(email: string) {
    return `otp:email:hourly:${email}`;
  }

  private sign(email: string, code: string): string {
    return createHmac('sha256', this.config.get('OTP_HMAC_SECRET'))
      .update(`${email}:${code}`)
      .digest('hex');
  }

  private tooMany(message: string) {
    return new HttpException(message, HttpStatus.TOO_MANY_REQUESTS);
  }




// Fail closed: if Redis breaks, we refuse the request with 503. We never skip cooldown, the hourly limit
// or the guess counter. Errors that are already HTTP errors (like our 429) pass through untouched.


  private async failClosed<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (err) {
      if (err instanceof HttpException) throw err;
      this.logger.error(`Redis problem in the OTP flow: ${(err as Error).message}`);
      throw new ServiceUnavailableException(
        'Verification is temporarily unavailable. Please try again in a moment',
      );
    }
  }

  

  // One send per 60 seconds and 5 per hour, for any email address.
  async enforceSendLimits(email: string): Promise<void> {
    await this.failClosed(async () => {
      const redis = this.redis.client;

      const free = await redis.set(this.cooldownKey(email), '1', 'EX', COOLDOWN_SECONDS, 'NX');
      if (free !== 'OK') {
        throw this.tooMany('Please wait 60 seconds before requesting another code');
      }

      const count = await redis.incr(this.hourlyKey(email));
      await redis.expire(this.hourlyKey(email), HOUR_SECONDS, 'NX');
      if (count > HOURLY_LIMIT) {
        throw this.tooMany('Too many codes requested. Try again later');
      }
    });
  }



  async createAndSend(email: string): Promise<void> {
    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');

    await this.failClosed(() =>
      this.redis.client
        .multi()
        .set(this.codeKey(email), this.sign(email, code), 'EX', CODE_TTL_SECONDS)
        .del(this.attemptsKey(email))
        .exec(),
    );

    try {
      await this.emailAdapter.send(
        email,
        'Your RentCircle verification code',
        `Your verification code is ${code}. It expires in 10 minutes.`,
      );
    } catch (err) {
      this.logger.error(`Failed to send OTP email: ${(err as Error).message}`);
    }
  }

  async issue(email: string): Promise<void> {
    await this.enforceSendLimits(email);
    await this.createAndSend(email);
  }

  async verify(email: string, code: string): Promise<boolean> {
    return this.failClosed(async () => {
      const redis = this.redis.client;

      const stored = await redis.get(this.codeKey(email));
      if (!stored) return false;

      const attempts = await redis.incr(this.attemptsKey(email));
      await redis.expire(this.attemptsKey(email), CODE_TTL_SECONDS, 'NX');
      if (attempts > MAX_GUESSES) {
        await redis.del(this.codeKey(email), this.attemptsKey(email));
        return false;
      }

      const given = Buffer.from(this.sign(email, code), 'hex');
      const expected = Buffer.from(stored, 'hex');
      const match = given.length === expected.length && timingSafeEqual(given, expected);

      if (!match) {
        if (attempts >= MAX_GUESSES) {
          await redis.del(this.codeKey(email), this.attemptsKey(email));
        }
        return false;
      }

      const deleted = await redis.del(this.codeKey(email));
      await redis.del(this.attemptsKey(email));
      return deleted === 1;
    });
  }
}