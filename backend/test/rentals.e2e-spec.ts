

import type { INestApplication } from '@nestjs/common';
import { DataSource, type QueryRunner } from 'typeorm';
import { Rental } from '../src/rentals/entities/rental.entity.js';
import { createTestApp, resetState, type SentEmail } from './helpers/test-app.js';

type Runner = QueryRunner | DataSource;
type Row = Record<string, unknown>;
interface Ctx {
  itemId: string;
  ownerId: string;
  renterId: string;
}

const D20 = '2026-12-20T10:00:00Z';
const D21 = '2026-12-21T10:00:00Z';
const D22 = '2026-12-22T10:00:00Z';
const D23 = '2026-12-23T10:00:00Z';
const D24 = '2026-12-24T10:00:00Z';
const NOBODY = '00000000-0000-4000-8000-000000000000';

describe('Rentals table (e2e)', () => {
  let app: INestApplication;
  let sent: SentEmail[];

  const db = () => app.get(DataSource);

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

  // A draft item is enough here: the database does not care about the item's status.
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

  // Inserts a valid rental. Pass overrides to break one rule at a time.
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
    const params = columns.map((column) => row[column]);
    const marks = columns.map((column, i) => (column === 'rules' ? `$${i + 1}::jsonb` : `$${i + 1}`));
    const [rental] = await runner.query(
      `INSERT INTO rentals (${columns.join(', ')}) VALUES (${marks.join(', ')}) RETURNING id`,
      params,
    );
    return rental.id;
  }

  const count = async (table: string): Promise<number> =>
    (await db().query(`SELECT count(*)::int AS n FROM ${table}`))[0].n;

  beforeAll(async () => {
    ({ app, sent } = await createTestApp());
  });

  beforeEach(async () => {
    await resetState(app, sent);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('entity', () => {
    it('stores and reads back a rental, with the defaults filled in', async () => {
      const repo = db().getRepository(Rental);
      const ctx = await setup(db());
      const saved = await repo.save(
        repo.create({
          itemId: ctx.itemId,
          ownerId: ctx.ownerId,
          renterId: ctx.renterId,
          startAt: new Date(D20),
          endAt: new Date(D22),
          dailyRate: '1000',
          rentTotal: '2000',
          deposit: '5000',
          rules: { cancelPolicy: 'MODERATE', priceHour: '150.00' },
          respondBy: new Date('2026-12-16T10:00:00Z'),
        }),
      );

      const rental = await repo.findOneByOrFail({ id: saved.id });

      expect(rental.status).toBe('REQUESTED');
      expect(rental.depositStatus).toBeNull();
      expect(rental.startAt.toISOString()).toBe('2026-12-20T10:00:00.000Z');
      expect(rental.endAt.toISOString()).toBe('2026-12-22T10:00:00.000Z');
      expect(rental.dailyRate).toBe('1000.00');
      expect(rental.rentTotal).toBe('2000.00');
      expect(rental.deposit).toBe('5000.00');
      expect(rental.rules).toEqual({ cancelPolicy: 'MODERATE', priceHour: '150.00' });
      expect(rental.pickedUpAt).toBeNull();
      expect(rental.returnedAt).toBeNull();
      expect(rental.closedBy).toBeNull();
      expect(rental.closeReason).toBeNull();
    });
  });

  describe('no double booking', () => {
    it('refuses two ACCEPTED rentals that overlap on the same item', async () => {
      await expect(
        rolledBack(async (qr) => {
          const ctx = await setup(qr);
          await insertRental(qr, ctx, { status: 'ACCEPTED', start_at: D20, end_at: D22 });
          await insertRental(qr, ctx, { status: 'ACCEPTED', start_at: D21, end_at: D23 });
        }),
      ).rejects.toThrow('rentals_no_overlap');
    });

    it('refuses to accept a request that now overlaps an accepted rental', async () => {
      await expect(
        rolledBack(async (qr) => {
          const ctx = await setup(qr);
          await insertRental(qr, ctx, { status: 'ACCEPTED', start_at: D20, end_at: D22 });
          // Overlapping requests are allowed while they are only requests.
          const request = await insertRental(qr, ctx, { start_at: D21, end_at: D23 });
          await qr.query(`UPDATE rentals SET status = 'ACCEPTED' WHERE id = $1`, [request]);
        }),
      ).rejects.toThrow('rentals_no_overlap');
    });

    it('treats ACTIVE like ACCEPTED', async () => {
      await expect(
        rolledBack(async (qr) => {
          const ctx = await setup(qr);
          await insertRental(qr, ctx, { status: 'ACTIVE', start_at: D20, end_at: D22 });
          await insertRental(qr, ctx, { status: 'ACCEPTED', start_at: D21, end_at: D23 });
        }),
      ).rejects.toThrow('rentals_no_overlap');
    });

    it('allows back-to-back rentals, because ranges are half-open', async () => {
      await rolledBack(async (qr) => {
        const ctx = await setup(qr);
        await insertRental(qr, ctx, { status: 'ACCEPTED', start_at: D20, end_at: D22 });
        await insertRental(qr, ctx, { status: 'ACCEPTED', start_at: D22, end_at: D24 });
      });
    });

    it('allows the same dates on different items', async () => {
      await rolledBack(async (qr) => {
        const ctx = await setup(qr);
        const other = await newItem(qr, ctx.ownerId, 'Second tent');
        await insertRental(qr, ctx, { status: 'ACCEPTED', start_at: D20, end_at: D22 });
        await insertRental(qr, { ...ctx, itemId: other }, { status: 'ACCEPTED', start_at: D20, end_at: D22 });
      });
    });

    it('only ACCEPTED and ACTIVE rentals block the item', async () => {
      await rolledBack(async (qr) => {
        const ctx = await setup(qr);
        await insertRental(qr, ctx, { status: 'ACCEPTED', start_at: D20, end_at: D22 });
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
          await insertRental(qr, ctx, { status, start_at: D21, end_at: D23 });
        }
      });
    });

    it('lets exactly one of many simultaneous accepts win', async () => {
      const ctx = await setup(db());
      const ids: string[] = [];
      for (let i = 0; i < 8; i++) {
        ids.push(await insertRental(db(), ctx, { start_at: D20, end_at: D22 }));
      }

      const results = await Promise.allSettled(
        ids.map((id) => db().query(`UPDATE rentals SET status = 'ACCEPTED' WHERE id = $1`, [id])),
      );

      const lost = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(lost).toHaveLength(7);
      for (const result of lost) {
        expect(String(result.reason)).toContain('rentals_no_overlap');
      }
      const [row] = await db().query(
        `SELECT count(*)::int AS n FROM rentals WHERE status = 'ACCEPTED'`,
      );
      expect(row.n).toBe(1);
    });
  });

  describe('length and money rules', () => {
    it('rejects rentals longer than 7 days, and accepts exactly 7', async () => {
      for (const end of ['2026-12-27T10:00:01Z', '2026-12-28T10:00:00Z']) {
        await expect(
          rolledBack(async (qr) => insertRental(qr, await setup(qr), { start_at: D20, end_at: end })),
        ).rejects.toThrow('rentals_length_check');
      }
      await rolledBack(async (qr) =>
        insertRental(qr, await setup(qr), { start_at: D20, end_at: '2026-12-27T10:00:00Z' }),
      );
    });

    it('rejects rentals shorter than 1 hour, or ending before they start, and accepts 1 hour', async () => {
      for (const end of ['2026-12-20T10:59:00Z', D20, '2026-12-20T09:00:00Z']) {
        await expect(
          rolledBack(async (qr) => insertRental(qr, await setup(qr), { start_at: D20, end_at: end })),
        ).rejects.toThrow('rentals_length_check');
      }
      await rolledBack(async (qr) =>
        insertRental(qr, await setup(qr), { start_at: D20, end_at: '2026-12-20T11:00:00Z' }),
      );
    });

    it('rejects a zero rate or total and a negative deposit', async () => {
      const cases: [string, number, string][] = [
        ['daily_rate', 0, 'rentals_daily_rate_check'],
        ['rent_total', 0, 'rentals_rent_total_check'],
        ['deposit', -1, 'rentals_deposit_check'],
      ];
      for (const [column, value, constraint] of cases) {
        await expect(
          rolledBack(async (qr) => insertRental(qr, await setup(qr), { [column]: value })),
        ).rejects.toThrow(constraint);
      }
    });
  });

  describe('who is involved', () => {
    it('does not let the owner rent their own item', async () => {
      await expect(
        rolledBack(async (qr) => {
          const ctx = await setup(qr);
          await insertRental(qr, ctx, { renter_id: ctx.ownerId });
        }),
      ).rejects.toThrow('rentals_renter_not_owner_check');
    });

    it('needs owner_id to be the real owner of the item', async () => {
      await expect(
        rolledBack(async (qr) => {
          const ctx = await setup(qr);
          const stranger = await newUser(qr, 3);
          await insertRental(qr, ctx, { owner_id: stranger });
        }),
      ).rejects.toThrow('rentals_item_owner_fkey');
    });

    it('needs a real renter', async () => {
      await expect(
        rolledBack(async (qr) => insertRental(qr, await setup(qr), { renter_id: NOBODY })),
      ).rejects.toThrow('rentals_renter_id_fkey');
    });

    it('does not let an item with rentals be deleted for good', async () => {
      await expect(
        rolledBack(async (qr) => {
          const ctx = await setup(qr);
          await insertRental(qr, ctx);
          await qr.query('DELETE FROM items WHERE id = $1', [ctx.itemId]);
        }),
      ).rejects.toThrow('rentals_item_owner_fkey');
    });
  });

  describe('state rules', () => {
    it('needs a pickup time for ACTIVE and RETURNED, and a return time for RETURNED', async () => {
      const cases: Row[] = [
        { status: 'ACTIVE', picked_up_at: null },
        { status: 'RETURNED', picked_up_at: D20, returned_at: null },
      ];
      for (const over of cases) {
        await expect(
          rolledBack(async (qr) => insertRental(qr, await setup(qr), over)),
        ).rejects.toThrow('rentals_state_times_check');
      }
    });

    it('does not let the return come before the pickup', async () => {
      await expect(
        rolledBack(async (qr) =>
          insertRental(qr, await setup(qr), {
            status: 'RETURNED',
            picked_up_at: D22,
            returned_at: D21,
          }),
        ),
      ).rejects.toThrow('rentals_return_after_pickup_check');
    });

    it('needs a recorded pickup before a deposit status', async () => {
      await expect(
        rolledBack(async (qr) =>
          insertRental(qr, await setup(qr), { deposit_status: 'HELD', picked_up_at: null }),
        ),
      ).rejects.toThrow('rentals_deposit_status_pickup_check');
    });

    it('rejects rules that are not a JSON object', async () => {
      for (const bad of ['[]', '"x"', 'null']) {
        await expect(
          rolledBack(async (qr) => insertRental(qr, await setup(qr), { rules: bad })),
        ).rejects.toThrow('rentals_rules_object_check');
      }
    });
  });

  describe('test wipe', () => {
    it('empties rentals with the users, and keeps categories and settings', async () => {
      await insertRental(db(), await setup(db()));
      expect(await count('rentals')).toBe(1);

      await resetState(app, sent);

      expect(await count('rentals')).toBe(0);
      expect(await count('items')).toBe(0);
      expect(await count('categories')).toBe(11);
      expect(await count('settings')).toBe(8);
    });
  });
});