import { HttpException, Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoginThrottleService } from './login-throttle.service.js';

interface Chain {
  incr: () => Chain;
  expire: () => Chain;
  exec: () => Promise<unknown>;
}

// A fake Redis transaction. Replies are in the order: incr pair, expire pair, incr ip, expire ip.
function countsChain(pair: number, ip: number): Chain {
  const chain: Chain = {
    incr: () => chain,
    expire: () => chain,
    exec: () =>
      Promise.resolve([
        [null, pair],
        [null, 1],
        [null, ip],
        [null, 1],
      ]),
  };
  return chain;
}

function makeService(client: Record<string, unknown>) {
  return new LoginThrottleService({ client } as never);
}

describe('LoginThrottleService', () => {
  let logError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    logError = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('begin', () => {
    it('allows an attempt exactly at both limits (5 and 30)', async () => {
      const service = makeService({ multi: () => countsChain(5, 30) });
      await expect(service.begin('1.2.3.4', 'a@b.com')).resolves.toBeUndefined();
    });

    it('refuses with 429 when the IP + account limit is passed', async () => {
      const service = makeService({ multi: () => countsChain(6, 6) });
      const err = await service.begin('1.2.3.4', 'a@b.com').catch((e: unknown) => e);

      expect(err).toBeInstanceOf(HttpException);
      expect((err as HttpException).getStatus()).toBe(429);
    });

    it('refuses with 429 when the IP limit is passed', async () => {
      const service = makeService({ multi: () => countsChain(1, 31) });
      const err = await service.begin('1.2.3.4', 'a@b.com').catch((e: unknown) => e);

      expect(err).toBeInstanceOf(HttpException);
      expect((err as HttpException).getStatus()).toBe(429);
    });

    it('fails open and logs when Redis is down', async () => {
      const chain: Chain = {
        incr: () => chain,
        expire: () => chain,
        exec: () => Promise.reject(new Error('Connection is closed.')),
      };
      const service = makeService({ multi: () => chain });

      await expect(service.begin('1.2.3.4', 'a@b.com')).resolves.toBeUndefined();
      expect(logError).toHaveBeenCalledTimes(1);
    });
  });

  describe('recordSuccess', () => {
    it('deletes the account counter and decrements a positive IP counter', async () => {
      const del = vi.fn(() => Promise.resolve(1));
      const decr = vi.fn(() => Promise.resolve(2));
      const service = makeService({ del, get: () => Promise.resolve('3'), decr });

      await service.recordSuccess('1.2.3.4', 'a@b.com');

      expect(del).toHaveBeenCalledTimes(1);
      expect(decr).toHaveBeenCalledTimes(1);
    });

    it('does not decrement when the IP counter is missing', async () => {
      const decr = vi.fn(() => Promise.resolve(-1));
      const service = makeService({
        del: () => Promise.resolve(0),
        get: () => Promise.resolve(null),
        decr,
      });

      await service.recordSuccess('1.2.3.4', 'a@b.com');

      expect(decr).not.toHaveBeenCalled();
    });

    it('swallows Redis errors, a successful login must never fail here', async () => {
      const service = makeService({ del: () => Promise.reject(new Error('down')) });

      await expect(service.recordSuccess('1.2.3.4', 'a@b.com')).resolves.toBeUndefined();
      expect(logError).toHaveBeenCalledTimes(1);
    });
  });
});