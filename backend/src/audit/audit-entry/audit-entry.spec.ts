
import { describe, expect, it } from 'vitest';
import { type AuditEntry, buildAuditRow, normalizeIp } from './audit-entry.js';

describe('normalizeIp', () => {
  it.each([
    ['203.0.113.7', '203.0.113.7'],
    ['2001:db8::1', '2001:db8::1'],
    ['::ffff:203.0.113.7', '203.0.113.7'], // IPv4 seen through an IPv6 socket
  ])('keeps %s as %s', (input, expected) => {
    expect(normalizeIp(input)).toBe(expected);
  });

  it.each([[undefined], [null], [''], ['not-an-ip'], ['999.1.1.1']])(
    'turns %s into null',
    (input) => {
      expect(normalizeIp(input)).toBeNull();
    },
  );
});

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';

// A valid entry. Each test breaks one thing.
const base = (over: Partial<AuditEntry> = {}): AuditEntry => ({
  actorType: 'ADMIN',
  actorId: ADMIN_ID,
  action: 'admin.user_banned',
  entity: 'user',
  entityId: 'user-9',
  ...over,
});

describe('buildAuditRow: a good entry', () => {
  it('returns the values in column order, with meta as JSON', () => {
    const row = buildAuditRow(
      base({ meta: { reason: 'fraud' }, ip: '203.0.113.7' }),
    );
    expect(row).toEqual([
      'ADMIN',
      ADMIN_ID,
      'admin.user_banned',
      'user',
      'user-9',
      '{"reason":"fraud"}',
      '203.0.113.7',
    ]);
  });

  it('defaults meta to {}, ip to null and the actor to null for the scheduler', () => {
    const row = buildAuditRow(
      base({ actorType: 'SYSTEM', actorId: undefined, action: 'rental.expired' }),
    );
    expect(row).toEqual(['SYSTEM', null, 'rental.expired', 'user', 'user-9', '{}', null]);
  });

  it('accepts a text id, like a settings key', () => {
    const row = buildAuditRow(
      base({ action: 'admin.setting_changed', entity: 'setting', entityId: 'max_rental_days' }),
    );
    expect(row[4]).toBe('max_rental_days');
  });

  it('accepts normal meta keys', () => {
    expect(() =>
      buildAuditRow(base({ meta: { from: 'REQUESTED', to: 'ACCEPTED', reason: 'ok' } })),
    ).not.toThrow();
  });
});

describe('buildAuditRow: the actor', () => {
  it('rejects SYSTEM with an actorId', () => {
    expect(() => buildAuditRow(base({ actorType: 'SYSTEM' }))).toThrow(
      /SYSTEM actions must not have an actorId/,
    );
  });

  it.each(['RENTER', 'OWNER', 'ADMIN'] as const)('rejects %s without an actorId', (actorType) => {
    expect(() => buildAuditRow(base({ actorType, actorId: null }))).toThrow(
      /need an actorId/,
    );
  });
});

describe('buildAuditRow: names and ids', () => {
  it.each([
    ['status_changed'], // no dot
    ['Rental.Accepted'], // capitals
    ['rental.'], // nothing after the dot
    [''],
    ['rental accepted'], // a space
  ])('rejects the action "%s"', (action) => {
    expect(() => buildAuditRow(base({ action }))).toThrow(/action .* must look like/);
  });

  it.each([[''], ['Rental'], ['rental item']])('rejects the entity "%s"', (entity) => {
    expect(() => buildAuditRow(base({ entity }))).toThrow(/entity .* must be lowercase/);
  });

  it.each([[''], ['   ']])('rejects a blank entityId (%j)', (entityId) => {
    expect(() => buildAuditRow(base({ entityId }))).toThrow(/entityId must be 1 to 100/);
  });

  it('rejects an entityId longer than 100 characters', () => {
    expect(() => buildAuditRow(base({ entityId: 'x'.repeat(101) }))).toThrow(
      /entityId must be 1 to 100/,
    );
  });
});

describe('buildAuditRow: meta', () => {
  it('rejects meta that is not a plain object', () => {
    expect(() => buildAuditRow(base({ meta: [] as never }))).toThrow(/meta must be a plain object/);
  });

  it.each([['password'], ['refreshToken'], ['access_token'], ['password_hash'], ['Secret']])(
    'rejects a nested key called %s',
    (key) => {
      expect(() => buildAuditRow(base({ meta: { user: { [key]: 'x' } } }))).toThrow(
        /looks like a secret/,
      );
    },
  );

  it('finds a secret key inside an array too', () => {
    expect(() => buildAuditRow(base({ meta: { list: [{ token: 'x' }] } }))).toThrow(
      /looks like a secret/,
    );
  });

  it('rejects meta larger than 10,000 characters', () => {
    expect(() => buildAuditRow(base({ meta: { note: 'x'.repeat(10_000) } }))).toThrow(
      /larger than 10000/,
    );
  });

  it('rejects meta that cannot be turned into JSON', () => {
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(() => buildAuditRow(base({ meta: loop }))).toThrow(/cannot be turned into JSON/);
  });
});