import { describe, expect, it } from 'vitest';
import { RentalStatus } from '../../entities/rental.entity.js';
import type { RentalActor } from './rental-state.js';
import {
  TRANSITIONS,
  actorFor,
  checkTransition,
  isTerminal,
  nextStatuses,
} from './rental-state.js';

const R = RentalStatus;
const ALL_STATUSES = Object.values(RentalStatus);
const ALL_ACTORS: RentalActor[] = ['RENTER', 'OWNER', 'ADMIN', 'SYSTEM'];

// Written out by hand on purpose, so the tests do not just read the table back from the code.
type Edge = [from: RentalStatus, to: RentalStatus, actors: RentalActor[]];
const EDGES: Edge[] = [
  [R.REQUESTED, R.ACCEPTED, ['OWNER']],
  [R.REQUESTED, R.REJECTED, ['OWNER']],
  [R.REQUESTED, R.EXPIRED, ['SYSTEM']],
  [R.REQUESTED, R.CANCELLED, ['RENTER', 'ADMIN']],
  [R.ACCEPTED, R.ACTIVE, ['RENTER', 'OWNER']],
  [R.ACCEPTED, R.CANCELLED, ['RENTER', 'OWNER', 'ADMIN']],
  [R.ACTIVE, R.RETURNED, ['RENTER', 'OWNER']],
  [R.ACTIVE, R.DISPUTED, ['RENTER', 'OWNER']],
  [R.RETURNED, R.COMPLETED, ['RENTER', 'OWNER', 'SYSTEM']],
  [R.RETURNED, R.DISPUTED, ['RENTER', 'OWNER']],
  [R.DISPUTED, R.COMPLETED, ['ADMIN']],
];

describe('the transition table', () => {
  it('has an entry for every status', () => {
    expect(Object.keys(TRANSITIONS).sort()).toEqual([...ALL_STATUSES].sort());
  });

  it.each([R.REJECTED, R.EXPIRED, R.CANCELLED, R.COMPLETED])(
    '%s is an end state with no way out',
    (status) => {
      expect(isTerminal(status)).toBe(true);
      expect(Object.keys(TRANSITIONS[status])).toEqual([]);
    },
  );

  it.each([R.REQUESTED, R.ACCEPTED, R.ACTIVE, R.RETURNED, R.DISPUTED])(
    '%s is not an end state',
    (status) => {
      expect(isTerminal(status)).toBe(false);
    },
  );

  it('never allows a status to move to itself', () => {
    for (const status of ALL_STATUSES) {
      expect(TRANSITIONS[status][status]).toBeUndefined();
    }
  });

  it('gives every move at least one actor and no duplicates', () => {
    for (const from of ALL_STATUSES) {
      for (const [, actors] of Object.entries(TRANSITIONS[from])) {
        const list = actors ?? [];
        expect(list.length).toBeGreaterThan(0);
        expect(new Set(list).size).toBe(list.length);
      }
    }
  });

  it('lets every status be reached from REQUESTED', () => {
    const seen = new Set<string>([R.REQUESTED]);
    const queue: RentalStatus[] = [R.REQUESTED];
    while (queue.length > 0) {
      const current = queue.shift() as RentalStatus;
      for (const next of Object.keys(TRANSITIONS[current]) as RentalStatus[]) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    expect(seen.size).toBe(ALL_STATUSES.length);
  });

  it('never moves back to REQUESTED', () => {
    for (const status of ALL_STATUSES) {
      expect(TRANSITIONS[status][R.REQUESTED]).toBeUndefined();
    }
  });

  it('follows the main path REQUESTED, ACCEPTED, ACTIVE, RETURNED, COMPLETED', () => {
    const path: [RentalStatus, RentalStatus, RentalActor][] = [
      [R.REQUESTED, R.ACCEPTED, 'OWNER'],
      [R.ACCEPTED, R.ACTIVE, 'OWNER'],
      [R.ACTIVE, R.RETURNED, 'RENTER'],
      [R.RETURNED, R.COMPLETED, 'OWNER'],
    ];
    for (const [from, to, actor] of path) {
      expect(checkTransition(from, to, actor)).toEqual({ ok: true });
    }
  });
});

describe('checkTransition: every allowed move', () => {
  it.each(EDGES)('%s -> %s is allowed for exactly %j', (from, to, actors) => {
    for (const actor of ALL_ACTORS) {
      expect(checkTransition(from, to, actor).ok).toBe(actors.includes(actor));
    }
  });
});

describe('checkTransition: everything else', () => {
  it('rejects every from/to pair that is not in the list, for every actor', () => {
    const listed = new Set(EDGES.map(([from, to]) => `${from}>${to}`));
    for (const from of ALL_STATUSES) {
      for (const to of ALL_STATUSES) {
        if (listed.has(`${from}>${to}`)) continue;
        for (const actor of ALL_ACTORS) {
          expect(checkTransition(from, to, actor).ok).toBe(false);
        }
      }
    }
  });

  it('accepts a valid move', () => {
    expect(checkTransition(R.REQUESTED, R.ACCEPTED, 'OWNER')).toEqual({ ok: true });
  });

  it('says WRONG_ACTOR when the move exists but not for this actor', () => {
    expect(checkTransition(R.REQUESTED, R.ACCEPTED, 'RENTER')).toEqual({
      ok: false,
      reason: 'WRONG_ACTOR',
    });
    // Staff has no shortcut around the owner's decision.
    expect(checkTransition(R.REQUESTED, R.ACCEPTED, 'ADMIN')).toEqual({
      ok: false,
      reason: 'WRONG_ACTOR',
    });
  });

  it('says NOT_ALLOWED when there is no such move', () => {
    expect(checkTransition(R.ACCEPTED, R.COMPLETED, 'OWNER')).toEqual({
      ok: false,
      reason: 'NOT_ALLOWED',
    });
  });

  it('does not let an admin revive an end state', () => {
    expect(checkTransition(R.CANCELLED, R.ACCEPTED, 'ADMIN')).toEqual({
      ok: false,
      reason: 'NOT_ALLOWED',
    });
    expect(checkTransition(R.COMPLETED, R.DISPUTED, 'ADMIN')).toEqual({
      ok: false,
      reason: 'NOT_ALLOWED',
    });
  });

  it('says NOT_ALLOWED for a move to the same status (a double tap)', () => {
    expect(checkTransition(R.ACCEPTED, R.ACCEPTED, 'OWNER')).toEqual({
      ok: false,
      reason: 'NOT_ALLOWED',
    });
  });
});

describe('nextStatuses', () => {
  it('lists what the owner can do with a new request', () => {
    expect(nextStatuses(R.REQUESTED, 'OWNER')).toEqual([R.ACCEPTED, R.REJECTED]);
  });

  it('lets the renter only withdraw a new request', () => {
    expect(nextStatuses(R.REQUESTED, 'RENTER')).toEqual([R.CANCELLED]);
  });

  it('gives nothing from an end state, even to an admin', () => {
    expect(nextStatuses(R.COMPLETED, 'ADMIN')).toEqual([]);
  });

  it('gives an owner nothing in a dispute (only an admin decides)', () => {
    expect(nextStatuses(R.DISPUTED, 'OWNER')).toEqual([]);
  });
});

describe('actorFor', () => {
  const rental = { renterId: 'renter-1', ownerId: 'owner-1' };

  it('recognises the renter', () => {
    expect(actorFor(rental, { userId: 'renter-1', isAdmin: false })).toBe('RENTER');
  });

  it('recognises the owner', () => {
    expect(actorFor(rental, { userId: 'owner-1', isAdmin: false })).toBe('OWNER');
  });

  it('treats an admin who is not a party as ADMIN', () => {
    expect(actorFor(rental, { userId: 'admin-1', isAdmin: true })).toBe('ADMIN');
  });

  it('keeps an admin who is the renter as RENTER, with no staff powers', () => {
    expect(actorFor(rental, { userId: 'renter-1', isAdmin: true })).toBe('RENTER');
  });

  it('keeps an admin who is the owner as OWNER, with no staff powers', () => {
    expect(actorFor(rental, { userId: 'owner-1', isAdmin: true })).toBe('OWNER');
  });

  it('gives a stranger no actor at all', () => {
    expect(actorFor(rental, { userId: 'someone-else', isAdmin: false })).toBeNull();
  });
});