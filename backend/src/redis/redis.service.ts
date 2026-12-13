import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import type { Env } from '../config/env.js';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private down = false;

  readonly client: Redis;

  constructor(config: ConfigService<Env, true>) {
    this.client = new Redis(config.get('REDIS_URL'), { maxRetriesPerRequest: 2 });

    // ioredis emits an "error" event on every failed reconnect. Without a listener
    // it prints each one. Here we log the first, stay quiet until Redis is back.
    this.client.on('error', (err: Error) => {
      if (this.down) return;
      this.down = true;
      this.logger.warn(
        `Redis is unreachable (${err.message || err.name}). Retrying in the background; this is logged once.`,
      );
    });

    this.client.on('ready', () => {
      if (!this.down) return;
      this.down = false;
      this.logger.log('Redis connection restored');
    });
  }

  ping(): Promise<string> {
    return this.client.ping();
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.quit();
  }
}