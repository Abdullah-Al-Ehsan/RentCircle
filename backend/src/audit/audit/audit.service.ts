import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { type AuditEntry, buildAuditRow } from '../audit-entry/audit-entry.js';

const INSERT_AUDIT_SQL = `
  INSERT INTO audit_logs (actor_type, actor_id, action, entity, entity_id, meta, ip)
  VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::inet)
`;

@Injectable()
export class AuditService {
  async record(manager: EntityManager, entry: AuditEntry): Promise<void> {
    await manager.query(INSERT_AUDIT_SQL, buildAuditRow(entry));
  }
}

