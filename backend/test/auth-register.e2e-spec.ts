import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp, resetState, type SentEmail } from './helpers/test-app.js';

describe('POST /api/v1/auth/register (e2e)', () => {
  let app: INestApplication;
  let sent: SentEmail[];

  beforeAll(async () => {
    ({ app, sent } = await createTestApp());
  });

  beforeEach(async () => {
    await resetState(app, sent);
  });

  afterAll(async () => {
    await app.close();
  });

  const url = '/api/v1/auth/register';
  const valid = {
    name: 'Test User',
    email: 'Test@Example.com',
    phone: '01712345678',
    password: 'Password123',
  };

  it('creates the account and returns a public profile', async () => {
    const res = await request(app.getHttpServer()).post(url).send(valid).expect(201);

    expect(res.body).toMatchObject({
      name: 'Test User',
      email: 'test@example.com',
      phone: '+8801712345678',
      role: 'USER',
      trustLevel: 0,
      emailVerified: false,
    });
    expect(res.body.id).toEqual(expect.any(String));
    expect(res.body).not.toHaveProperty('password');
    expect(res.body).not.toHaveProperty('passwordHash');
  });

  it('stores an argon2id hash, never the password', async () => {
    await request(app.getHttpServer()).post(url).send(valid).expect(201);

    const rows = await app
      .get(DataSource)
      .query('SELECT password_hash FROM users WHERE email = $1', ['test@example.com']);
    expect(rows[0].password_hash).toMatch(/^\$argon2id\$/);
    expect(rows[0].password_hash).not.toContain('Password123');
  });

  it('sends one verification code to the lowercased address', async () => {
    await request(app.getHttpServer()).post(url).send(valid).expect(201);

    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('test@example.com');
    expect(sent[0].body).toMatch(/\d{6}/);
  });

  it('rejects a duplicate email (any letter case) with 409', async () => {
    await request(app.getHttpServer()).post(url).send(valid).expect(201);
    await request(app.getHttpServer())
      .post(url)
      .send({ ...valid, email: 'test@example.com', phone: '01812345678' })
      .expect(409);
  });

  it('rejects the same phone written differently with 409', async () => {
    await request(app.getHttpServer()).post(url).send(valid).expect(201);
    await request(app.getHttpServer())
      .post(url)
      .send({ ...valid, email: 'other@example.com', phone: '+8801712345678' })
      .expect(409);
  });

  it('rejects an invalid phone with 400', async () => {
    await request(app.getHttpServer()).post(url).send({ ...valid, phone: '12345' }).expect(400);
  });

  it('rejects unknown fields such as role with 400', async () => {
    await request(app.getHttpServer()).post(url).send({ ...valid, role: 'ADMIN' }).expect(400);
  });

  it('rejects a short password with 400', async () => {
    await request(app.getHttpServer()).post(url).send({ ...valid, password: 'short' }).expect(400);
  });
});