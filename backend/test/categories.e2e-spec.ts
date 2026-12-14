
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource, type QueryRunner } from 'typeorm';
import { createTestApp, resetState, type SentEmail } from './helpers/test-app.js';

interface Node {
  id: string;
  name: string;
  slug: string;
  minTrust: number;
  needsApproval: boolean;
  checklist: { key: string; label: string }[];
  children: Node[];
}

const ENABLED_SLUGS = [
  'cameras',
  'drones',
  'projectors',
  'speakers',
  'camping-gear',
  'event-items',
  'tools',
  'occasion-wear',
  'instruments',
  'sports-gear',
];

describe('Categories (e2e)', () => {
  let app: INestApplication;
  let sent: SentEmail[];

  const db = () => app.get(DataSource);
  const nodes = async (): Promise<Node[]> =>
    (await request(app.getHttpServer()).get('/api/v1/categories').expect(200)).body;

  // Runs work inside a transaction that is always rolled back,
  // so a test can poke at the seeded categories without changing them.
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
  const insertCategory = (sql: string, params: unknown[]) =>
    rolledBack((qr) => qr.query(sql, params));

  beforeAll(async () => {
    ({ app, sent } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  describe('GET /categories', () => {
    it('lists the ten enabled categories in display order, without logging in', async () => {
      const tree = await nodes();

      expect(tree.map((node) => node.slug)).toEqual(ENABLED_SLUGS);
    });

    it('hides the disabled vehicles category', async () => {
      const slugs = (await nodes()).map((node) => node.slug);

      expect(slugs).not.toContain('vehicles');
    });

    it('requires trust level 2 and item approval for drones only', async () => {
      const tree = await nodes();

      const drones = tree.find((node) => node.slug === 'drones');
      expect(drones?.minTrust).toBe(2);
      expect(drones?.needsApproval).toBe(true);
      for (const node of tree.filter((n) => n.slug !== 'drones')) {
        expect(node.minTrust).toBe(0);
        expect(node.needsApproval).toBe(false);
      }
    });

    it('gives every category a checklist of items with a unique key and a label', async () => {
      for (const node of await nodes()) {
        expect(node.checklist.length).toBeGreaterThanOrEqual(4);
        for (const item of node.checklist) {
          expect(typeof item.key).toBe('string');
          expect(typeof item.label).toBe('string');
        }
        const keys = node.checklist.map((item) => item.key);
        expect(new Set(keys).size).toBe(keys.length);
      }
    });

    it('returns only the public fields', async () => {
      const [first] = await nodes();

      expect(Object.keys(first).sort()).toEqual([
        'checklist',
        'children',
        'id',
        'minTrust',
        'name',
        'needsApproval',
        'slug',
      ]);
    });

    it('nests a child under its parent, and hides it when the parent is disabled', async () => {
      const [cameras] = await db().query(`SELECT id FROM categories WHERE slug = 'cameras'`);
      await db().query(
        `INSERT INTO categories (parent_id, name, slug, position) VALUES ($1, 'Lenses', 'camera-lenses', 1)`,
        [cameras.id],
      );
      try {
        const shown = (await nodes()).find((node) => node.slug === 'cameras');
        expect(shown?.children.map((child) => child.slug)).toEqual(['camera-lenses']);

        await db().query(`UPDATE categories SET enabled = false WHERE slug = 'cameras'`);
        const slugs = (await nodes()).flatMap((node) => [
          node.slug,
          ...node.children.map((child) => child.slug),
        ]);
        expect(slugs).not.toContain('cameras');
        expect(slugs).not.toContain('camera-lenses');
      } finally {
        await db().query(`DELETE FROM categories WHERE slug = 'camera-lenses'`);
        await db().query(`UPDATE categories SET enabled = true WHERE slug = 'cameras'`);
      }
    });
  });

  describe('database rules', () => {
    it('rejects a badly formed slug', async () => {
      for (const bad of ['Bad Slug', '-x', 'x-', 'a--b', 'a_b', '']) {
        await expect(
          insertCategory(`INSERT INTO categories (name, slug) VALUES ('X', $1)`, [bad]),
        ).rejects.toThrow('categories_slug_format_check');
      }
    });

    it('rejects a slug that is already used', async () => {
      await expect(
        insertCategory(`INSERT INTO categories (name, slug) VALUES ('Other', 'cameras')`, []),
      ).rejects.toThrow('categories_slug_unique');
    });

    it('rejects a blank name', async () => {
      await expect(
        insertCategory(`INSERT INTO categories (name, slug) VALUES ('   ', 'blank-name')`, []),
      ).rejects.toThrow('categories_name_not_blank_check');
    });

    it('rejects a min_trust outside 0 to 3', async () => {
      for (const bad of [4, -1]) {
        await expect(
          insertCategory(`INSERT INTO categories (name, slug, min_trust) VALUES ('X', 'x-cat', $1)`, [
            bad,
          ]),
        ).rejects.toThrow('categories_min_trust_check');
      }
    });

    it('rejects a checklist that is not an array', async () => {
      for (const bad of ['{}', '"x"', 'null']) {
        await expect(
          insertCategory(
            `INSERT INTO categories (name, slug, checklist) VALUES ('X', 'x-cat', $1::jsonb)`,
            [bad],
          ),
        ).rejects.toThrow('categories_checklist_array_check');
      }
    });

    it('does not let a category be its own parent', async () => {
      await expect(
        insertCategory(`UPDATE categories SET parent_id = id WHERE slug = 'cameras'`, []),
      ).rejects.toThrow('categories_not_own_parent_check');
    });

    it('does not let a category with children be deleted', async () => {
      await expect(
        rolledBack(async (qr) => {
          const [cameras] = await qr.query(`SELECT id FROM categories WHERE slug = 'cameras'`);
          await qr.query(
            `INSERT INTO categories (parent_id, name, slug) VALUES ($1, 'Lenses', 'camera-lenses')`,
            [cameras.id],
          );
          await qr.query('DELETE FROM categories WHERE id = $1', [cameras.id]);
        }),
      ).rejects.toThrow('categories_parent_id_fkey');
    });
  });

  describe('test wipe', () => {
    it('is not touched by resetState, which only empties users', async () => {
      const count = async (): Promise<number> =>
        (await db().query('SELECT count(*)::int AS n FROM categories'))[0].n;
      expect(await count()).toBe(11);

      await resetState(app, sent);

      expect(await count()).toBe(11);
    });
  });
});