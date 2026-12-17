import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { vi } from 'vitest';
import { AuditService } from '../src/audit/audit/audit.service.js';
import { createTestApp, resetState, type SentEmail } from './helpers/test-app.js';

type Row = Record<string, unknown>;
interface Person {
  id: string;
  token: string;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOBODY = '00000000-0000-4000-8000-000000000000';
// A whole hour, 30 hours from now: every request starts in the future and the prices come out round.
const START_MS = Math.ceil(Date.now() / HOUR) * HOUR + 30 * HOUR;
const at = (ms: number) => new Date(ms).toISOString();

describe('POST /api/v1/rentals (e2e)', () => {
  let app: INestApplication;
  let sent: SentEmail[];
  let owner: Person;
  let renter: Person;
  let itemId: string;

  const server = () => app.getHttpServer();
  const db = () => app.get(DataSource);
  const jwt = () => app.get(JwtService);

  // A user straight in the database, with a real access token. Faster than registering and logging in.
  async function newPerson(
    n: number,
    over: { verified?: boolean; trustLevel?: number } = {},
  ): Promise<Person> {
    const [user] = await db().query(
      `INSERT INTO users (name, email, phone, password_hash, email_verified_at, trust_level)
       VALUES ($1, $2, $3, 'x', $4, $5) RETURNING id`,
      [
        `User ${n}`,
        `user${n}@example.com`,
        `+8801700000${String(n).padStart(3, '0')}`,
        over.verified === false ? null : new Date(),
        over.trustLevel ?? 0,
      ],
    );
    return { id: user.id, token: await jwt().signAsync({ sub: user.id, role: 'USER' }) };
  }

  async function categoryId(slug: string): Promise<string> {
    const [category] = await db().query('SELECT id FROM categories WHERE slug = $1', [slug]);
    return category.id;
  }

  // A live item: 1,000 a day, 150 an hour, 5,500 a week, 5,000 deposit, moderate cancellation.
  async function newItem(ownerId: string, over: Row = {}): Promise<string> {
    const row: Row = {
      owner_id: ownerId,
      category_id: await categoryId('camping-gear'),
      title: 'Family tent',
      condition: 'GOOD',
      area: 'Dhanmondi',
      price_day: 1000,
      price_hour: 150,
      price_week: 5500,
      deposit: 5000,
      cancel_policy: 'MODERATE',
      status: 'ACTIVE',
      ...over,
    };
    const columns = Object.keys(row);
    const marks = columns.map((_, i) => `$${i + 1}`);
    const [item] = await db().query(
      `INSERT INTO items (${columns.join(', ')}, location)
       VALUES (${marks.join(', ')}, ST_SetSRID(ST_MakePoint(90.3742, 23.7461), 4326)::geography)
       RETURNING id`,
      columns.map((column) => row[column]),
    );
    return item.id;
  }

  async function newRental(renterId: string, startMs: number, endMs: number): Promise<void> {
    await db().query(
      `INSERT INTO rentals (item_id, owner_id, renter_id, start_at, end_at, status,
                            daily_rate, rent_total, deposit, respond_by)
       VALUES ($1, $2, $3, $4, $5, 'ACCEPTED', 1000, 1000, 5000, $6)`,
      [itemId, owner.id, renterId, at(startMs), at(endMs), at(Date.now() + HOUR)],
    );
  }

  const body = (over: Row = {}) => ({
    itemId,
    startAt: at(START_MS),
    endAt: at(START_MS + 5 * HOUR),
    ...over,
  });

  const post = (payload: object, token?: string) => {
    const req = request(server()).post('/api/v1/rentals').send(payload);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };

  const count = async (table: string): Promise<number> =>
    (await db().query(`SELECT count(*)::int AS n FROM ${table}`))[0].n;

  beforeAll(async () => {
    ({ app, sent } = await createTestApp());
  });

  beforeEach(async () => {
    await resetState(app, sent);
    owner = await newPerson(1);
    renter = await newPerson(2);
    itemId = await newItem(owner.id);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('a good request', () => {
    it('creates a REQUESTED rental and returns the price worked out by the server', async () => {
      const res = await post(body(), renter.token).expect(201);

      expect(res.body).toMatchObject({
        itemId,
        status: 'REQUESTED',
        dailyRate: '1000.00',
        rentTotal: '750.00',
        deposit: '5000.00',
        cancelPolicy: 'MODERATE',
        pricing: {
          hours: 5,
          basis: 'DAILY_AND_HOURLY',
          fullDays: 0,
          extraHours: 5,
          daysCharge: '0.00',
          extraCharge: '750.00',
        },
      });
      expect(typeof res.body.id).toBe('string');
      expect(res.body).not.toHaveProperty('ownerId');
      expect(res.body).not.toHaveProperty('rules');
    });

    it('gives the owner 24 hours to answer', async () => {
      const res = await post(body(), renter.token).expect(201);
      const respondBy = new Date(res.body.respondBy).getTime();
      expect(Math.abs(respondBy - (Date.now() + 24 * HOUR))).toBeLessThan(60_000);
    });

    it('stores the rental with a copy of the rules that apply', async () => {
      const res = await post(body(), renter.token).expect(201);

      const [row] = await db().query(
        `SELECT status, owner_id, renter_id, rent_total::text AS rent_total, rules
         FROM rentals WHERE id = $1`,
        [res.body.id],
      );
      expect(row).toMatchObject({
        status: 'REQUESTED',
        owner_id: owner.id,
        renter_id: renter.id,
        rent_total: '750.00',
      });
      expect(row.rules).toMatchObject({
        cancel_policy: 'MODERATE',
        late_grace_minutes: 60,
        request_expiry_hours: 24,
        max_rental_days: 7,
      });
      expect(row.rules.cancel_policy_rule.tiers).toHaveLength(2);
    });

    it('writes one audit line for the request', async () => {
      const res = await post(body(), renter.token).expect(201);

      const rows = await db().query(
        `SELECT actor_type, actor_id, action, entity, entity_id, meta, host(ip) AS ip
         FROM audit_logs`,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        actor_type: 'RENTER',
        actor_id: renter.id,
        action: 'rental.requested',
        entity: 'rental',
        entity_id: res.body.id,
        meta: { itemId, rentTotal: '750.00' },
      });
      expect(typeof rows[0].ip).toBe('string');
    });

    it('prices 2 days 5 hours at 2,750 (the plan example)', async () => {
      const res = await post(body({ endAt: at(START_MS + 53 * HOUR) }), renter.token).expect(201);
      expect(res.body.rentTotal).toBe('2750.00');
    });

    it('uses the weekly price for exactly 7 days', async () => {
      const res = await post(body({ endAt: at(START_MS + 7 * DAY) }), renter.token).expect(201);
      expect(res.body.rentTotal).toBe('5500.00');
      expect(res.body.pricing.basis).toBe('WEEKLY_PRICE');
    });

    it.each(['rentTotal', 'dailyRate', 'status', 'renterId'])(
      'refuses a request that sends %s itself',
      async (field) => {
        await post(body({ [field]: '1' }), renter.token).expect(400);
        expect(await count('rentals')).toBe(0);
      },
    );
  });

  describe('who may ask', () => {
    it('refuses a missing token with 401', async () => {
      const res = await post(body()).expect(401);
      expect(res.body.message).toBe('Missing access token');
      expect(await count('rentals')).toBe(0);
    });

    it('refuses an unverified email with 403', async () => {
      const unverified = await newPerson(3, { verified: false });
      const res = await post(body(), unverified.token).expect(403);
      expect(res.body.code).toBe('EMAIL_NOT_VERIFIED');
      expect(await count('rentals')).toBe(0);
    });
  });

  describe('bad input', () => {
    it('refuses an empty body', async () => {
      await post({}, renter.token).expect(400);
    });

    it('refuses an itemId that is not a UUID', async () => {
      await post(body({ itemId: 'tent' }), renter.token).expect(400);
    });

    it('refuses dates without a time zone', async () => {
      await post(body({ startAt: '2030-12-21T10:00:00' }), renter.token).expect(400);
    });

    it('refuses a date that does not exist (31 February), instead of moving it to March', async () => {
      const res = await post(body({ startAt: '2030-02-31T10:00:00Z' }), renter.token).expect(400);
      expect(res.body.code).toBe('INVALID_DATES');
    });

    it('refuses an end before the start', async () => {
      const res = await post(body({ endAt: at(START_MS - HOUR) }), renter.token).expect(400);
      expect(res.body.code).toBe('INVALID_DATES');
    });

    it('refuses a start in the past', async () => {
      const res = await post(
        body({ startAt: at(Date.now() - 2 * HOUR), endAt: at(Date.now() + HOUR) }),
        renter.token,
      ).expect(400);
      expect(res.body.code).toBe('START_IN_PAST');
    });

    it('refuses less than 1 hour', async () => {
      const res = await post(body({ endAt: at(START_MS + HOUR / 2) }), renter.token).expect(400);
      expect(res.body.code).toBe('TOO_SHORT');
    });

    it('refuses more than 7 days', async () => {
      const res = await post(body({ endAt: at(START_MS + 7 * DAY + HOUR) }), renter.token).expect(400);
      expect(res.body.code).toBe('TOO_LONG');
    });
  });

  describe('the rules', () => {
    it('refuses a renter who owns the item with 403', async () => {
      const res = await post(body(), owner.token).expect(403);
      expect(res.body.code).toBe('OWN_ITEM');
    });

    it('answers 404 for an item that does not exist', async () => {
      await post(body({ itemId: NOBODY }), renter.token).expect(404);
    });

    it('refuses an item that is paused with 409', async () => {
      await db().query(`UPDATE items SET status = 'PAUSED' WHERE id = $1`, [itemId]);
      const res = await post(body(), renter.token).expect(409);
      expect(res.body.code).toBe('ITEM_NOT_RENTABLE');
    });

    it('refuses a renter below the category trust level (drones need level 2)', async () => {
      const droneId = await newItem(owner.id, { category_id: await categoryId('drones') });
      const res = await post(body({ itemId: droneId }), renter.token).expect(403);
      expect(res.body.code).toBe('TRUST_TOO_LOW');
    });

    it('accepts a renter who has the category trust level', async () => {
      const droneId = await newItem(owner.id, { category_id: await categoryId('drones') });
      const verified = await newPerson(3, { trustLevel: 2 });
      await post(body({ itemId: droneId }), verified.token).expect(201);
    });
  });

  describe('the calendar', () => {
    it('refuses dates that overlap an accepted rental with 409', async () => {
      const other = await newPerson(3);
      await newRental(other.id, START_MS - HOUR, START_MS + DAY);
      const res = await post(body(), renter.token).expect(409);
      expect(res.body.code).toBe('ITEM_NOT_AVAILABLE');
      expect(await count('rentals')).toBe(1);
    });

    it('refuses dates that overlap a blocked date with 409', async () => {
      await db().query(
        `INSERT INTO blocked_dates (item_id, start_at, end_at, reason) VALUES ($1, $2, $3, 'Owner is away')`,
        [itemId, at(START_MS - HOUR), at(START_MS + DAY)],
      );
      const res = await post(body(), renter.token).expect(409);
      expect(res.body.code).toBe('ITEM_NOT_AVAILABLE');
    });

    it('allows a request that starts exactly when an accepted rental ends', async () => {
      const other = await newPerson(3);
      await newRental(other.id, START_MS - DAY, START_MS);
      await post(body(), renter.token).expect(201);
    });

    it('allows two requests for the same dates: the owner picks one later', async () => {
      const other = await newPerson(3);
      await post(body(), renter.token).expect(201);
      await post(body(), other.token).expect(201);
      expect(await count('rentals')).toBe(2);
    });
  });

  describe('safety', () => {
    it('leaves no rental behind when the audit line cannot be saved', async () => {
      const spy = vi
        .spyOn(app.get(AuditService), 'record')
        .mockRejectedValueOnce(new Error('audit down'));
      try {
        await post(body(), renter.token).expect(500);
      } finally {
        spy.mockRestore();
      }
      expect(await count('rentals')).toBe(0);
      expect(await count('audit_logs')).toBe(0);
    });
  });
});