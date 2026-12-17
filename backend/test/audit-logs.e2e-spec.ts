import type { INestApplication } from '@nestjs/common';
import { DataSource, type QueryRunner } from 'typeorm';
import { AuditService } from '../src/audit/audit/audit.service.js';
import { createTestApp, resetState, type SentEmail } from './helpers/test-app.js';

type Row = Record<string, unknown>;

const NOBODY = '00000000-0000-4000-8000-000000000000';

describe('Audit log (e2e)', () => {
  let app: INestApplication;
  let sent: SentEmail[];

  const db = () => app.get(DataSource);
  const audit = () => app.get(AuditService);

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

  // Inserts straight into the table, so the database rules are tested without the service.
  async function insertRaw(qr: QueryRunner, over: Row = {}): Promise<void> {
    const row: Row = {
      actor_type: 'SYSTEM',
      actor_id: null,
      action: 'rental.expired',
      entity: 'rental',
      entity_id: 'rental-1',
      meta: '{}',
      ...over,
    };
    const columns = Object.keys(row);
    const marks = columns.map((column, i) => (column === 'meta' ? `$${i + 1}::jsonb` : `$${i + 1}`));
    await qr.query(
      `INSERT INTO audit_logs (${columns.join(', ')}) VALUES (${marks.join(', ')})`,
      columns.map((column) => row[column]),
    );
  }

  const selectAll = (qr: QueryRunner): Promise<Row[]> =>
    qr.query(
      `SELECT actor_type, actor_id, action, entity, entity_id, meta, host(ip) AS ip, created_at
       FROM audit_logs`,
    );

  beforeAll(async () => {
    ({ app, sent } = await createTestApp());
  });

  beforeEach(async () => {
    await resetState(app, sent);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('AuditService.record', () => {
    it('stores every field of an entry', async () => {
      await rolledBack(async (qr) => {
        const adminId = await newUser(qr, 1);
        await audit().record(qr.manager, {
          actorType: 'ADMIN',
          actorId: adminId,
          action: 'admin.user_banned',
          entity: 'user',
          entityId: 'user-9',
          meta: { reason: 'fraud' },
          ip: '203.0.113.7',
        });

        const rows = await selectAll(qr);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          actor_type: 'ADMIN',
          actor_id: adminId,
          action: 'admin.user_banned',
          entity: 'user',
          entity_id: 'user-9',
          meta: { reason: 'fraud' },
          ip: '203.0.113.7',
        });
        expect(rows[0]?.created_at).toBeInstanceOf(Date);
      });
    });

    it('stores a scheduler entry with no user', async () => {
      await rolledBack(async (qr) => {
        await audit().record(qr.manager, {
          actorType: 'SYSTEM',
          action: 'rental.expired',
          entity: 'rental',
          entityId: 'rental-1',
          meta: { from: 'REQUESTED', to: 'EXPIRED' },
        });

        const rows = await selectAll(qr);
        expect(rows[0]).toMatchObject({ actor_type: 'SYSTEM', actor_id: null, ip: null });
      });
    });

    it('stores an IPv4 address that arrived as IPv4-mapped IPv6 as plain IPv4', async () => {
      await rolledBack(async (qr) => {
        await audit().record(qr.manager, {
          actorType: 'SYSTEM',
          action: 'rental.expired',
          entity: 'rental',
          entityId: 'rental-1',
          ip: '::ffff:203.0.113.7',
        });
        expect((await selectAll(qr))[0]?.ip).toBe('203.0.113.7');
      });
    });

    it('stores a broken address as null instead of failing the change', async () => {
      await rolledBack(async (qr) => {
        await audit().record(qr.manager, {
          actorType: 'SYSTEM',
          action: 'rental.expired',
          entity: 'rental',
          entityId: 'rental-1',
          ip: 'garbage',
        });
        expect((await selectAll(qr))[0]?.ip).toBeNull();
      });
    });

    it('disappears when the caller rolls back, so a failed change leaves no audit row', async () => {
      await expect(
        db().transaction(async (tx) => {
          await audit().record(tx, {
            actorType: 'SYSTEM',
            action: 'rental.expired',
            entity: 'rental',
            entityId: 'rental-1',
          });
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');

      const [{ n }] = await db().query('SELECT count(*)::int AS n FROM audit_logs');
      expect(n).toBe(0);
    });
  });

  describe('database rules', () => {
    it('refuses an UPDATE (append-only)', async () => {
      await rolledBack(async (qr) => {
        await insertRaw(qr);
        await expect(qr.query(`UPDATE audit_logs SET action = 'rental.changed'`)).rejects.toThrow(
          /append-only/,
        );
      });
    });

    it('refuses a DELETE (append-only)', async () => {
      await rolledBack(async (qr) => {
        await insertRaw(qr);
        await expect(qr.query(`DELETE FROM audit_logs`)).rejects.toThrow(/append-only/);
      });
    });

    it('refuses a SYSTEM entry that names a user', async () => {
      await rolledBack(async (qr) => {
        const userId = await newUser(qr, 1);
        await expect(insertRaw(qr, { actor_id: userId })).rejects.toThrow(/audit_logs_actor_check/);
      });
    });

    it('refuses a user entry without a user', async () => {
      await rolledBack(async (qr) => {
        await expect(insertRaw(qr, { actor_type: 'ADMIN' })).rejects.toThrow(
          /audit_logs_actor_check/,
        );
      });
    });

    it('refuses a badly formed action name', async () => {
      await rolledBack(async (qr) => {
        await expect(insertRaw(qr, { action: 'BadAction' })).rejects.toThrow(
          /audit_logs_action_format_check/,
        );
      });
    });

    it('refuses meta that is not an object', async () => {
      await rolledBack(async (qr) => {
        await expect(insertRaw(qr, { meta: '[]' })).rejects.toThrow(/audit_logs_meta_object_check/);
      });
    });

    it('refuses an actor that does not exist', async () => {
      await rolledBack(async (qr) => {
        await expect(insertRaw(qr, { actor_type: 'ADMIN', actor_id: NOBODY })).rejects.toThrow(
          /audit_logs_actor_id_fkey/,
        );
      });
    });

    it('stops a user with audit lines from being hard-deleted', async () => {
      await rolledBack(async (qr) => {
        const adminId = await newUser(qr, 1);
        await audit().record(qr.manager, {
          actorType: 'ADMIN',
          actorId: adminId,
          action: 'admin.user_banned',
          entity: 'user',
          entityId: adminId,
        });
        await expect(qr.query('DELETE FROM users WHERE id = $1', [adminId])).rejects.toThrow(
          /audit_logs_actor_id_fkey/,
        );
      });
    });

    it('still lets the test reset empty it through TRUNCATE users CASCADE', async () => {
      await rolledBack(async (qr) => {
        const adminId = await newUser(qr, 1);
        await audit().record(qr.manager, {
          actorType: 'ADMIN',
          actorId: adminId,
          action: 'admin.user_banned',
          entity: 'user',
          entityId: adminId,
        });
        await qr.query('TRUNCATE TABLE users RESTART IDENTITY CASCADE');
        const [{ n }] = await qr.query('SELECT count(*)::int AS n FROM audit_logs');
        expect(n).toBe(0);
      });
    });
  });
});