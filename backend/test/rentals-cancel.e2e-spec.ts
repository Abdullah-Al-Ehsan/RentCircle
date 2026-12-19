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
const at = (ms: number) => new Date(ms).toISOString();

// The cancellation policies the settings migration seeds, as copied into a rental.
const POLICIES = {
  FLEXIBLE: {
    tiers: [{ under_hours: 24, fee: { type: 'one_day_rent' } }],
    early_return_waiver_percent: 50,
  },
  MODERATE: {
    tiers: [
      { under_hours: 72, fee: { type: 'percent', value: 25 } },
      { under_hours: 24, fee: { type: 'percent', value: 50 } },
    ],
    early_return_waiver_percent: 25,
  },
  STRICT: {
    tiers: [
      { under_hours: 168, fee: { type: 'percent', value: 50 } },
      { under_hours: 48, fee: { type: 'percent', value: 100 } },
    ],
    early_return_waiver_percent: 0,
  },
};

describe('Cancelling a rental (e2e)', () => {
  let app: INestApplication;
  let sent: SentEmail[];
  let owner: Person;
  let renter: Person;
  let itemId: string;

  const server = () => app.getHttpServer();
  const db = () => app.get(DataSource);
  const jwt = () => app.get(JwtService);

  async function newPerson(n: number, role: 'USER' | 'ADMIN' = 'USER'): Promise<Person> {
    const [user] = await db().query(
      `INSERT INTO users (name, email, phone, password_hash, email_verified_at, role)
       VALUES ($1, $2, $3, 'x', now(), $4) RETURNING id`,
      [`User ${n}`, `user${n}@example.com`, `+8801700000${String(n).padStart(3, '0')}`, role],
    );
    return { id: user.id, token: await jwt().signAsync({ sub: user.id, role }) };
  }

  async function newItem(ownerId: string): Promise<string> {
    const [category] = await db().query(`SELECT id FROM categories WHERE slug = 'camping-gear'`);
    const [item] = await db().query(
      `INSERT INTO items (owner_id, category_id, title, condition, area, price_day, price_hour,
                          deposit, cancel_policy, status, location)
       VALUES ($1, $2, 'Family tent', 'GOOD', 'Dhanmondi', 1000, 150, 5000, 'MODERATE', 'ACTIVE',
               ST_SetSRID(ST_MakePoint(90.3742, 23.7461), 4326)::geography)
       RETURNING id`,
      [ownerId, category.id],
    );
    return item.id;
  }

  // A 3-day rental at 1,000 a day (3,000 in all) that starts `startInHours` from now.
  async function newRental(
    over: {
      status?: string;
      startInHours?: number;
      policy?: keyof typeof POLICIES;
    } = {},
  ): Promise<string> {
    const startMs = Date.now() + (over.startInHours ?? 100) * HOUR;
    const status = over.status ?? 'ACCEPTED';
    const policy = over.policy ?? 'MODERATE';
    const [rental] = await db().query(
      `INSERT INTO rentals (item_id, owner_id, renter_id, start_at, end_at, status,
                            daily_rate, rent_total, deposit, respond_by, picked_up_at, rules)
       VALUES ($1, $2, $3, $4, $5, $6, 1000, 3000, 5000, $7, $8, $9::jsonb) RETURNING id`,
      [
        itemId,
        owner.id,
        renter.id,
        at(startMs),
        at(startMs + 3 * DAY),
        status,
        at(Date.now() + HOUR),
        status === 'ACTIVE' ? at(startMs) : null,
        JSON.stringify({ cancel_policy: policy, cancel_policy_rule: POLICIES[policy] }),
      ],
    );
    return rental.id;
  }

  const statusOf = async (id: string): Promise<string> =>
    (await db().query('SELECT status FROM rentals WHERE id = $1', [id]))[0].status;
  const charges = (): Promise<Row[]> =>
    db().query(
      `SELECT kind, amount::text AS amount, status, payer_id, payee_id, rental_id FROM charges`,
    );
  const strikesOf = async (userId: string): Promise<number> =>
    (await db().query('SELECT cancel_strikes FROM users WHERE id = $1', [userId]))[0].cancel_strikes;

  const cancel = (id: string, token?: string, payload?: object) => {
    const req = request(server()).patch(`/api/v1/rentals/${id}/cancel`);
    if (payload) req.send(payload);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };
  const quote = (id: string, token?: string) => {
    const req = request(server()).get(`/api/v1/rentals/${id}/cancellation-quote`);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };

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

  describe('the renter cancels an accepted rental', () => {
    it('is free more than 72 hours before the start: no charge, no strike', async () => {
      const id = await newRental({ startInHours: 100 });
      const res = await cancel(id, renter.token).expect(200);

      expect(res.body).toMatchObject({ id, status: 'CANCELLED', cancellationFee: '0.00' });
      expect(await statusOf(id)).toBe('CANCELLED');
      expect(await charges()).toHaveLength(0);
      expect(await strikesOf(owner.id)).toBe(0);
    });

    it('costs 25 percent between 72 and 24 hours before, owed by the renter to the owner', async () => {
      const id = await newRental({ startInHours: 48 });
      const res = await cancel(id, renter.token).expect(200);

      expect(res.body.cancellationFee).toBe('750.00');
      expect(await charges()).toEqual([
        {
          kind: 'CANCEL_FEE',
          amount: '750.00',
          status: 'OWED',
          payer_id: renter.id,
          payee_id: owner.id,
          rental_id: id,
        },
      ]);
    });

    it('costs 50 percent less than 24 hours before', async () => {
      const id = await newRental({ startInHours: 10 });
      const res = await cancel(id, renter.token).expect(200);
      expect(res.body.cancellationFee).toBe('1500.00');
    });

    it('costs 50 percent after the start time too (a no-show)', async () => {
      const id = await newRental({ startInHours: -2 });
      const res = await cancel(id, renter.token).expect(200);
      expect(res.body.cancellationFee).toBe('1500.00');
    });

    it('follows the flexible policy copied into the rental: one day of rent under 24 hours', async () => {
      const id = await newRental({ startInHours: 10, policy: 'FLEXIBLE' });
      const res = await cancel(id, renter.token).expect(200);
      expect(res.body.cancellationFee).toBe('1000.00');
    });

    it('follows the strict policy: 50 percent 5 days before', async () => {
      const id = await newRental({ startInHours: 120, policy: 'STRICT' });
      const res = await cancel(id, renter.token).expect(200);
      expect(res.body.cancellationFee).toBe('1500.00');
    });

    it('does not give the owner a strike', async () => {
      const id = await newRental({ startInHours: 10 });
      await cancel(id, renter.token).expect(200);
      expect(await strikesOf(owner.id)).toBe(0);
    });

    it('records who closed it and why', async () => {
      const id = await newRental();
      await cancel(id, renter.token, { reason: 'Plans changed' }).expect(200);

      const [row] = await db().query(
        'SELECT closed_by, close_reason FROM rentals WHERE id = $1',
        [id],
      );
      expect(row).toEqual({ closed_by: renter.id, close_reason: 'Plans changed' });
    });

    it('writes the fee into the audit log', async () => {
      const id = await newRental({ startInHours: 48 });
      await cancel(id, renter.token, { reason: 'Plans changed' }).expect(200);

      const rows = await db().query(`SELECT actor_type, actor_id, action, entity_id, meta FROM audit_logs`);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        actor_type: 'RENTER',
        actor_id: renter.id,
        action: 'rental.status_changed',
        entity_id: id,
        meta: {
          from: 'ACCEPTED',
          to: 'CANCELLED',
          reason: 'Plans changed',
          cancellationFee: '750.00',
        },
      });
    });

    it('gives the dates back: another renter can request them straight away', async () => {
      const other = await newPerson(3);
      const startMs = Math.ceil(Date.now() / HOUR) * HOUR + 30 * HOUR;
      const [rental] = await db().query(
        `INSERT INTO rentals (item_id, owner_id, renter_id, start_at, end_at, status,
                              daily_rate, rent_total, deposit, respond_by, rules)
         VALUES ($1, $2, $3, $4, $5, 'ACCEPTED', 1000, 3000, 5000, $6, $7::jsonb) RETURNING id`,
        [
          itemId,
          owner.id,
          renter.id,
          at(startMs),
          at(startMs + 3 * DAY),
          at(Date.now() + HOUR),
          JSON.stringify({ cancel_policy_rule: POLICIES.MODERATE }),
        ],
      );
      const asking = () =>
        request(server())
          .post('/api/v1/rentals')
          .set('Authorization', `Bearer ${other.token}`)
          .send({ itemId, startAt: at(startMs), endAt: at(startMs + 5 * HOUR) });

      await asking().expect(409);
      await cancel(rental.id, renter.token).expect(200);
      await asking().expect(201);
    });
  });

  describe('the renter withdraws a request nobody accepted', () => {
    it('is free, even an hour before the start', async () => {
      const id = await newRental({ status: 'REQUESTED', startInHours: 1 });
      const res = await cancel(id, renter.token).expect(200);

      expect(res.body).toMatchObject({ status: 'CANCELLED', cancellationFee: '0.00' });
      expect(await charges()).toHaveLength(0);
    });
  });

  describe('the owner cancels an accepted rental', () => {
    it('is free, but adds a strike', async () => {
      const id = await newRental({ startInHours: 10 });
      const res = await cancel(id, owner.token).expect(200);

      expect(res.body).toMatchObject({ status: 'CANCELLED', cancellationFee: '0.00' });
      expect(await charges()).toHaveLength(0);
      expect(await strikesOf(owner.id)).toBe(1);
    });

    it('counts every cancellation', async () => {
      await cancel(await newRental({ startInHours: 200 }), owner.token).expect(200);
      await cancel(await newRental({ startInHours: 300 }), owner.token).expect(200);
      expect(await strikesOf(owner.id)).toBe(2);
    });

    it('marks the strike in the audit log', async () => {
      const id = await newRental();
      await cancel(id, owner.token).expect(200);

      const rows = await db().query(`SELECT actor_type, meta FROM audit_logs`);
      expect(rows[0]).toMatchObject({
        actor_type: 'OWNER',
        meta: { from: 'ACCEPTED', to: 'CANCELLED', strike: true },
      });
    });

    it('is not allowed for a request nobody accepted: the owner rejects it instead', async () => {
      const id = await newRental({ status: 'REQUESTED' });
      const res = await cancel(id, owner.token).expect(403);
      expect(res.body.code).toBe('WRONG_ACTOR');
      expect(await statusOf(id)).toBe('REQUESTED');
    });
  });

  describe('an admin cancels', () => {
    it('is free, with no strike, and the audit log names the admin', async () => {
      const admin = await newPerson(3, 'ADMIN');
      const id = await newRental({ startInHours: 10 });
      const res = await cancel(id, admin.token).expect(200);

      expect(res.body).toMatchObject({ status: 'CANCELLED', cancellationFee: '0.00' });
      expect(await charges()).toHaveLength(0);
      expect(await strikesOf(owner.id)).toBe(0);
      const rows = await db().query(`SELECT actor_type, actor_id FROM audit_logs`);
      expect(rows).toEqual([{ actor_type: 'ADMIN', actor_id: admin.id }]);
    });

    it('can also cancel a request', async () => {
      const admin = await newPerson(3, 'ADMIN');
      const id = await newRental({ status: 'REQUESTED' });
      await cancel(id, admin.token).expect(200);
    });
  });

  describe('what is refused', () => {
    it('answers 404 to someone who is not part of the rental', async () => {
      const stranger = await newPerson(3);
      const id = await newRental();
      await cancel(id, stranger.token).expect(404);
      expect(await statusOf(id)).toBe('ACCEPTED');
    });

    it('answers 404 for a rental that does not exist', async () => {
      await cancel(NOBODY, renter.token).expect(404);
    });

    it('refuses a second cancel with 409', async () => {
      const id = await newRental({ startInHours: 48 });
      await cancel(id, renter.token).expect(200);
      const res = await cancel(id, renter.token).expect(409);
      expect(res.body.code).toBe('INVALID_TRANSITION');
      expect(await charges()).toHaveLength(1);
    });

    it('refuses a rental that has already started (ACTIVE) with 409', async () => {
      const id = await newRental({ status: 'ACTIVE', startInHours: -5 });
      const res = await cancel(id, renter.token).expect(409);
      expect(res.body.code).toBe('INVALID_TRANSITION');
      expect(await statusOf(id)).toBe('ACTIVE');
    });

    it('refuses an id that is not a UUID with 400', async () => {
      await cancel('tent', renter.token).expect(400);
    });

    it('refuses a missing token with 401', async () => {
      await cancel(await newRental()).expect(401);
    });

    it.each([
      ['an unknown field', { status: 'ACCEPTED' }],
      ['a blank reason', { reason: '   ' }],
      ['a reason over 300 characters', { reason: 'x'.repeat(301) }],
    ] as [string, Row][])('refuses %s with 400', async (_label, payload) => {
      const id = await newRental();
      await cancel(id, renter.token, payload).expect(400);
      expect(await statusOf(id)).toBe('ACCEPTED');
    });
  });

  describe('the quote before cancelling', () => {
    it('shows the renter the fee and changes nothing', async () => {
      const id = await newRental({ startInHours: 48 });
      const res = await quote(id, renter.token).expect(200);

      expect(res.body).toMatchObject({ fee: '750.00', strike: false });
      expect(res.body.hoursBeforeStart).toBeGreaterThan(47.9);
      expect(res.body.hoursBeforeStart).toBeLessThanOrEqual(48);
      expect(await statusOf(id)).toBe('ACCEPTED');
      expect(await charges()).toHaveLength(0);
      expect(await db().query('SELECT 1 FROM audit_logs')).toHaveLength(0);
    });

    it('shows the owner that it would be a strike, with no fee', async () => {
      const id = await newRental({ startInHours: 48 });
      const res = await quote(id, owner.token).expect(200);
      expect(res.body).toEqual({ fee: '0.00', strike: true, hoursBeforeStart: null });
    });

    it('is free for a request nobody accepted', async () => {
      const id = await newRental({ status: 'REQUESTED', startInHours: 1 });
      const res = await quote(id, renter.token).expect(200);
      expect(res.body).toMatchObject({ fee: '0.00', strike: false });
    });

    it('answers 404 to a stranger and 409 once the rental is closed', async () => {
      const stranger = await newPerson(3);
      const id = await newRental();
      await quote(id, stranger.token).expect(404);
      await cancel(id, renter.token).expect(200);
      await quote(id, renter.token).expect(409);
    });

    it('refuses a missing token with 401', async () => {
      await quote(await newRental()).expect(401);
    });
  });

  describe('safety', () => {
    it('leaves no fee, no strike and no status change when the audit line cannot be saved', async () => {
      const id = await newRental({ startInHours: 48 });
      const spy = vi
        .spyOn(app.get(AuditService), 'record')
        .mockRejectedValueOnce(new Error('audit down'));
      try {
        await cancel(id, renter.token).expect(500);
      } finally {
        spy.mockRestore();
      }
      expect(await statusOf(id)).toBe('ACCEPTED');
      expect(await charges()).toHaveLength(0);
      expect(await strikesOf(owner.id)).toBe(0);
    });

    it('leaves no strike behind when the owner cancel fails halfway', async () => {
      const id = await newRental();
      const spy = vi
        .spyOn(app.get(AuditService), 'record')
        .mockRejectedValueOnce(new Error('audit down'));
      try {
        await cancel(id, owner.token).expect(500);
      } finally {
        spy.mockRestore();
      }
      expect(await strikesOf(owner.id)).toBe(0);
      expect(await statusOf(id)).toBe('ACCEPTED');
    });
  });
});