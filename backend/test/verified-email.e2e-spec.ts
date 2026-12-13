import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp, resetState, type SentEmail } from './helpers/test-app.js';
import { ProbeModule } from './helpers/probe.module.js';

describe('VerifiedEmailGuard (e2e)', () => {
  let app: INestApplication;
  let sent: SentEmail[];
  let token: string;

  const account = {
    name: 'Guard User',
    email: 'guard@example.com',
    phone: '01812345678',
    password: 'Password123',
  };
  const url = '/api/v1/probe/verified-only';

  const server = () => app.getHttpServer();
  const db = () => app.get(DataSource);

  const probe = (bearer?: string) => {
    const req = request(server()).get(url);
    return bearer ? req.set('Authorization', `Bearer ${bearer}`) : req;
  };
  const lastCode = (): string => {
    const match = sent.at(-1)?.body.match(/\d{6}/);
    if (!match) throw new Error('No code found in the last email');
    return match[0];
  };

  beforeAll(async () => {
    ({ app, sent } = await createTestApp([ProbeModule]));
  });

  beforeEach(async () => {
    await resetState(app, sent);
    await request(server()).post('/api/v1/auth/register').send(account).expect(201);
    const res = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: account.email, password: account.password })
      .expect(200);
    token = res.body.accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  it('rejects a missing token with 401, before the email check', async () => {
    await probe().expect(401);
  });

  it('refuses an unverified email with 403 and a machine-readable code', async () => {
    const res = await probe(token).expect(403);

    expect(res.body.message).toBe('Email not verified');
    expect(res.body.code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('lets the same token through right after the email is verified', async () => {
    await request(server())
      .post('/api/v1/auth/verify-email')
      .send({ email: account.email, code: lastCode() })
      .expect(200);

    const res = await probe(token).expect(200);
    expect(res.body).toEqual({ ok: true });
  });

  it('applies a change in verification on the very next request', async () => {
    await db().query('UPDATE users SET email_verified_at = now() WHERE email = $1', [
      account.email,
    ]);
    await probe(token).expect(200);

    await db().query('UPDATE users SET email_verified_at = NULL WHERE email = $1', [
      account.email,
    ]);
    await probe(token).expect(403);
  });
});