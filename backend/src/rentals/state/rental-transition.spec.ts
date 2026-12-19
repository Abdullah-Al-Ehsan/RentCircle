
import { describe, expect, it } from 'vitest';
import { RentalStatus } from '../entities/rental.entity.js';
import {
  decideTransition,
  TransitionError,
  type TransitionErrorCode,
  type TransitionInput,
} from './rental-transition.js';

const R = RentalStatus;
const NOW = new Date('2026-12-20T04:00:00Z');
const BEFORE_DEADLINE = new Date('2026-12-20T10:00:00Z');
const AFTER_DEADLINE = new Date('2026-12-20T03:00:00Z');

function input(over: {
  status?: RentalStatus;
  respondBy?: Date;
  userId?: string;
  isAdmin?: boolean;
  to?: RentalStatus;
  now?: Date;
}): TransitionInput {
  return {
    rental: {
      status: over.status ?? R.REQUESTED,
      renterId: 'renter-1',
      ownerId: 'owner-1',
      respondBy: over.respondBy ?? BEFORE_DEADLINE,
    },
    user: { userId: over.userId ?? 'owner-1', isAdmin: over.isAdmin ?? false },
    to: over.to ?? R.ACCEPTED,
    now: over.now ?? NOW,
  };
}

// The error code of a refused change, or null if it was allowed.
function codeOf(over: Parameters<typeof input>[0]): TransitionErrorCode | null {
  try {
    decideTransition(input(over));
  } catch (error) {
    if (error instanceof TransitionError) return error.code;
    throw error;
  }
  return null;
}

describe('decideTransition: the owner answers a request', () => {
  it('lets the owner accept, and names the actor and the old status', () => {
    expect(decideTransition(input({}))).toEqual({ actor: 'OWNER', from: R.REQUESTED });
  });

  it('lets the owner reject', () => {
    expect(decideTransition(input({ to: R.REJECTED }))).toEqual({
      actor: 'OWNER',
      from: R.REQUESTED,
    });
  });

  it('lets the owner accept exactly at the deadline', () => {
    expect(codeOf({ respondBy: NOW })).toBeNull();
  });

  it('refuses an accept after the deadline', () => {
    expect(codeOf({ respondBy: AFTER_DEADLINE })).toBe('REQUEST_EXPIRED');
  });

  it('still lets the owner reject after the deadline', () => {
    expect(codeOf({ respondBy: AFTER_DEADLINE, to: R.REJECTED })).toBeNull();
  });

  it('treats an admin who owns the item as the owner', () => {
    expect(decideTransition(input({ isAdmin: true })).actor).toBe('OWNER');
  });
});

describe('decideTransition: who is refused', () => {
  it('hides the rental from someone who is not part of it', () => {
    expect(codeOf({ userId: 'stranger' })).toBe('NOT_PARTY');
  });

  it('treats an admin who is not part of the rental as ADMIN, who may not accept', () => {
    expect(codeOf({ userId: 'admin-1', isAdmin: true })).toBe('WRONG_ACTOR');
  });

  it('refuses the renter accepting their own request', () => {
    expect(codeOf({ userId: 'renter-1' })).toBe('WRONG_ACTOR');
  });

  it('refuses the renter rejecting a request', () => {
    expect(codeOf({ userId: 'renter-1', to: R.REJECTED })).toBe('WRONG_ACTOR');
  });
});

describe('decideTransition: moves that do not exist', () => {
  it.each([
    R.ACCEPTED,
    R.ACTIVE,
    R.RETURNED,
    R.COMPLETED,
    R.REJECTED,
    R.EXPIRED,
    R.CANCELLED,
    R.DISPUTED,
  ])('refuses accepting a rental that is already %s', (status) => {
    expect(codeOf({ status })).toBe('NOT_ALLOWED');
  });

  it.each([R.ACCEPTED, R.COMPLETED])('refuses rejecting a rental that is %s', (status) => {
    expect(codeOf({ status, to: R.REJECTED })).toBe('NOT_ALLOWED');
  });

  it('says what the move was in the message', () => {
    expect(() => decideTransition(input({ status: R.ACCEPTED }))).toThrow(
      'A ACCEPTED rental cannot become ACCEPTED',
    );
  });
});