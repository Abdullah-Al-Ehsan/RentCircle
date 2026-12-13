import { HttpException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EmailOtpService } from './email-otp.service.js';

interface Chain {
  set: () => Chain;
  del: () => Chain;
  exec: () => Promise<never>;
}

const down = () => Promise.reject(new Error('Connection is closed.'));

function makeService(client: Record<string, unknown>) {
  const send = vi.fn(() => Promise.resolve());
  const service = new EmailOtpService(
    { client } as never,
    { get: () => 'test-secret' } as never,
    { send } as never,
  );
  return { service, send };
}

describe('EmailOtpService when Redis is down (fail closed)', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('refuses a send request with 503 instead of skipping the limits', async () => {
    const { service } = makeService({ set: down });

    await expect(service.enforceSendLimits('a@b.com')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('keeps the normal 429 when the cooldown is active, not a 503', async () => {
    const { service } = makeService({ set: () => Promise.resolve(null) });

    const err = await service.enforceSendLimits('a@b.com').catch((e: unknown) => e);

    expect(err).toBeInstanceOf(HttpException);
    expect(err).not.toBeInstanceOf(ServiceUnavailableException);
    expect((err as HttpException).getStatus()).toBe(429);
  });

  it('refuses to create a code with 503 and sends no email', async () => {
    const chain: Chain = { set: () => chain, del: () => chain, exec: down };
    const { service, send } = makeService({ multi: () => chain });

    await expect(service.createAndSend('a@b.com')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses to verify a code with 503, it never answers "wrong code" or "ok"', async () => {
    const { service } = makeService({ get: down });

    await expect(service.verify('a@b.com', '123456')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});