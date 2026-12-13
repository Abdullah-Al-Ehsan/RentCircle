
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { RedisService } from '../src/redis/redis.service.js';
import { createTestApp, resetState, type SentEmail } from './helpers/test-app.js';

describe('Email OTP (e2e)', () => {
  let app: INestApplication;
  let sent: SentEmail[];

  const email = 'otp@example.com';
  const user = {
    name: 'Otp User',
    email,
    phone: '01612345678',
    password: 'Password123',
  };

  const redis = () => app.get(RedisService).client;
  const clearCooldown = () => redis().del(`otp:email:cooldown:${email}`);

  const register = () =>
    request(app.getHttpServer()).post('/api/v1/auth/register').send(user).expect(201);
  const verify = (mail: string, code: string) =>
    request(app.getHttpServer()).post('/api/v1/auth/verify-email').send({ email: mail, code });
  const resend = (mail: string) =>
    request(app.getHttpServer()).post('/api/v1/auth/resend-email-otp').send({ email: mail });

  
  // The code from the most recent captured email.
  const lastCode = (): string => {
    const match = sent.at(-1)?.body.match(/\d{6}/);
    if (!match) throw new Error('No code found in the last email');
    return match[0];
  };
  const wrongCode = (real: string) => (real === '000000' ? '111111' : '000000');

  const verifiedAt = async () => {
    const rows = await app
      .get(DataSource)
      .query('SELECT email_verified_at FROM users WHERE email = $1', [email]);
    return rows[0].email_verified_at as Date | null;
  };

  beforeAll(async () => {
    ({ app, sent } = await createTestApp());
  });

  beforeEach(async () => {
    await resetState(app, sent);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('verify-email', () => {
    it('verifies the account with the emailed code', async () => {
      await register();
      expect(await verifiedAt()).toBeNull();

      const res = await verify(email, lastCode()).expect(200);

      expect(res.body).toEqual({ message: 'Email verified' });
      expect(await verifiedAt()).not.toBeNull();
    });

    it('works only once per code', async () => {
      await register();
      const code = lastCode();

      await verify(email, code).expect(200);
      await verify(email, code).expect(400);
    });

    it('rejects a wrong code and leaves the account unverified', async () => {
      await register();

      await verify(email, wrongCode(lastCode())).expect(400);

      expect(await verifiedAt()).toBeNull();
    });

    it('answers an unknown email exactly like a wrong code', async () => {
      await register();

      const wrong = await verify(email, wrongCode(lastCode())).expect(400);
      const unknown = await verify('nobody@example.com', '123456').expect(400);

      expect(unknown.body.message).toBe(wrong.body.message);
      expect(unknown.body.message).toBe('Invalid or expired code');
    });

    it('rejects malformed codes and emails with 400', async () => {
      await verify(email, 'abc123').expect(400);
      await verify(email, '12345').expect(400);
      await verify('not-an-email', '123456').expect(400);
    });

    it('still accepts the real code after 4 wrong guesses', async () => {
      await register();
      const code = lastCode();

      for (let i = 0; i < 4; i++) {
        await verify(email, wrongCode(code)).expect(400);
      }
      await verify(email, code).expect(200);
    });

    it('kills the code after 5 wrong guesses, even for the real code', async () => {
      await register();
      const code = lastCode();

      for (let i = 0; i < 5; i++) {
        await verify(email, wrongCode(code)).expect(400);
      }
      await verify(email, code).expect(400);
      expect(await verifiedAt()).toBeNull();
    });

    it('stores only an HMAC in Redis, with a 10 minute expiry', async () => {
      await register();
      const code = lastCode();
      const key = `otp:email:code:${email}`;

      const stored = await redis().get(key);
      expect(stored).toMatch(/^[0-9a-f]{64}$/);
      expect(stored).not.toBe(code);

      const ttl = await redis().ttl(key);
      expect(ttl).toBeGreaterThan(590);
      expect(ttl).toBeLessThanOrEqual(600);
    });
  });

  describe('resend-email-otp', () => {
    it('is blocked for 60 seconds after the signup code', async () => {
      await register();

      await resend(email).expect(429);

      expect(sent).toHaveLength(1);
    });

    it('sends a new code once the cooldown has passed', async () => {
      await register();
      await clearCooldown();

      await resend(email).expect(200);

      expect(sent).toHaveLength(2);
      await verify(email, lastCode()).expect(200);
    });

    it('gives the same answer for an unknown email and sends nothing', async () => {
      await register();
      await clearCooldown();

      const known = await resend(email).expect(200);
      const unknown = await resend('nobody@example.com').expect(200);

      expect(unknown.body).toEqual(known.body);
      expect(sent).toHaveLength(2);
      expect(sent.every((mail) => mail.to === email)).toBe(true);
    });

    it('sends nothing for an already verified account', async () => {
      await register();
      await verify(email, lastCode()).expect(200);
      await clearCooldown();

      await resend(email).expect(200);

      expect(sent).toHaveLength(1);
    });

    it('allows at most 5 codes per hour', async () => {
      await register(); // code 1
      for (let i = 0; i < 4; i++) {
        await clearCooldown();
        await resend(email).expect(200); // codes 2 to 5
      }
      await clearCooldown();
      const res = await resend(email).expect(429); // code 6

      expect(res.body.message).toMatch(/too many/i);
      expect(sent).toHaveLength(5);
    });
  });
});