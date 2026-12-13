import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp, resetState, type SentEmail } from './helpers/test-app.js';

describe('GET and PATCH /api/v1/users/me (e2e)', () => {
  let app: INestApplication;
  let sent: SentEmail[];
  let me: { token: string; id: string };

  const account = {
    name: 'Me User',
    email: 'me@example.com',
    phone: '01412345678',
    password: 'Password123',
  };
  const url = '/api/v1/users/me';

  const server = () => app.getHttpServer();
  const db = () => app.get(DataSource);
  const jwt = () => app.get(JwtService);

  const get = (token?: string, scheme = 'Bearer') => {
    const req = request(server()).get(url);
    return token ? req.set('Authorization', `${scheme} ${token}`) : req;
  };
  const patch = (body: object, token: string | undefined = me.token) => {
    const req = request(server()).patch(url).send(body);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };
  const nameInDb = async (): Promise<string> => {
    const rows = await db().query('SELECT name FROM users WHERE id = $1', [me.id]);
    return rows[0].name;
  };

  beforeAll(async () => {
    ({ app, sent } = await createTestApp());
  });

  beforeEach(async () => {
    await resetState(app, sent);
    await request(server()).post('/api/v1/auth/register').send(account).expect(201);
    const res = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: account.email, password: account.password })
      .expect(200);
    me = { token: res.body.accessToken, id: res.body.user.id };
  });

  afterAll(async () => {
    await app.close();
  });

  describe('GET /users/me', () => {
    it('rejects a missing token with 401', async () => {
      const res = await get().expect(401);
      expect(res.body.message).toBe('Missing access token');
    });

    it('rejects a non-Bearer scheme with 401', async () => {
      const res = await get(me.token, 'Basic').expect(401);
      expect(res.body.message).toBe('Missing access token');
    });

    it('rejects a garbage token with 401', async () => {
      const res = await get('not.a.real.token').expect(401);
      expect(res.body.message).toBe('Invalid or expired access token');
    });

    it('rejects a token signed with a different secret', async () => {
      const forged = await jwt().signAsync(
        { sub: me.id, role: 'USER' },
        { secret: 'x'.repeat(40) },
      );
      await get(forged).expect(401);
    });

    it('rejects an expired token', async () => {
      const expired = await jwt().signAsync({ sub: me.id, role: 'USER' }, { expiresIn: '-10s' });
      const res = await get(expired).expect(401);
      expect(res.body.message).toBe('Invalid or expired access token');
    });

    it('returns exactly the public profile fields', async () => {
      const res = await get(me.token).expect(200);

      expect(res.body).toEqual({
        id: me.id,
        name: 'Me User',
        email: 'me@example.com',
        phone: '+8801412345678',
        role: 'USER',
        trustLevel: 0,
        rating: 0,
        reviewCount: 0,
        rentalsDone: 0,
        cancelStrikes: 0,
        emailVerified: false,
        phoneVerified: false,
        createdAt: expect.any(String),
      });
    });

    it('shows emailVerified true once the email is verified', async () => {
      await db().query('UPDATE users SET email_verified_at = now() WHERE id = $1', [me.id]);
      const res = await get(me.token).expect(200);
      expect(res.body.emailVerified).toBe(true);
    });

    it('ignores the role claim inside the token: the role comes from the database', async () => {
      const forged = await jwt().signAsync({ sub: me.id, role: 'ADMIN' });
      const res = await get(forged).expect(200);
      expect(res.body.role).toBe('USER');
    });

    it('shows a role change immediately, with the same token', async () => {
      await db().query(`UPDATE users SET role = 'ADMIN' WHERE id = $1`, [me.id]);
      const res = await get(me.token).expect(200);
      expect(res.body.role).toBe('ADMIN');
    });

    it('locks out a suspended account immediately, token still valid', async () => {
      await db().query(`UPDATE users SET status = 'SUSPENDED' WHERE id = $1`, [me.id]);
      const res = await get(me.token).expect(401);
      expect(res.body.message).toBe('Account is not active');
    });

    it('locks out a soft-deleted account', async () => {
      await db().query('UPDATE users SET deleted_at = now() WHERE id = $1', [me.id]);
      await get(me.token).expect(401);
    });

    it('rejects a token whose user no longer exists', async () => {
      await db().query('DELETE FROM users WHERE id = $1', [me.id]);
      await get(me.token).expect(401);
    });
  });

  describe('PATCH /users/me', () => {
    it('rejects a missing token with 401', async () => {
      await patch({ name: 'New Name' }, '').expect(401);
    });

    it('updates the name, trims it, and returns the new profile', async () => {
      const res = await patch({ name: '  New Name  ' }).expect(200);

      expect(res.body.name).toBe('New Name');
      expect(res.body.email).toBe('me@example.com');
      expect(await nameInDb()).toBe('New Name');
    });

    it('accepts an empty body and changes nothing', async () => {
      const res = await patch({}).expect(200);
      expect(res.body.name).toBe('Me User');
    });

    it('rejects a name that is too short', async () => {
      await patch({ name: 'A' }).expect(400);
    });

    it('rejects a name longer than 80 characters', async () => {
      await patch({ name: 'a'.repeat(81) }).expect(400);
      expect(await nameInDb()).toBe('Me User');
    });

    it('rejects a whitespace-only name', async () => {
      await patch({ name: '     ' }).expect(400);
    });

    it('rejects a name that is not a string', async () => {
      await patch({ name: 12345 }).expect(400);
    });

    it('rejects a null name with 400, not a database error', async () => {
      await patch({ name: null }).expect(400);
      expect(await nameInDb()).toBe('Me User');
    });

    it.each(['role', 'email', 'phone', 'status', 'trustLevel'])(
      'rejects the field "%s" as unknown',
      async (field) => {
        const res = await patch({ [field]: 'ADMIN' }).expect(400);
        expect(res.body.message).toEqual([`property ${field} should not exist`]);
      },
    );

    it('does not let a suspended account change its name', async () => {
      await db().query(`UPDATE users SET status = 'SUSPENDED' WHERE id = $1`, [me.id]);
      await patch({ name: 'Sneaky Name' }).expect(401);
      expect(await nameInDb()).toBe('Me User');
    });
  });
});