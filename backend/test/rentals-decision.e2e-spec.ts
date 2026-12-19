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
// A whole hour, 30 hours from now: the request is for the future, like a real one.
const START_MS = Math.ceil(Date.now() / HOUR) * HOUR + 30 * HOUR;
const at = (ms: number) => new Date(ms).toISOString();

describe('Owner accepts or rejects a request (e2e)', () => {
  let app: INestApplication;
  let sent: SentEmail[];
  let owner: Person;
  let renter: Person;
  let itemId: string;
  let rentalId: string; // a REQUESTED rental of `renter` for `itemId`, answered by `owner`

  const server = () => app.getHttpServer();
  const db = () => app.get(DataSource);
  const jwt = () => app.get(JwtService);

  async function newPerson(n: number): Promise<Person> {
    const [user] = await db().query(
      `INSERT INTO users (name, email, phone, password_hash, email_verified_at)
       VALUES ($1, $2, $3, 'x', now()) RETURNING id`,
      [`User ${n}`, `user${n}@example.com`, `+8801700000${String(n).padStart(3, '0')}`],
    );
    return { id: user.id, token: await jwt().signAsync({ sub: user.id, role: 'USER' }) };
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

  async function newRental(
    over: {
      renterId?: string;
      status?: string;
      startMs?: number;
      endMs?: number;
      respondByMs?: number;
      pickedUpMs?: number;
    } = {},
  ): Promise<string> {
    const startMs = over.startMs ?? START_MS;
    const [rental] = await db().query(
      `INSERT INTO rentals (item_id, owner_id, renter_id, start_at, end_at, status,
                            daily_rate, rent_total, deposit, respond_by, picked_up_at)
       VALUES ($1, $2, $3, $4, $5, $6, 1000, 750, 5000, $7, $8) RETURNING id`,
      [
        itemId,
        owner.id,
        over.renterId ?? renter.id,
        at(startMs),
        at(over.endMs ?? startMs + 5 * HOUR),
        over.status ?? 'REQUESTED',
        at(over.respondByMs ?? Date.now() + 24 * HOUR),
        over.pickedUpMs === undefined ? null : at(over.pickedUpMs),
      ],
    );
    return rental.id;
  }

  const statusOf = async (id: string): Promise<string> =>
    (await db().query('SELECT status FROM rentals WHERE id = $1', [id]))[0].status;

  const count = async (table: string): Promise<number> =>
    (await db().query(`SELECT count(*)::int AS n FROM ${table}`))[0].n;

  const patch = (path: string, token?: string, payload?: object) => {
    const req = request(server()).patch(`/api/v1/rentals/${path}`);
    if (payload) req.send(payload);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };

  const requestFor = (token: string) =>
    request(server())
      .post('/api/v1/rentals')
      .set('Authorization', `Bearer ${token}`)
      .send({ itemId, startAt: at(START_MS), endAt: at(START_MS + 5 * HOUR) });

  beforeAll(async () => {
    ({ app, sent } = await createTestApp());
  });

  beforeEach(async () => {
    await resetState(app, sent);
    owner = await newPerson(1);
    renter = await newPerson(2);
    itemId = await newItem(owner.id);
    rentalId = await newRental();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('accept', () => {
    it('lets the owner accept: the rental becomes ACCEPTED', async () => {
      const res = await patch(`${rentalId}/accept`, owner.token).expect(200);

      expect(res.body).toMatchObject({
        id: rentalId,
        itemId,
        status: 'ACCEPTED',
        rentTotal: '750.00',
        closeReason: null,
      });
      expect(res.body).not.toHaveProperty('ownerId');
      expect(res.body).not.toHaveProperty('renterId');
      expect(await statusOf(rentalId)).toBe('ACCEPTED');
    });

    it('writes the status change into the audit log', async () => {
      await patch(`${rentalId}/accept`, owner.token).expect(200);

      const rows = await db().query(
        `SELECT actor_type, actor_id, action, entity, entity_id, meta FROM audit_logs`,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        actor_type: 'OWNER',
        actor_id: owner.id,
        action: 'rental.status_changed',
        entity: 'rental',
        entity_id: rentalId,
        meta: { from: 'REQUESTED', to: 'ACCEPTED' },
      });
    });

    it('makes the dates unavailable for the next request', async () => {
      const other = await newPerson(3);
      await patch(`${rentalId}/accept`, owner.token).expect(200);
      const res = await requestFor(other.token).expect(409);
      expect(res.body.code).toBe('ITEM_NOT_AVAILABLE');
    });

    it('refuses the renter with 403 and changes nothing', async () => {
      const res = await patch(`${rentalId}/accept`, renter.token).expect(403);
      expect(res.body.code).toBe('WRONG_ACTOR');
      expect(await statusOf(rentalId)).toBe('REQUESTED');
    });

    it('answers 404 to someone who is not part of the rental, like for a rental that is not there', async () => {
      const stranger = await newPerson(3);
      const hidden = await patch(`${rentalId}/accept`, stranger.token).expect(404);
      const missing = await patch(`${NOBODY}/accept`, owner.token).expect(404);
      expect(hidden.body).toEqual(missing.body);
      expect(await statusOf(rentalId)).toBe('REQUESTED');
    });

    it('refuses an id that is not a UUID with 400', async () => {
      await patch('tent/accept', owner.token).expect(400);
    });

    it('refuses a missing token with 401', async () => {
      await patch(`${rentalId}/accept`).expect(401);
    });

    it('refuses an owner whose email is not verified with 403', async () => {
      await db().query('UPDATE users SET email_verified_at = NULL WHERE id = $1', [owner.id]);
      const res = await patch(`${rentalId}/accept`, owner.token).expect(403);
      expect(res.body.code).toBe('EMAIL_NOT_VERIFIED');
      expect(await statusOf(rentalId)).toBe('REQUESTED');
    });

    it('refuses a second accept with 409', async () => {
      await patch(`${rentalId}/accept`, owner.token).expect(200);
      const res = await patch(`${rentalId}/accept`, owner.token).expect(409);
      expect(res.body.code).toBe('INVALID_TRANSITION');
    });

    it('refuses an accept after the answer deadline with 409', async () => {
      const late = await newRental({
        startMs: START_MS + 3 * DAY,
        respondByMs: Date.now() - HOUR,
      });
      const res = await patch(`${late}/accept`, owner.token).expect(409);
      expect(res.body.code).toBe('REQUEST_EXPIRED');
      expect(await statusOf(late)).toBe('REQUESTED');
    });

    it('refuses an accept when an accepted rental overlaps, with 409', async () => {
      const other = await newPerson(3);
      await newRental({
        renterId: other.id,
        status: 'ACCEPTED',
        startMs: START_MS - HOUR,
        endMs: START_MS + DAY,
      });
      const res = await patch(`${rentalId}/accept`, owner.token).expect(409);
      expect(res.body.code).toBe('ITEM_NOT_AVAILABLE');
      expect(await statusOf(rentalId)).toBe('REQUESTED');
    });

    it('refuses an accept when the dates are blocked, with 409', async () => {
      await db().query(
        `INSERT INTO blocked_dates (item_id, start_at, end_at, reason) VALUES ($1, $2, $3, 'Owner is away')`,
        [itemId, at(START_MS - HOUR), at(START_MS + DAY)],
      );
      const res = await patch(`${rentalId}/accept`, owner.token).expect(409);
      expect(res.body.code).toBe('ITEM_NOT_AVAILABLE');
    });

    it('refuses an accept when the item is paused, with 409', async () => {
      await db().query(`UPDATE items SET status = 'PAUSED' WHERE id = $1`, [itemId]);
      const res = await patch(`${rentalId}/accept`, owner.token).expect(409);
      expect(res.body.code).toBe('ITEM_NOT_RENTABLE');
    });

    it('refuses an accept while the item has not come back from an overdue rental', async () => {
      const other = await newPerson(3);
      await newRental({
        renterId: other.id,
        status: 'ACTIVE',
        startMs: Date.now() - 3 * DAY,
        endMs: Date.now() - 2 * DAY,
        pickedUpMs: Date.now() - 3 * DAY,
      });
      const res = await patch(`${rentalId}/accept`, owner.token).expect(409);
      expect(res.body.code).toBe('ITEM_STILL_OUT');
      expect(await statusOf(rentalId)).toBe('REQUESTED');
    });

    it('accepts a request that starts exactly when another accepted rental ends', async () => {
      const other = await newPerson(3);
      await newRental({ renterId: other.id, status: 'ACCEPTED', startMs: START_MS - DAY, endMs: START_MS });
      await patch(`${rentalId}/accept`, owner.token).expect(200);
    });

    it('lets only one of two overlapping requests be accepted', async () => {
      const other = await newPerson(3);
      const second = await newRental({ renterId: other.id });
      await patch(`${rentalId}/accept`, owner.token).expect(200);
      const res = await patch(`${second}/accept`, owner.token).expect(409);
      expect(res.body.code).toBe('ITEM_NOT_AVAILABLE');
      expect(await statusOf(second)).toBe('REQUESTED');
    });

    it('lets exactly one of two simultaneous accepts win', async () => {
      const other = await newPerson(3);
      const second = await newRental({ renterId: other.id });
      const results = await Promise.all([
        patch(`${rentalId}/accept`, owner.token),
        patch(`${second}/accept`, owner.token),
      ]);
      expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
      const [{ n }] = await db().query(
        `SELECT count(*)::int AS n FROM rentals WHERE status = 'ACCEPTED'`,
      );
      expect(n).toBe(1);
    });
  });

  describe('reject', () => {
    it('lets the owner reject with a reason', async () => {
      const res = await patch(`${rentalId}/reject`, owner.token, {
        reason: 'Not available that week',
      }).expect(200);

      expect(res.body).toMatchObject({
        id: rentalId,
        status: 'REJECTED',
        closeReason: 'Not available that week',
      });
      const [row] = await db().query(
        'SELECT status, closed_by, close_reason FROM rentals WHERE id = $1',
        [rentalId],
      );
      expect(row).toEqual({
        status: 'REJECTED',
        closed_by: owner.id,
        close_reason: 'Not available that week',
      });
    });

    it('lets the owner reject without a body', async () => {
      const res = await patch(`${rentalId}/reject`, owner.token).expect(200);
      expect(res.body).toMatchObject({ status: 'REJECTED', closeReason: null });
    });

    it('trims the reason', async () => {
      const res = await patch(`${rentalId}/reject`, owner.token, { reason: '  Busy  ' }).expect(200);
      expect(res.body.closeReason).toBe('Busy');
    });

    it('writes the reason into the audit log', async () => {
      await patch(`${rentalId}/reject`, owner.token, { reason: 'Busy that week' }).expect(200);

      const rows = await db().query(`SELECT actor_type, action, meta FROM audit_logs`);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        actor_type: 'OWNER',
        action: 'rental.status_changed',
        meta: { from: 'REQUESTED', to: 'REJECTED', reason: 'Busy that week' },
      });
    });

    it('refuses the renter with 403', async () => {
      const res = await patch(`${rentalId}/reject`, renter.token).expect(403);
      expect(res.body.code).toBe('WRONG_ACTOR');
      expect(await statusOf(rentalId)).toBe('REQUESTED');
    });

    it('refuses a rental that is already accepted with 409', async () => {
      await patch(`${rentalId}/accept`, owner.token).expect(200);
      const res = await patch(`${rentalId}/reject`, owner.token).expect(409);
      expect(res.body.code).toBe('INVALID_TRANSITION');
      expect(await statusOf(rentalId)).toBe('ACCEPTED');
    });

    it('still lets the owner reject after the answer deadline', async () => {
      const late = await newRental({ startMs: START_MS + 3 * DAY, respondByMs: Date.now() - HOUR });
      await patch(`${late}/reject`, owner.token).expect(200);
      expect(await statusOf(late)).toBe('REJECTED');
    });

    it.each([
      ['an unknown field', { status: 'ACCEPTED' }],
      ['a blank reason', { reason: '   ' }],
      ['a reason over 300 characters', { reason: 'x'.repeat(301) }],
      ['a reason that is not text', { reason: 5 }],
    ] as [string, Row][])('refuses %s with 400', async (_label, payload) => {
      await patch(`${rentalId}/reject`, owner.token, payload).expect(400);
      expect(await statusOf(rentalId)).toBe('REQUESTED');
    });
  });

  describe('safety', () => {
    it('leaves the status unchanged when the audit line cannot be saved', async () => {
      const spy = vi
        .spyOn(app.get(AuditService), 'record')
        .mockRejectedValueOnce(new Error('audit down'));
      try {
        await patch(`${rentalId}/accept`, owner.token).expect(500);
      } finally {
        spy.mockRestore();
      }
      expect(await statusOf(rentalId)).toBe('REQUESTED');
      expect(await count('audit_logs')).toBe(0);
    });
  });
});