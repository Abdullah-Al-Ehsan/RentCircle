
import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp, resetState, type SentEmail } from './helpers/test-app.js';

const COOKIE = 'refresh_token';

describe('Login, refresh and logout (e2e)', () => {
  let app: INestApplication;
  let sent: SentEmail[];

  const creds = { email: 'login@example.com', password: 'Password123' };
  const account = {
    name: 'Login User',
    phone: '01512345678',
    ...creds,
  };

  const server = () => app.getHttpServer();
  const db = () => app.get(DataSource);
  const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

  const login = (body: object = creds) => request(server()).post('/api/v1/auth/login').send(body);
  const refresh = (cookie?: string) => {
    const req = request(server()).post('/api/v1/auth/refresh');
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const logout = (cookie?: string) => {
    const req = request(server()).post('/api/v1/auth/logout');
    return cookie ? req.set('Cookie', cookie) : req;
  };

  // All Set-Cookie lines of a response.
  const setCookies = (res: { headers: Record<string, unknown> }): string[] => {
    const raw = res.headers['set-cookie'];
    return Array.isArray(raw) ? (raw as string[]) : [];
  };
  // "refresh_token=abc" ready to send back, or null when the cookie was cleared or missing.
  const cookiePair = (res: { headers: Record<string, unknown> }): string | null => {
    const line = setCookies(res).find((c) => c.startsWith(`${COOKIE}=`));
    const pair = line?.split(';')[0];
    return pair && pair.length > `${COOKIE}=`.length ? pair : null;
  };
  const tokenOf = (pair: string) => pair.slice(`${COOKIE}=`.length);
  const expectCleared = (res: { headers: Record<string, unknown> }) => {
    const line = setCookies(res).find((c) => c.startsWith(`${COOKIE}=`));
    expect(line).toMatch(/^refresh_token=;/);
    expect(line).toMatch(/Expires=Thu, 01 Jan 1970/);
  };

  const sessions = (): Promise<
    { id: string; family_id: string; token_hash: string; revoked_at: Date | null }[]
  > => db().query('SELECT id, family_id, token_hash, revoked_at FROM sessions ORDER BY created_at');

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

  describe('login', () => {
    it('returns an access token and the public profile', async () => {
      const res = await login().expect(200);

      expect(res.body.user).toMatchObject({
        name: 'Login User',
        email: 'login@example.com',
        phone: '+8801512345678',
        role: 'USER',
        trustLevel: 0,
        emailVerified: false,
      });
      expect(res.body.user).not.toHaveProperty('passwordHash');
      expect(res.body).not.toHaveProperty('refreshToken');

      const payload = JSON.parse(
        Buffer.from(res.body.accessToken.split('.')[1], 'base64url').toString(),
      );
      expect(payload.sub).toBe(res.body.user.id);
      expect(payload.role).toBe('USER');
      expect(payload.exp - payload.iat).toBe(900);
    });

    it('sets the refresh token as a restricted httpOnly cookie for 30 days', async () => {
      const res = await login().expect(200);
      const line = setCookies(res).find((c) => c.startsWith(`${COOKIE}=`)) ?? '';

      expect(line).toMatch(/HttpOnly/i);
      expect(line).toMatch(/Path=\/api\/v1\/auth/);
      expect(line).toMatch(/SameSite=Lax/i);
      expect(line).not.toMatch(/Secure/i); // only on in production

      const expires = new Date(/Expires=([^;]+)/.exec(line)?.[1] ?? '').getTime();
      const days = (expires - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(29.9);
      expect(days).toBeLessThan(30.1);
    });

    it('stores only the SHA-256 hash of the refresh token', async () => {
      const res = await login().expect(200);
      const token = tokenOf(cookiePair(res)!);

      const rows = await sessions();
      expect(rows).toHaveLength(1);
      expect(rows[0].token_hash).toBe(sha256(token));
      expect(rows[0].token_hash).not.toBe(token);
    });

    it('accepts the email in any letter case', async () => {
      await login({ ...creds, email: 'LOGIN@Example.COM' }).expect(200);
    });

    it('rejects a wrong password with 401 and sets no cookie', async () => {
      const res = await login({ ...creds, password: 'WrongPassword1' }).expect(401);

      expect(res.body.message).toBe('Invalid email or password');
      expect(setCookies(res)).toHaveLength(0);
    });

    it('answers an unknown email exactly like a wrong password', async () => {
      const wrong = await login({ ...creds, password: 'WrongPassword1' }).expect(401);
      const unknown = await login({ email: 'nobody@example.com', password: 'Password123' }).expect(
        401,
      );

      expect(unknown.body).toEqual(wrong.body);
    });

    it('refuses a suspended account with 403', async () => {
      await db().query(`UPDATE users SET status = 'SUSPENDED'`);
      const res = await login().expect(403);

      expect(res.body.message).toBe('Account is not active');
    });

    it('refuses a banned account with 403', async () => {
      await db().query(`UPDATE users SET status = 'BANNED'`);
      await login().expect(403);
    });

    it('refuses a soft-deleted account with 401', async () => {
      await db().query(`UPDATE users SET deleted_at = now()`);
      await login().expect(401);
    });

    it('rejects unknown fields with 400', async () => {
      await login({ ...creds, role: 'ADMIN' }).expect(400);
    });
  });

  describe('refresh', () => {
    it('rotates: new cookie, old session revoked, same family', async () => {
      const first = await login().expect(200);
      const cookie1 = cookiePair(first)!;

      const second = await refresh(cookie1).expect(200);
      const cookie2 = cookiePair(second)!;

      expect(cookie2).not.toBe(cookie1);
      expect(second.body.accessToken).toEqual(expect.any(String));
      expect(second.body.user.email).toBe('login@example.com');

      const rows = await sessions();
      expect(rows).toHaveLength(2);
      expect(new Set(rows.map((r) => r.family_id)).size).toBe(1);
      const old = rows.find((r) => r.token_hash === sha256(tokenOf(cookie1)));
      const current = rows.find((r) => r.token_hash === sha256(tokenOf(cookie2)));
      expect(old?.revoked_at).not.toBeNull();
      expect(current?.revoked_at).toBeNull();
    });

    it('rejects a missing cookie with 401 and clears the cookie', async () => {
      const res = await refresh().expect(401);

      expect(res.body.message).toBe('Missing refresh token');
      expectCleared(res);
    });

    it('rejects an unknown token with 401 and clears the cookie', async () => {
      const res = await refresh(`${COOKIE}=not-a-real-token`).expect(401);

      expect(res.body.message).toBe('Invalid refresh token');
      expectCleared(res);
    });

    it('revokes the whole family when an old token is used again', async () => {
      const cookie1 = cookiePair(await login().expect(200))!;
      const cookie2 = cookiePair(await refresh(cookie1).expect(200))!;

      const replay = await refresh(cookie1).expect(401);
      expect(replay.body.message).toBe('Refresh token reuse detected');

      // The newest token belonged to the same family, so it is dead too.
      await refresh(cookie2).expect(401);
      const rows = await sessions();
      expect(rows.every((r) => r.revoked_at !== null)).toBe(true);
    });

    it('rejects an expired session with 401', async () => {
      const cookie = cookiePair(await login().expect(200))!;
      await db().query(`UPDATE sessions SET expires_at = now() - interval '1 minute'`);

      const res = await refresh(cookie).expect(401);
      expect(res.body.message).toBe('Refresh token expired');
    });

    it('stops working for an account suspended after login', async () => {
      const cookie = cookiePair(await login().expect(200))!;
      await db().query(`UPDATE users SET status = 'SUSPENDED'`);

      const res = await refresh(cookie).expect(401);
      expect(res.body.message).toBe('Account is not active');
      const rows = await sessions();
      expect(rows.every((r) => r.revoked_at !== null)).toBe(true);
    });

    it('lets exactly one of two simultaneous refreshes win', async () => {
      const cookie = cookiePair(await login().expect(200))!;

      const results = await Promise.all([refresh(cookie), refresh(cookie)]);

      expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
    });
  });

  describe('logout', () => {
    it('returns 204, clears the cookie and kills the token', async () => {
      const cookie = cookiePair(await login().expect(200))!;

      const res = await logout(cookie).expect(204);
      expectCleared(res);

      await refresh(cookie).expect(401);
    });

    it('revokes every session of the family, including rotated ones', async () => {
      const cookie1 = cookiePair(await login().expect(200))!;
      const cookie2 = cookiePair(await refresh(cookie1).expect(200))!;

      await logout(cookie2).expect(204);

      const rows = await sessions();
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => r.revoked_at !== null)).toBe(true);
    });

    it('leaves other devices logged in', async () => {
      const phone = cookiePair(await login().expect(200))!;
      const laptop = cookiePair(await login().expect(200))!;
      expect(new Set((await sessions()).map((r) => r.family_id)).size).toBe(2);

      await logout(phone).expect(204);

      await refresh(laptop).expect(200);
    });

    it('returns 204 without a cookie', async () => {
      await logout().expect(204);
    });

    it('returns 204 with an unknown cookie', async () => {
      await logout(`${COOKIE}=not-a-real-token`).expect(204);
    });
  });
});