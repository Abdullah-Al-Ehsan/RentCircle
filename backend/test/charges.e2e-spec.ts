import type { INestApplication } from '@nestjs/common';
import { DataSource, type QueryRunner } from 'typeorm';
import { createTestApp, resetState, type SentEmail } from './helpers/test-app.js';

type Row = Record<string, unknown>;

const NOBODY = '00000000-0000-4000-8000-000000000000';

describe('Charges table (e2e)', () => {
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

  async function newUser(qr: QueryRunner, n: number): Promise<string> {
    const [user] = await qr.query(
      `INSERT INTO users (name, email, phone, password_hash) VALUES ($1, $2, $3, 'x') RETURNING id`,
      [`User ${n}`, `user${n}@example.com`, `+8801700000${String(n).padStart(3, '0')}`],
    );
    return user.id;
  }

  // An owner, a renter and a rental between them.
  async function setup(qr: QueryRunner) {
    const ownerId = await newUser(qr, 1);
    const renterId = await newUser(qr, 2);
    const [category] = await qr.query(`SELECT id FROM categories WHERE slug = 'camping-gear'`);
    const [item] = await qr.query(
      `INSERT INTO items (owner_id, category_id, title) VALUES ($1, $2, 'Tent') RETURNING id`,
      [ownerId, category.id],
    );
    const [rental] = await qr.query(
      `INSERT INTO rentals (item_id, owner_id, renter_id, start_at, end_at, status,
                            daily_rate, rent_total, deposit, respond_by)
       VALUES ($1, $2, $3, '2030-01-10T10:00:00Z', '2030-01-11T10:00:00Z', 'REQUESTED',
               1000, 1000, 0, '2030-01-09T10:00:00Z') RETURNING id`,
      [item.id, ownerId, renterId],
    );
    return { ownerId, renterId, rentalId: rental.id as string };
  }

  type Ctx = Awaited<ReturnType<typeof setup>>;

  async function insertCharge(qr: QueryRunner, ctx: Ctx, over: Row = {}): Promise<string> {
    const row: Row = {
      rental_id: ctx.rentalId,
      kind: 'CANCEL_FEE',
      amount: '750.00',
      payer_id: ctx.renterId,
      payee_id: ctx.ownerId,
      ...over,
    };
    const columns = Object.keys(row);
    const [charge] = await qr.query(
      `INSERT INTO charges (${columns.join(', ')})
       VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
      columns.map((column) => row[column]),
    );
    return charge.id;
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

  it('stores a charge: it starts as OWED, with the amount as a decimal string', async () => {
    await rolledBack(async (qr) => {
      const ctx = await setup(qr);
      const id = await insertCharge(qr, ctx);

      const [row] = await qr.query(
        'SELECT kind, amount::text AS amount, status, created_at, updated_at FROM charges WHERE id = $1',
        [id],
      );
      expect(row).toMatchObject({ kind: 'CANCEL_FEE', amount: '750.00', status: 'OWED' });
      expect(row.created_at).toBeInstanceOf(Date);
      expect(row.updated_at).toBeInstanceOf(Date);
    });
  });

  describe('what is refused on insert', () => {
    it.each([['0'], ['-5']])('refuses the amount %s', async (amount) => {
      await rolledBack(async (qr) => {
        const ctx = await setup(qr);
        await expect(insertCharge(qr, ctx, { amount })).rejects.toThrow(/charges_amount_check/);
      });
    });

    it('refuses a payer who is also the payee', async () => {
      await rolledBack(async (qr) => {
        const ctx = await setup(qr);
        await expect(insertCharge(qr, ctx, { payee_id: ctx.renterId })).rejects.toThrow(
          /charges_parties_check/,
        );
      });
    });

    it('refuses a kind that does not exist', async () => {
      await rolledBack(async (qr) => {
        const ctx = await setup(qr);
        await expect(insertCharge(qr, ctx, { kind: 'TIP' })).rejects.toThrow(/charge_kind/);
      });
    });

    it('refuses a rental that does not exist', async () => {
      await rolledBack(async (qr) => {
        const ctx = await setup(qr);
        await expect(insertCharge(qr, ctx, { rental_id: NOBODY })).rejects.toThrow(
          /charges_rental_id_fkey/,
        );
      });
    });

    it('refuses a payer that does not exist', async () => {
      await rolledBack(async (qr) => {
        const ctx = await setup(qr);
        await expect(insertCharge(qr, ctx, { payer_id: NOBODY })).rejects.toThrow(
          /charges_payer_id_fkey/,
        );
      });
    });

    it('refuses a second cancellation fee for the same rental', async () => {
      await rolledBack(async (qr) => {
        const ctx = await setup(qr);
        await insertCharge(qr, ctx);
        await expect(insertCharge(qr, ctx, { amount: '10.00' })).rejects.toThrow(
          /charges_one_cancel_fee_idx/,
        );
      });
    });

    it('allows several late fees for the same rental', async () => {
      await rolledBack(async (qr) => {
        const ctx = await setup(qr);
        await insertCharge(qr, ctx, { kind: 'LATE_FEE', amount: '100.00' });
        await insertCharge(qr, ctx, { kind: 'LATE_FEE', amount: '150.00' });
        const [{ n }] = await qr.query('SELECT count(*)::int AS n FROM charges');
        expect(n).toBe(2);
      });
    });
  });

  describe('what can change afterwards', () => {
    it.each([['PAID'], ['WAIVED']])('lets an OWED charge become %s', async (status) => {
      await rolledBack(async (qr) => {
        const ctx = await setup(qr);
        const id = await insertCharge(qr, ctx);
        await qr.query('UPDATE charges SET status = $1 WHERE id = $2', [status, id]);
        const [row] = await qr.query('SELECT status FROM charges WHERE id = $1', [id]);
        expect(row.status).toBe(status);
      });
    });

    it.each([
      ['amount', 'amount = 1'],
      ['kind', `kind = 'DAMAGE'`],
      ['payer and payee', 'payer_id = payee_id, payee_id = payer_id'],
    ])('refuses a change of the %s', async (_label, assignment) => {
      await rolledBack(async (qr) => {
        const ctx = await setup(qr);
        const id = await insertCharge(qr, ctx);
        await expect(qr.query(`UPDATE charges SET ${assignment} WHERE id = $1`, [id])).rejects.toThrow(
          /cannot be edited/,
        );
      });
    });

    it.each([
      ['PAID', 'OWED'],
      ['PAID', 'WAIVED'],
      ['WAIVED', 'PAID'],
    ])('refuses a %s charge becoming %s: it is final', async (from, to) => {
      await rolledBack(async (qr) => {
        const ctx = await setup(qr);
        const id = await insertCharge(qr, ctx);
        await qr.query('UPDATE charges SET status = $1 WHERE id = $2', [from, id]);
        await expect(
          qr.query('UPDATE charges SET status = $1 WHERE id = $2', [to, id]),
        ).rejects.toThrow(/is final/);
      });
    });

    it('refuses a DELETE', async () => {
      await rolledBack(async (qr) => {
        const ctx = await setup(qr);
        await insertCharge(qr, ctx);
        await expect(qr.query('DELETE FROM charges')).rejects.toThrow(/cannot be deleted/);
      });
    });

    it('stops a rental that has charges from being hard-deleted', async () => {
      await rolledBack(async (qr) => {
        const ctx = await setup(qr);
        await insertCharge(qr, ctx);
        await expect(
          qr.query('DELETE FROM rentals WHERE id = $1', [ctx.rentalId]),
        ).rejects.toThrow(/charges_rental_id_fkey/);
      });
    });
  });

  it('still lets the test reset empty it through TRUNCATE users CASCADE', async () => {
    await rolledBack(async (qr) => {
      const ctx = await setup(qr);
      await insertCharge(qr, ctx);
      await qr.query('TRUNCATE TABLE users RESTART IDENTITY CASCADE');
      const [{ n }] = await qr.query('SELECT count(*)::int AS n FROM charges');
      expect(n).toBe(0);
    });
  });
});