import type { INestApplication } from '@nestjs/common';
import { DataSource, type QueryRunner } from 'typeorm';
import { AvailabilityService } from '../src/rentals/availability.service.js';
import { createTestApp, resetState, type SentEmail } from './helpers/test-app.js';

type Runner = QueryRunner | DataSource;
type Row = Record<string, unknown>;
interface Ctx {
  itemId: string;
  ownerId: string;
  renterId: string;
}

const D18 = '2026-12-18T10:00:00Z';
const D19 = '2026-12-19T10:00:00Z';
const D20 = '2026-12-20T10:00:00Z';
const D21 = '2026-12-21T10:00:00Z';
const D22 = '2026-12-22T10:00:00Z';
const D23 = '2026-12-23T10:00:00Z';
const D24 = '2026-12-24T10:00:00Z';
const D25 = '2026-12-25T10:00:00Z';
const D30 = '2026-12-30T10:00:00Z';
const D31 = '2026-12-31T10:00:00Z';
const at = (iso: string) => new Date(iso);

describe('Availability (e2e)', () => {
  let app: INestApplication;
  let sent: SentEmail[];

  const db = () => app.get(DataSource);
  const service = () => app.get(AvailabilityService);
  const check = (itemId: string, start: string, end: string) =>
    service().checkAvailability(itemId, at(start), at(end));

  // Runs work inside a transaction that is always rolled back.
  async function rolledBack<T>(work: (qr: QueryRunner) => Promise<T>): Promise<T> {
    const qr = db().createQueryRunner();
    await qr.connect();
    await qr.startTransaction();
    try {
      return await work(qr);
    } finally {
      await qr.rollbackTransaction();
      await qr.release();
    }
  }

  async function newUser(runner: Runner, n: number): Promise<string> {
    const [user] = await runner.query(
      `INSERT INTO users (name, email, phone, password_hash) VALUES ($1, $2, $3, 'x') RETURNING id`,
      [`User ${n}`, `user${n}@example.com`, `+8801700000${String(n).padStart(3, '0')}`],
    );
    return user.id;
  }

  async function newItem(runner: Runner, ownerId: string, title = 'Tent'): Promise<string> {
    const [category] = await runner.query(`SELECT id FROM categories WHERE slug = 'camping-gear'`);
    const [item] = await runner.query(
      `INSERT INTO items (owner_id, category_id, title) VALUES ($1, $2, $3) RETURNING id`,
      [ownerId, category.id, title],
    );
    return item.id;
  }

  async function setup(runner: Runner): Promise<Ctx> {
    const ownerId = await newUser(runner, 1);
    const renterId = await newUser(runner, 2);
    return { ownerId, renterId, itemId: await newItem(runner, ownerId) };
  }

  // Inserts a valid rental. The database does not care about the item's status.
  async function insertRental(runner: Runner, ctx: Ctx, over: Row = {}): Promise<string> {
    const status = (over.status as string | undefined) ?? 'REQUESTED';
    const start = (over.start_at as string | undefined) ?? D20;
    const end = (over.end_at as string | undefined) ?? D22;
    const row: Row = {
      item_id: ctx.itemId,
      owner_id: ctx.ownerId,
      renter_id: ctx.renterId,
      start_at: start,
      end_at: end,
      status,
      daily_rate: 1000,
      rent_total: 2000,
      deposit: 5000,
      respond_by: '2026-12-16T10:00:00Z',
      picked_up_at: status === 'ACTIVE' || status === 'RETURNED' ? start : null,
      returned_at: status === 'RETURNED' ? end : null,
      ...over,
    };
    const columns = Object.keys(row);
    const marks = columns.map((_, i) => `$${i + 1}`);
    const [rental] = await runner.query(
      `INSERT INTO rentals (${columns.join(', ')}) VALUES (${marks.join(', ')}) RETURNING id`,
      columns.map((column) => row[column]),
    );
    return rental.id;
  }

  async function insertBlock(runner: Runner, itemId: string, start: string, end: string) {
    const [block] = await runner.query(
      `INSERT INTO blocked_dates (item_id, start_at, end_at, reason) VALUES ($1, $2, $3, 'away') RETURNING id`,
      [itemId, start, end],
    );
    return block.id as string;
  }

  beforeAll(async () => {
    ({ app, sent } = await createTestApp());
  });

  beforeEach(async () => {
    await resetState(app, sent);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('checkAvailability', () => {
    it('is available when nothing is booked or blocked', async () => {
      const ctx = await setup(db());

      await expect(check(ctx.itemId, D20, D22)).resolves.toEqual({ available: true, conflicts: [] });
    });

    it('is not available when an ACCEPTED rental overlaps, and says which one', async () => {
      const ctx = await setup(db());
      const rentalId = await insertRental(db(), ctx, { status: 'ACCEPTED', start_at: D20, end_at: D22 });

      const result = await check(ctx.itemId, D21, D23);

      expect(result.available).toBe(false);
      expect(result.conflicts).toEqual([
        { type: 'RENTAL', id: rentalId, startAt: at(D20), endAt: at(D22) },
      ]);
    });

    it('treats an ACTIVE rental like an ACCEPTED one', async () => {
      const ctx = await setup(db());
      await insertRental(db(), ctx, { status: 'ACTIVE', start_at: D20, end_at: D22 });

      expect((await check(ctx.itemId, D21, D23)).available).toBe(false);
    });

    it('is not blocked by requests, or by rentals that are over', async () => {
      const ctx = await setup(db());
      for (const status of [
        'REQUESTED',
        'REQUESTED',
        'REJECTED',
        'EXPIRED',
        'CANCELLED',
        'RETURNED',
        'COMPLETED',
        'DISPUTED',
      ]) {
        await insertRental(db(), ctx, { status, start_at: D20, end_at: D22 });
      }

      await expect(check(ctx.itemId, D20, D22)).resolves.toEqual({ available: true, conflicts: [] });
    });

    it('allows back-to-back rentals on both sides', async () => {
      const ctx = await setup(db());
      await insertRental(db(), ctx, { status: 'ACCEPTED', start_at: D20, end_at: D22 });

      expect((await check(ctx.itemId, D22, D24)).available).toBe(true);
      expect((await check(ctx.itemId, D18, D20)).available).toBe(true);
    });

    it('is blocked by any overlap: at either edge, inside, around, or the same dates', async () => {
      const ctx = await setup(db());
      await insertRental(db(), ctx, { status: 'ACCEPTED', start_at: D20, end_at: D22 });

      for (const [start, end] of [
        [D21, D23],
        [D19, D21],
        ['2026-12-20T12:00:00Z', D21],
        [D19, D23],
        [D20, D22],
      ]) {
        expect((await check(ctx.itemId, start, end)).available).toBe(false);
      }
    });

    it('is blocked by a blocked date', async () => {
      const ctx = await setup(db());
      const blockId = await insertBlock(db(), ctx.itemId, D20, D22);

      const result = await check(ctx.itemId, D21, D23);

      expect(result.available).toBe(false);
      expect(result.conflicts).toEqual([
        { type: 'BLOCKED_DATE', id: blockId, startAt: at(D20), endAt: at(D22) },
      ]);
    });

    it('treats a blocked date as half-open too, so back-to-back is free', async () => {
      const ctx = await setup(db());
      await insertBlock(db(), ctx.itemId, D20, D22);

      expect((await check(ctx.itemId, D22, D24)).available).toBe(true);
      expect((await check(ctx.itemId, D18, D20)).available).toBe(true);
    });

    it('does not mix up items', async () => {
      const ctx = await setup(db());
      const other = await newItem(db(), ctx.ownerId, 'Second tent');
      await insertRental(db(), ctx, { status: 'ACCEPTED', start_at: D20, end_at: D22 });
      await insertBlock(db(), ctx.itemId, D23, D24);

      expect((await check(other, D20, D24)).available).toBe(true);
    });

    it('reports every conflict, sorted by start', async () => {
      const ctx = await setup(db());
      const second = await insertRental(db(), ctx, { status: 'ACTIVE', start_at: D23, end_at: D24 });
      const block = await insertBlock(db(), ctx.itemId, D22, D23);
      const first = await insertRental(db(), ctx, { status: 'ACCEPTED', start_at: D20, end_at: D22 });

      const result = await check(ctx.itemId, D19, D25);

      expect(result.conflicts.map((c) => [c.type, c.id])).toEqual([
        ['RENTAL', first],
        ['BLOCKED_DATE', block],
        ['RENTAL', second],
      ]);
    });

    it('agrees with the database exclusion constraint for every range in a grid', async () => {
      const ctx = await setup(db());
      await insertRental(db(), ctx, { status: 'ACCEPTED', start_at: D20, end_at: D22 });

      // 13 points, 12 hours apart, from D18 to D24: 78 start and end pairs.
      const points = Array.from({ length: 13 }, (_, i) => at(D18).getTime() + i * 12 * 3_600_000);
      let free = 0;
      let taken = 0;

      for (let i = 0; i < points.length; i++) {
        for (let j = i + 1; j < points.length; j++) {
          const start = new Date(points[i]);
          const end = new Date(points[j]);

          const verdict = await service().checkAvailability(ctx.itemId, start, end);
          const accepted = await rolledBack(async (qr) => {
            try {
              await insertRental(qr, ctx, {
                status: 'ACCEPTED',
                start_at: start.toISOString(),
                end_at: end.toISOString(),
              });
              return true;
            } catch (err) {
              if (String(err).includes('rentals_no_overlap')) return false;
              throw err;
            }
          });

          expect(
            verdict.available,
            `${start.toISOString()} to ${end.toISOString()}`,
          ).toBe(accepted);
          if (accepted) free++;
          else taken++;
        }
      }
      // Both outcomes happened, so the test is not passing for nothing.
      expect(free).toBeGreaterThan(0);
      expect(taken).toBeGreaterThan(0);
    });

    it('rejects an end that is not after the start, and invalid dates', async () => {
      const ctx = await setup(db());

      await expect(check(ctx.itemId, D22, D20)).rejects.toThrow(RangeError);
      await expect(check(ctx.itemId, D20, D20)).rejects.toThrow(RangeError);
      await expect(
        service().checkAvailability(ctx.itemId, at(D20), new Date('nope')),
      ).rejects.toThrow(RangeError);
      await expect(service().listUnavailable(ctx.itemId, at(D22), at(D20))).rejects.toThrow(
        RangeError,
      );
    });
  });

  describe('findOverdueRental', () => {
    it('returns an ACTIVE rental that is past its end and not returned', async () => {
      const ctx = await setup(db());
      const rentalId = await insertRental(db(), ctx, { status: 'ACTIVE', start_at: D20, end_at: D22 });

      const overdue = await service().findOverdueRental(ctx.itemId, at('2026-12-22T13:00:00Z'));

      expect(overdue?.id).toBe(rentalId);
    });

    it('ignores rentals that are on time, returned, or not picked up, and other items', async () => {
      const ctx = await setup(db());
      const onTime = await newItem(db(), ctx.ownerId, 'On time');
      const returned = await newItem(db(), ctx.ownerId, 'Returned');
      const notPickedUp = await newItem(db(), ctx.ownerId, 'Not picked up');
      const other = await newItem(db(), ctx.ownerId, 'Other');
      await insertRental(db(), { ...ctx, itemId: onTime }, { status: 'ACTIVE', start_at: D20, end_at: D22 });
      await insertRental(db(), { ...ctx, itemId: returned }, { status: 'RETURNED', start_at: D20, end_at: D22 });
      await insertRental(db(), { ...ctx, itemId: notPickedUp }, { status: 'ACCEPTED', start_at: D20, end_at: D22 });
      await insertRental(db(), ctx, { status: 'ACTIVE', start_at: D20, end_at: D22 });
      const now = at('2026-12-23T10:00:00Z');

      // Exactly at its end time the rental is not late yet.
      expect(await service().findOverdueRental(onTime, at(D22))).toBeNull();
      expect(await service().findOverdueRental(returned, now)).toBeNull();
      expect(await service().findOverdueRental(notPickedUp, now)).toBeNull();
      expect(await service().findOverdueRental(other, now)).toBeNull();
    });
  });

  describe('listUnavailable', () => {
    it('lists the booked and blocked ranges that touch the window, without ids', async () => {
      const ctx = await setup(db());
      await insertRental(db(), ctx, { status: 'ACCEPTED', start_at: D20, end_at: D22 });
      await insertRental(db(), ctx, { status: 'REQUESTED', start_at: D21, end_at: D23 });
      await insertBlock(db(), ctx.itemId, D23, D24);
      await insertRental(db(), ctx, { status: 'ACCEPTED', start_at: D30, end_at: D31 });

      const ranges = await service().listUnavailable(ctx.itemId, at(D19), at(D25));

      expect(ranges).toEqual([
        { kind: 'BOOKED', startAt: at(D20), endAt: at(D22) },
        { kind: 'BLOCKED', startAt: at(D23), endAt: at(D24) },
      ]);
    });
  });
});