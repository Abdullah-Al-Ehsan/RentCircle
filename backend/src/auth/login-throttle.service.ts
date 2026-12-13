import { createHash } from 'node:crypto';
import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { RedisService } from '../redis/redis.service.js';

const WINDOW_SECONDS = 15 * 60;
const MAX_ATTEMPTS_PER_IP_AND_ACCOUNT = 5;
const MAX_ATTEMPTS_PER_IP = 30;

@Injectable()
export class LoginThrottleService {
  private readonly logger = new Logger(LoginThrottleService.name);

  constructor(private readonly redis: RedisService) {}



  // The email is hashed so the key stays short and safe, however long the input is.
  private pairKey(ip: string, email: string) {
    const digest = createHash('sha256').update(email).digest('hex');
    return `login:attempts:pair:${ip}:${digest}`;
  }
  private ipKey(ip: string) {
    return `login:attempts:ip:${ip}`;
  }


  // Counts this attempt and refuses it if a limit is passed. Call before checking the password.
  async begin(ip: string, email: string): Promise<void> {
    let counts: { pair: number; ip: number };
    try {
      counts = await this.countAttempt(ip, email);
    } catch (err) {
      // Fail open: login must keep working when Redis is down (see Step 10 notes).
      this.logger.error(`Login rate limit skipped, Redis problem: ${(err as Error).message}`);
      return;
    }

    if (counts.pair > MAX_ATTEMPTS_PER_IP_AND_ACCOUNT || counts.ip > MAX_ATTEMPTS_PER_IP) {
      throw new HttpException(
        'Too many login attempts. Try again in a few minutes',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }



  // The password was right: reset the account counter and give the IP its attempt back.
  async recordSuccess(ip: string, email: string): Promise<void> {
    try {
      const redis = this.redis.client;
      await redis.del(this.pairKey(ip, email));



      // Only decrement a positive count: DECR on an expired key would create a
      // key at -1 with no expiry.
      const current = Number(await redis.get(this.ipKey(ip)));
      if (current > 0) await redis.decr(this.ipKey(ip));
    } catch (err) {
      this.logger.error(`Could not reset login counters: ${(err as Error).message}`);
    }
  }

  
  private async countAttempt(ip: string, email: string) {
    const pairKey = this.pairKey(ip, email);
    const ipKey = this.ipKey(ip);

    const replies = await this.redis.client
      .multi()
      .incr(pairKey)
      .expire(pairKey, WINDOW_SECONDS, 'NX')
      .incr(ipKey)
      .expire(ipKey, WINDOW_SECONDS, 'NX')
      .exec();

    if (!replies) throw new Error('Redis transaction was discarded');
    for (const [err] of replies) {
      if (err) throw err;
    }
    return { pair: Number(replies[0][1]), ip: Number(replies[2][1]) };
  }
}