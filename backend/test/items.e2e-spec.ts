import type { INestApplication } from '@nestjs/common';
import { DataSource, type QueryRunner } from 'typeorm';
import {
  CancelPolicy,
  Item,
  ItemCondition,
  ItemStatus,
} from '../src/items/entities/item.entity.js';
import { createTestApp, resetState, type SentEmail } from './helpers/test-app.js';




type Runner = QueryRunner | DataSource;
type Row = Record<string, unknown>;



// [longitude, latitude]
const DHANMONDI: [number, number] = [90.3742, 23.7461];
const CHATTOGRAM: [number, number] = [91.8123, 22.3569];
const GULSHAN: [number, number] = [90.4125, 23.8103];



describe('Items tables (e2e)', () => {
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


  async function newOwner(runner: Runner): Promise<string> {
    const [user] = await runner.query(
      `INSERT INTO users (name, email, phone, password_hash)
       VALUES ('Owner', 'owner@example.com', '+8801711111111', 'x') RETURNING id`,
    );
    return user.id;
  }

  async function categoryId(runner: Runner, slug = 'cameras'): Promise<string> {
    const [row] = await runner.query(`SELECT id FROM categories WHERE slug = $1`, [slug]);
    return row.id;
  }


  // Inserts a complete, live item. Pass overrides to break one rule at a time.
  async function insertItem(runner: Runner, over: Row = {}): Promise<string> {
    const row: Row = {
      owner_id: over.owner_id ?? (await newOwner(runner)),
      category_id: await categoryId(runner),
      title: 'Canon EOS 80D camera',
      description: 'DSLR with kit lens',
      condition: 'GOOD',
      area: 'Dhanmondi',
      price_day: 1000,
      location: DHANMONDI,
      status: 'ACTIVE',
      ...over,
    };
    const columns = Object.keys(row);
    const params: unknown[] = [];
    const marks = columns.map((column) => {
      const value = row[column];
      if (column === 'location' && Array.isArray(value)) {
        params.push(value[0], value[1]);
        return `ST_SetSRID(ST_MakePoint($${params.length - 1}, $${params.length}), 4326)::geography`;
      }
      params.push(value);
      return `$${params.length}`;
    });
    const [item] = await runner.query(
      `INSERT INTO items (${columns.join(', ')}) VALUES (${marks.join(', ')}) RETURNING id`,
      params,
    );
    return item.id;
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

  
  describe('entities', () => {
    it('stores and reads back a complete item, including the map point', async () => {
      const repo = db().getRepository(Item);
      const saved = await repo.save(
        repo.create({
          ownerId: await newOwner(db()),
          categoryId: await categoryId(db()),
          title: 'Canon EOS 80D camera',
          description: 'DSLR with kit lens',
          condition: ItemCondition.GOOD,
          knownIssues: 'Small scratch on the body',
          marketValue: '65000',
          specs: { sensor: 'APS-C' },
          location: { type: 'Point', coordinates: GULSHAN },
          area: 'Gulshan',
          priceDay: '1000',
          priceHour: '150',
          priceWeek: '6000',
          deposit: '5000',
          cancelPolicy: CancelPolicy.STRICT,
          status: ItemStatus.ACTIVE,
        }),
      );

      const item = await repo.findOneByOrFail({ id: saved.id });

      expect(item.location).toEqual({ type: 'Point', coordinates: GULSHAN });
      expect(item.priceDay).toBe('1000.00');
      expect(item.priceHour).toBe('150.00');
      expect(item.priceWeek).toBe('6000.00');
      expect(item.marketValue).toBe('65000.00');
      expect(item.deposit).toBe('5000.00');
      expect(item.specs).toEqual({ sensor: 'APS-C' });
      expect(item.cancelPolicy).toBe('STRICT');
      expect(item.status).toBe('ACTIVE');
    });

    it('saves a bare draft and fills in the defaults', async () => {
      const repo = db().getRepository(Item);
      const saved = await repo.save(
        repo.create({
          ownerId: await newOwner(db()),
          categoryId: await categoryId(db()),
          title: 'Draft tent',
        }),
      );

      const item = await repo.findOneByOrFail({ id: saved.id });

      expect(item.status).toBe('DRAFT');
      expect(item.condition).toBeNull();
      expect(item.location).toBeNull();
      expect(item.area).toBeNull();
      expect(item.priceDay).toBeNull();
      expect(item.description).toBe('');
      expect(item.knownIssues).toBe('');
      expect(item.specs).toEqual({});
      expect(item.cancelPolicy).toBe('MODERATE');
      expect(item.minRentalDays).toBe(1);
      expect(item.maxRentalDays).toBe(7);
      expect(item.deposit).toBe('0.00');
    });

    it('soft-deletes: the row stays, normal reads no longer see it', async () => {
      const repo = db().getRepository(Item);
      const saved = await repo.save(
        repo.create({
          ownerId: await newOwner(db()),
          categoryId: await categoryId(db()),
          title: 'Old tent',
        }),
      );

      await repo.softDelete(saved.id);

      expect(await repo.findOneBy({ id: saved.id })).toBeNull();
      const rows = await db().query('SELECT deleted_at FROM items WHERE id = $1', [saved.id]);
      expect(rows).toHaveLength(1);
      expect(rows[0].deleted_at).not.toBeNull();
    });
  });

  describe('database rules', () => {
    it('refuses a live item that is missing location, area, price or condition', async () => {
      for (const status of ['PENDING', 'ACTIVE', 'PAUSED']) {
        for (const field of ['location', 'area', 'price_day', 'condition']) {
          await expect(
            rolledBack((qr) => insertItem(qr, { status, [field]: null })),
          ).rejects.toThrow('items_live_complete_check');
        }
      }
    });

    it('accepts DRAFT, REJECTED and ARCHIVED items without those fields', async () => {
      for (const status of ['DRAFT', 'REJECTED', 'ARCHIVED']) {
        await rolledBack((qr) =>
          insertItem(qr, {
            status,
            location: null,
            area: null,
            price_day: null,
            condition: null,
          }),
        );
      }
    });

    it('rejects rental day limits outside 1 <= min <= max <= 7', async () => {
      for (const [min, max] of [
        [0, 7],
        [3, 2],
        [1, 8],
        [8, 8],
      ]) {
        await expect(
          rolledBack((qr) => insertItem(qr, { min_rental_days: min, max_rental_days: max })),
        ).rejects.toThrow('items_rental_days_check');
      }
    });

    it('accepts valid rental day limits', async () => {
      for (const [min, max] of [
        [1, 1],
        [2, 5],
        [7, 7],
        [1, 7],
      ]) {
        await rolledBack((qr) => insertItem(qr, { min_rental_days: min, max_rental_days: max }));
      }
    });

    it('rejects zero or negative prices, a negative deposit and a negative market value', async () => {
      const cases: [string, number, string][] = [
        ['price_day', 0, 'items_price_day_positive_check'],
        ['price_day', -1, 'items_price_day_positive_check'],
        ['price_hour', 0, 'items_price_hour_positive_check'],
        ['price_week', -5, 'items_price_week_positive_check'],
        ['deposit', -1, 'items_deposit_check'],
        ['market_value', -1, 'items_market_value_check'],
      ];
      for (const [column, value, constraint] of cases) {
        await expect(rolledBack((qr) => insertItem(qr, { [column]: value }))).rejects.toThrow(
          constraint,
        );
      }
    });

    it('rejects specs that are not a JSON object', async () => {
      for (const bad of ['[]', '"x"', 'null']) {
        await expect(rolledBack((qr) => insertItem(qr, { specs: bad }))).rejects.toThrow(
          'items_specs_object_check',
        );
      }
    });

    it('rejects a blank title', async () => {
      await expect(rolledBack((qr) => insertItem(qr, { title: '   ' }))).rejects.toThrow(
        'items_title_not_blank_check',
      );
    });

    it('needs a real owner and a real category', async () => {
      const nobody = '00000000-0000-4000-8000-000000000000';

      await expect(rolledBack((qr) => insertItem(qr, { owner_id: nobody }))).rejects.toThrow(
        'items_owner_id_fkey',
      );
      await expect(rolledBack((qr) => insertItem(qr, { category_id: nobody }))).rejects.toThrow(
        'items_category_id_fkey',
      );
    });

    it('does not let a category that has items be deleted', async () => {
      await expect(
        rolledBack(async (qr) => {
          await insertItem(qr);
          await qr.query(`DELETE FROM categories WHERE slug = 'cameras'`);
        }),
      ).rejects.toThrow('items_category_id_fkey');
    });
  });

  describe('search and map', () => {
    it('fills search_vec from the title and description, with English stemming', async () => {
      const hits = await rolledBack(async (qr) => {
        const id = await insertItem(qr);
        const results: boolean[] = [];
        for (const query of ['cameras', 'lens', 'drone']) {
          const [row] = await qr.query(
            `SELECT search_vec @@ plainto_tsquery('english', $2) AS hit FROM items WHERE id = $1`,
            [id, query],
          );
          results.push(row.hit);
        }
        return results;
      });

      // "cameras" matches the title "camera", "lens" matches the description, "drone" matches nothing.
      expect(hits).toEqual([true, true, false]);
    });

    it('finds a title despite a typo, using pg_trgm', async () => {
      const hit = await rolledBack(async (qr) => {
        const id = await insertItem(qr, { title: 'Projector' });
        const [row] = await qr.query(`SELECT title % $2 AS hit FROM items WHERE id = $1`, [
          id,
          'Projecter',
        ]);
        return row.hit;
      });

      expect(hit).toBe(true);
    });

    it('finds only the items inside a radius, measured in metres', async () => {
      const titles = await rolledBack(async (qr) => {
        const owner = await newOwner(qr);
        await insertItem(qr, { owner_id: owner, title: 'Near', location: DHANMONDI });
        await insertItem(qr, { owner_id: owner, title: 'Far', location: CHATTOGRAM });
        const rows = await qr.query(
          `SELECT title FROM items
           WHERE ST_DWithin(location, ST_SetSRID(ST_MakePoint(90.38, 23.75), 4326)::geography, 5000)
           ORDER BY title`,
        );
        return rows.map((row: { title: string }) => row.title);
      });

      expect(titles).toEqual(['Near']);
    });
  });

  describe('photos', () => {
    const insertPhoto = (qr: QueryRunner, itemId: string, fileKey: string, position = 0) =>
      qr.query(
        `INSERT INTO item_photos (item_id, file_key, thumb_key, position) VALUES ($1, $2, $3, $4)`,
        [itemId, fileKey, `thumb-${fileKey}`, position],
      );

    it('does not accept the same file key twice', async () => {
      await expect(
        rolledBack(async (qr) => {
          const id = await insertItem(qr);
          await insertPhoto(qr, id, 'photos/a.webp');
          await insertPhoto(qr, id, 'photos/a.webp', 1);
        }),
      ).rejects.toThrow('item_photos_file_key_unique');
    });

    it('rejects a negative position', async () => {
      await expect(
        rolledBack(async (qr) => insertPhoto(qr, await insertItem(qr), 'photos/a.webp', -1)),
      ).rejects.toThrow('item_photos_position_check');
    });

    it('removes the photos when the item is deleted for good', async () => {
      const left = await rolledBack(async (qr) => {
        const id = await insertItem(qr);
        for (const [i, key] of ['a', 'b', 'c'].entries()) {
          await insertPhoto(qr, id, `photos/${key}.webp`, i);
        }
        await qr.query('DELETE FROM items WHERE id = $1', [id]);
        const [row] = await qr.query('SELECT count(*)::int AS n FROM item_photos');
        return row.n;
      });

      expect(left).toBe(0);
    });
  });

  describe('blocked dates', () => {
    const block = (qr: QueryRunner, itemId: string, start: string, end: string) =>
      qr.query(
        `INSERT INTO blocked_dates (item_id, start_at, end_at, reason) VALUES ($1, $2, $3, 'away')`,
        [itemId, start, end],
      );

    it('requires the end to be after the start', async () => {
      for (const end of ['2026-12-20T00:00:00Z', '2026-12-19T00:00:00Z']) {
        await expect(
          rolledBack(async (qr) =>
            block(qr, await insertItem(qr), '2026-12-20T00:00:00Z', end),
          ),
        ).rejects.toThrow('blocked_dates_range_check');
      }
    });

    it('removes the blocked dates when the item is deleted for good', async () => {
      const left = await rolledBack(async (qr) => {
        const id = await insertItem(qr);
        await block(qr, id, '2026-12-20T00:00:00Z', '2026-12-22T00:00:00Z');
        await qr.query('DELETE FROM items WHERE id = $1', [id]);
        const [row] = await qr.query('SELECT count(*)::int AS n FROM blocked_dates');
        return row.n;
      });

      expect(left).toBe(0);
    });
  });

  describe('test wipe', () => {
    it('empties items with the users, and keeps categories and settings', async () => {
      await insertItem(db());
      expect(await count('items')).toBe(1);

      await resetState(app, sent);

      expect(await count('items')).toBe(0);
      expect(await count('categories')).toBe(11);
      expect(await count('settings')).toBe(8);
    });
  });
});