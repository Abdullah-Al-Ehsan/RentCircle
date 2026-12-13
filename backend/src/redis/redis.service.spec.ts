import type { EventEmitter } from 'node:events';
import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RedisService } from './redis.service.js';

// Replace ioredis with a bare event emitter, so the test can fire "error" and "ready" by hand.
vi.mock('ioredis', async () => {
  const { EventEmitter: Emitter } = await import('node:events');
  class FakeRedis extends Emitter {
    constructor() {
      super();
    }
    quit = vi.fn(() => Promise.resolve('OK'));
  }
  return { Redis: FakeRedis };
});

function setup() {
  const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  const service = new RedisService({ get: () => 'redis://fake' } as never);
  const redis = service.client as unknown as EventEmitter;
  return { warn, log, redis };
}

const refused = () => new Error('connect ECONNREFUSED 127.0.0.1:16379');

describe('RedisService connection logging', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs one warning, however many errors come in a row', () => {
    const { warn, redis } = setup();
    for (let i = 0; i < 5; i++) redis.emit('error', refused());

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('ECONNREFUSED'));
  });

  it('logs "restored" once when Redis comes back', () => {
    const { log, redis } = setup();
    redis.emit('error', refused());
    redis.emit('ready');
    redis.emit('ready');

    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('restored'));
  });

  it('stays quiet on a normal first connection', () => {
    const { warn, log, redis } = setup();
    redis.emit('ready');

    expect(warn).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('warns again if Redis goes down a second time', () => {
    const { warn, redis } = setup();
    redis.emit('error', refused());
    redis.emit('ready');
    redis.emit('error', refused());

    expect(warn).toHaveBeenCalledTimes(2);
  });
});