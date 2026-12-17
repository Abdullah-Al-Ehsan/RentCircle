import { isIP } from 'node:net';
import type { AuditActorType } from '../entities/audit-log.entity/audit-log.entity.js';

// One line for the audit log. SYSTEM means the scheduler: it has no user, so no actorId.
export interface AuditEntry {
  actorType: AuditActorType;
  actorId?: string | null;
  action: string; // like rental.status_changed
  entity: string; // like rental
  entityId: string; // text, because settings use a text key
  meta?: Record<string, unknown>;
  ip?: string | null;
}

// The values for the INSERT, in column order: actor_type, actor_id, action, entity, entity_id, meta, ip.
export type AuditRow = [
  actorType: AuditActorType,
  actorId: string | null,
  action: string,
  entity: string,
  entityId: string,
  metaJson: string,
  ip: string | null,
];

const ACTION_FORMAT = /^[a-z][a-z0-9_]*([.][a-z][a-z0-9_]*)+$/;
const ENTITY_FORMAT = /^[a-z][a-z0-9_]*$/;
const SECRET_KEY = /password|token|secret/i;
const MAX_META_CHARS = 10_000;
const MAX_ENTITY_ID_CHARS = 100;

function fail(message: string): never {
  throw new Error(`Invalid audit entry: ${message}`);
}

// A bad address must not break the rental change that is being logged, so it becomes null.
export function normalizeIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const plain = ip.startsWith('::ffff:') && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip;
  return isIP(plain) === 0 ? null : plain;
}

// Looks through objects and arrays for a key that sounds like a secret.
function findSecretKey(value: unknown): string | null {
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findSecretKey(item);
      if (hit) return hit;
    }
    return null;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      if (SECRET_KEY.test(key)) return key;
      const hit = findSecretKey(inner);
      if (hit) return hit;
    }
  }
  return null;
}

// Checks one entry before it touches the database. A bad entry is a bug in our code, so it throws.
export function buildAuditRow(entry: AuditEntry): AuditRow {
  const actorId = entry.actorId ?? null;
  if (entry.actorType === 'SYSTEM' && actorId !== null) {
    fail('SYSTEM actions must not have an actorId');
  }
  if (entry.actorType !== 'SYSTEM' && actorId === null) {
    fail(`${entry.actorType} actions need an actorId`);
  }
  if (!ACTION_FORMAT.test(entry.action)) {
    fail(`action "${entry.action}" must look like rental.status_changed`);
  }
  if (!ENTITY_FORMAT.test(entry.entity)) {
    fail(`entity "${entry.entity}" must be lowercase letters, digits and underscores`);
  }
  if (entry.entityId.trim().length === 0 || entry.entityId.length > MAX_ENTITY_ID_CHARS) {
    fail(`entityId must be 1 to ${MAX_ENTITY_ID_CHARS} characters and not blank`);
  }

  const meta = entry.meta ?? {};
  if (typeof meta !== 'object' || Array.isArray(meta)) {
    fail('meta must be a plain object');
  }
  let metaJson: string;
  try {
    metaJson = JSON.stringify(meta);
  } catch {
    fail('meta cannot be turned into JSON');
  }
  if (metaJson.length > MAX_META_CHARS) {
    fail(`meta is larger than ${MAX_META_CHARS} characters`);
  }
  const secret = findSecretKey(meta);
  if (secret) {
    fail(`meta key "${secret}" looks like a secret`);
  }

  return [
    entry.actorType,
    actorId,
    entry.action,
    entry.entity,
    entry.entityId,
    metaJson,
    normalizeIp(entry.ip),
  ];
}