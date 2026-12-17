
import { describe, expect, it, vi } from 'vitest';
import { buildAuditRow, type AuditEntry } from '../audit-entry/audit-entry.js';
import { AuditService } from './audit.service.js';

const entry: AuditEntry = {
  actorType: 'SYSTEM',
  action: 'rental.expired',
  entity: 'rental',
  entityId: 'rental-1',
  meta: { from: 'REQUESTED', to: 'EXPIRED' },
};

describe('AuditService.record', () => {
  it('sends one INSERT with the checked values, using the manager it was given', async () => {
    const query = vi.fn(() => Promise.resolve([]));
    await new AuditService().record({ query } as never, entry);

    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO audit_logs'),
      buildAuditRow(entry),
    );
  });

  it('rejects a bad entry without touching the database', async () => {
    const query = vi.fn(() => Promise.resolve([]));
    await expect(
      new AuditService().record({ query } as never, { ...entry, action: 'BAD' }),
    ).rejects.toThrow(/Invalid audit entry/);
    expect(query).not.toHaveBeenCalled();
  });

  it('lets a database error through, so the caller transaction fails too', async () => {
    const query = vi.fn(() => Promise.reject(new Error('db down')));
    await expect(new AuditService().record({ query } as never, entry)).rejects.toThrow('db down');
  });
});