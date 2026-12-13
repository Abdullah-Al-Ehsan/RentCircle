import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { RedisService } from '../src/redis/redis.service.js';
import { createTestApp, resetState, type SentEmail } from './helpers/test-app.js';


describe('Forgot and reset password (e2e)', () => {
  let app: INestApplication;
  let sent: SentEmail[];

  const account = {
    name: 'Reset User',
    email: 'reset@example.com',
    phone: '01512345678',
    password: 'Password123',
  };
  const newPassword = 'NewPassword456';
  const SENT_MESSAGE = 'If the account exists, a reset link was sent';

  const server = () => app.getHttpServer();
  const db = () => app.get(DataSource);
  const redis = () => app.get(RedisService).client;

  const forgot = (email = account.email) =>
    request(server()).post('/api/v1/auth/forgot-password').send({ email });
  const reset = (token: string, password: string) =>
    request(server()).post('/api/v1/auth/reset-password').send({ token, newPassword: password });
  const login = (password: string) =>
    request(server()).post('/api/v1/auth/login').send({ email: account.email, password });

  const clearCooldown = () => redis().del(`pwreset:cooldown:${account.email}`);

  const tokenFromLastEmail = (): string => {
    const match = sent.at(-1)?.body.match(/token=([A-Za-z0-9_-]{43})/);
    if (!match) throw new Error('No reset link in the last email');
    return match[1];
  };
  const userId = async (): Promise<string> => {
    const rows = await db().query('SELECT id FROM users WHERE email = $1', [account.email]);
    return rows[0].id;
  };
  const activeSessions = async (): Promise<number> => {
    const rows = await db().query(
      'SELECT count(*)::int AS n FROM sessions WHERE revoked_at IS NULL',
    );
    return rows[0].n;
  };
  const loginCookie = async (): Promise<string> => {
    const res = await login(account.password).expect(200);
    return (res.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
  };

  beforeAll(async () => {
    ({ app, sent } = await createTestApp());
  });

  beforeEach(async () => {
    await resetState(app, sent);
    await request(server()).post('/api/v1/auth/register').send(account).expect(201);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('forgot-password', () => {
    it('emails a reset link to a registered user', async () => {
      const res = await forgot().expect(200);

      expect(res.body).toEqual({ message: SENT_MESSAGE });
      const email = sent.at(-1);
      expect(email?.to).toBe(account.email);
      expect(email?.subject).toBe('Reset your RentCircle password');
      expect(email?.body).toMatch(/\/reset-password\?token=[A-Za-z0-9_-]{43}/);
    });

    it('answers an unknown email exactly like a known one, and sends nothing', async () => {
      const before = sent.length;
      const known = await forgot();
      expect(sent.length).toBe(before + 1);

      const unknown = await forgot('nobody@example.com');

      expect(unknown.status).toBe(known.status);
      expect(unknown.body).toEqual(known.body);
      expect(sent.length).toBe(before + 1);
    });

    it('sends nothing for a suspended account, but answers the same', async () => {
      await db().query(`UPDATE users SET status = 'SUSPENDED' WHERE email = $1`, [account.email]);
      const before = sent.length;

      const res = await forgot().expect(200);

      expect(res.body).toEqual({ message: SENT_MESSAGE });
      expect(sent.length).toBe(before);
    });

    it('stores only a hash in Redis, with a 30 minute expiry', async () => {
      await forgot().expect(200);
      const token = tokenFromLastEmail();

      const keys = await redis().keys('pwreset:token:*');
      expect(keys).toHaveLength(1);
      expect(keys[0]).not.toContain(token);
      expect(await redis().get(keys[0])).toBe(await userId());

      const ttl = await redis().ttl(keys[0]);
      expect(ttl).toBeGreaterThan(1700);
      expect(ttl).toBeLessThanOrEqual(1800);
    });

    it('allows one request per 60 seconds', async () => {
      await forgot().expect(200);

      const res = await forgot().expect(429);
      expect(res.body.message).toBe('Please wait 60 seconds before requesting another reset link');
    });

    it('allows at most 5 requests per hour', async () => {
      for (let i = 0; i < 5; i++) {
        await clearCooldown();
        await forgot().expect(200);
      }

      await clearCooldown();
      const res = await forgot().expect(429);
      expect(res.body.message).toBe('Too many reset requests. Try again later');
    });

    it('kills the previous link when a new one is requested', async () => {
      await forgot().expect(200);
      const first = tokenFromLastEmail();
      await clearCooldown();
      await forgot().expect(200);
      const second = tokenFromLastEmail();

      expect(second).not.toBe(first);
      expect(await redis().keys('pwreset:token:*')).toHaveLength(1);
      await reset(first, newPassword).expect(400);
      await reset(second, newPassword).expect(200);
    });
  });

  describe('reset-password', () => {
    it('sets the new password: the new one logs in, the old one does not', async () => {
      await forgot().expect(200);

      const res = await reset(tokenFromLastEmail(), newPassword).expect(200);

      expect(res.body).toEqual({ message: 'Password updated' });
      await login(newPassword).expect(200);
      await login(account.password).expect(401);
    });

    it('works only once per token', async () => {
      await forgot().expect(200);
      const token = tokenFromLastEmail();

      await reset(token, newPassword).expect(200);

      const res = await reset(token, 'AnotherPassword789').expect(400);
      expect(res.body.message).toBe('Invalid or expired token');
      await login(newPassword).expect(200);
    });

    it('ends every session of the user, on every device', async () => {
      const cookies = [await loginCookie(), await loginCookie()];
      expect(await activeSessions()).toBe(2);

      await forgot().expect(200);
      await reset(tokenFromLastEmail(), newPassword).expect(200);

      expect(await activeSessions()).toBe(0);
      for (const cookie of cookies) {
        await request(server()).post('/api/v1/auth/refresh').set('Cookie', cookie).expect(401);
      }
    });

    it('marks an unverified email as verified', async () => {
      const verifiedAt = async () => {
        const rows = await db().query('SELECT email_verified_at FROM users WHERE email = $1', [
          account.email,
        ]);
        return rows[0].email_verified_at as Date | null;
      };
      expect(await verifiedAt()).toBeNull();

      await forgot().expect(200);
      await reset(tokenFromLastEmail(), newPassword).expect(200);

      expect(await verifiedAt()).not.toBeNull();
    });

    it('rejects a malformed token with 400', async () => {
      const res = await reset('short', newPassword).expect(400);
      expect(res.body.message).toEqual(['token is invalid']);
    });

    it('rejects a well-formed but unknown token with 400', async () => {
      const res = await reset('A'.repeat(43), newPassword).expect(400);
      expect(res.body.message).toBe('Invalid or expired token');
    });

    it('rejects a too-short password with 400 without using up the token', async () => {
      await forgot().expect(200);
      const token = tokenFromLastEmail();

      await reset(token, 'short').expect(400);

      await reset(token, newPassword).expect(200);
    });
  });
});