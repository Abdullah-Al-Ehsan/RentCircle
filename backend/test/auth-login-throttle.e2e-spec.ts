import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { RedisService } from '../src/redis/redis.service.js';
import { createTestApp, resetState, type SentEmail } from './helpers/test-app.js';




// Limits under test: 5 attempts per IP + account, 30 per IP, 15 minute window.
describe('Login rate limits (e2e)', () => {
  let app: INestApplication;
  let sent: SentEmail[];

  const account = {
    name: 'Throttle User',
    email: 'throttle@example.com',
    phone: '01912345678',
    password: 'Password123',
  };

  const server = () => app.getHttpServer();
  const redis = () => app.get(RedisService).client;

  const login = (email: string, password: string) =>
    request(server()).post('/api/v1/auth/login').send({ email, password });
  const wrong = (email = account.email) => login(email, 'WrongPassword1');
  const right = () => login(account.email, account.password);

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

  it('allows 5 wrong passwords, then blocks the 6th with 429', async () => {
    for (let i = 0; i < 5; i++) await wrong().expect(401);

    const res = await wrong().expect(429);
    expect(res.body.message).toBe('Too many login attempts. Try again in a few minutes');
  });

  it('blocks the correct password too once the limit is reached', async () => {
    for (let i = 0; i < 5; i++) await wrong().expect(401);

    await right().expect(429);
  });

  it('treats an unknown email exactly like a known one', async () => {
    for (let i = 0; i < 5; i++) await wrong('nobody@example.com').expect(401);

    await wrong('nobody@example.com').expect(429);
  });

  it('resets the account counter after a successful login', async () => {
    for (let i = 0; i < 4; i++) await wrong().expect(401);
    await right().expect(200);

    // Without the reset, this would already be attempt number 6.
    for (let i = 0; i < 5; i++) await wrong().expect(401);
  });

  it('does not block other accounts from the same IP when one account is blocked', async () => {
    const other = {
      name: 'Other User',
      email: 'other@example.com',
      phone: '01912345679',
      password: 'Password123',
    };
    await request(server()).post('/api/v1/auth/register').send(other).expect(201);

    for (let i = 0; i < 5; i++) await wrong().expect(401);
    await wrong().expect(429);

    await login(other.email, other.password).expect(200);
  });

  it(
    'blocks an IP that tries many different accounts',
    async () => {
      for (let i = 0; i < 30; i++) await wrong(`spray${i}@example.com`).expect(401);

      await wrong('spray-last@example.com').expect(429);
    },
    30_000,
  );

  it('uses a fixed 15 minute window for both counters', async () => {
    await wrong().expect(401);

    const keys = await redis().keys('login:attempts:*');
    expect(keys).toHaveLength(2);
    for (const key of keys) {
      const ttl = await redis().ttl(key);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(900);
    }
  });
});