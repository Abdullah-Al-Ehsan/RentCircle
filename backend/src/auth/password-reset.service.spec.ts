
import { createHash } from 'node:crypto';
import {
  BadRequestException,
  HttpException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UserStatus } from '../users/entities/user.entity.js';
import { PasswordResetService } from './password-reset.service.js';

vi.mock('argon2', () => ({ hash: vi.fn(() => Promise.resolve('new-hash')) }));

interface Chain {
  set: (...args: unknown[]) => Chain;
  del: (...args: unknown[]) => Chain;
  exec: () => Promise<unknown[]>;
}

const down = () => Promise.reject(new Error('Connection is closed.'));
const activeUser = { id: 'u1', status: UserStatus.ACTIVE, emailVerifiedAt: null as Date | null };
const SENT = { message: 'If the account exists, a reset link was sent' };
const TOKEN = 'A'.repeat(43);

function makeService(options: { redis?: Record<string, unknown>; user?: unknown } = {}) {
  const setCalls: unknown[][] = [];
  const chain: Chain = {
    set: (...args) => {
      setCalls.push(args);
      return chain;
    },
    del: () => chain,
    exec: () => Promise.resolve([]),
  };
  const redis = {
    set: vi.fn(() => Promise.resolve('OK')),
    incr: vi.fn(() => Promise.resolve(1)),
    expire: vi.fn(() => Promise.resolve(1)),
    get: vi.fn(() => Promise.resolve(null)),
    getdel: vi.fn(() => Promise.resolve(null)),
    del: vi.fn(() => Promise.resolve(1)),
    multi: vi.fn(() => chain),
    ...options.redis,
  };

  const user = options.user === undefined ? null : options.user;
  const users = {
    findByEmail: vi.fn(() => Promise.resolve(user)),
    findById: vi.fn(() => Promise.resolve(user)),
    updatePasswordHash: vi.fn(() => Promise.resolve()),
    markEmailVerified: vi.fn(() => Promise.resolve()),
  };
  const sessions = { revokeAllForUser: vi.fn(() => Promise.resolve()) };
  const send = vi.fn<(to: string, subject: string, body: string) => Promise<void>>(() =>
    Promise.resolve(),
  );

  const service = new PasswordResetService(
    { client: redis } as never,
    { get: () => 'http://localhost:3001' } as never,
    users as never,
    sessions as never,
    { send } as never,
  );
  return { service, redis, users, sessions, send, setCalls };
}

function tokenFromEmail(send: { mock: { calls: string[][] } }): string {
  const body = send.mock.calls[0]?.[2] ?? '';
  const match = body.match(/reset-password\?token=([A-Za-z0-9_-]{43})/);
  if (!match) throw new Error('No reset link in the email');
  return match[1];
}

describe('PasswordResetService', () => {
  let logError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    logError = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('requestReset', () => {
    it('answers the same and sends nothing for an unknown email', async () => {
      const { service, send, redis } = makeService();

      await expect(service.requestReset('nobody@example.com')).resolves.toEqual(SENT);
      expect(send).not.toHaveBeenCalled();
      expect(redis.multi).not.toHaveBeenCalled();
    });

    it('answers the same and sends nothing for a suspended account', async () => {
      const { service, send } = makeService({
        user: { ...activeUser, status: UserStatus.SUSPENDED },
      });

      await expect(service.requestReset('a@b.com')).resolves.toEqual(SENT);
      expect(send).not.toHaveBeenCalled();
    });

    it('emails a link with a 43-character token to an active account', async () => {
      const { service, send } = makeService({ user: activeUser });

      await expect(service.requestReset('  A@B.com ')).resolves.toEqual(SENT);

      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0][0]).toBe('a@b.com');
      expect(tokenFromEmail(send)).toHaveLength(43);
      expect(send.mock.calls[0][2]).toContain('http://localhost:3001/reset-password?token=');
    });

    it('stores only the hash of the token, with a 30 minute expiry', async () => {
      const { service, send, setCalls } = makeService({ user: activeUser });

      await service.requestReset('a@b.com');

      const token = tokenFromEmail(send);
      const tokenHash = createHash('sha256').update(token).digest('hex');
      expect(setCalls[0]).toEqual([`pwreset:token:${tokenHash}`, 'u1', 'EX', 1800]);
      expect(JSON.stringify(setCalls)).not.toContain(token);
    });

    it('still answers normally when the email provider fails', async () => {
      const { service, send } = makeService({ user: activeUser });
      send.mockRejectedValueOnce(new Error('smtp down'));

      await expect(service.requestReset('a@b.com')).resolves.toEqual(SENT);
      await vi.waitFor(() => expect(logError).toHaveBeenCalledTimes(1));
    });

    it('refuses with 503 when Redis is down, and does nothing else', async () => {
      const { service, send, users } = makeService({
        user: activeUser,
        redis: { set: down },
      });

      await expect(service.requestReset('a@b.com')).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(users.findByEmail).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    });

    it('keeps the normal 429 during the cooldown, not a 503', async () => {
      const { service } = makeService({
        user: activeUser,
        redis: { set: () => Promise.resolve(null) },
      });

      const err = await service.requestReset('a@b.com').catch((e: unknown) => e);

      expect(err).toBeInstanceOf(HttpException);
      expect(err).not.toBeInstanceOf(ServiceUnavailableException);
      expect((err as HttpException).getStatus()).toBe(429);
    });
  });

  describe('reset', () => {
    it('rejects an unknown or already used token with 400 and changes nothing', async () => {
      const { service, users, sessions } = makeService({ user: activeUser });

      await expect(service.reset(TOKEN, 'NewPassword123')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(users.updatePasswordHash).not.toHaveBeenCalled();
      expect(sessions.revokeAllForUser).not.toHaveBeenCalled();
    });

    it('refuses with 503 when Redis is down and changes nothing', async () => {
      const { service, users } = makeService({
        user: activeUser,
        redis: { getdel: down },
      });

      await expect(service.reset(TOKEN, 'NewPassword123')).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(users.updatePasswordHash).not.toHaveBeenCalled();
    });

    it('sets the new password, ends every session and verifies the email', async () => {
      const { service, users, sessions, redis } = makeService({
        user: { ...activeUser },
        redis: { getdel: () => Promise.resolve('u1') },
      });

      await expect(service.reset(TOKEN, 'NewPassword123')).resolves.toEqual({
        message: 'Password updated',
      });

      expect(users.updatePasswordHash).toHaveBeenCalledWith('u1', 'new-hash');
      expect(sessions.revokeAllForUser).toHaveBeenCalledWith('u1');
      expect(users.markEmailVerified).toHaveBeenCalledWith('u1');
      expect(redis.del).toHaveBeenCalledWith('pwreset:user:u1');
    });

    it('does not touch an email that is already verified', async () => {
      const { service, users } = makeService({
        user: { ...activeUser, emailVerifiedAt: new Date() },
        redis: { getdel: () => Promise.resolve('u1') },
      });

      await service.reset(TOKEN, 'NewPassword123');

      expect(users.markEmailVerified).not.toHaveBeenCalled();
    });

    it('rejects with 400 when the user no longer exists', async () => {
      const { service, users } = makeService({
        redis: { getdel: () => Promise.resolve('u1') },
      });

      await expect(service.reset(TOKEN, 'NewPassword123')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(users.updatePasswordHash).not.toHaveBeenCalled();
    });
  });
});