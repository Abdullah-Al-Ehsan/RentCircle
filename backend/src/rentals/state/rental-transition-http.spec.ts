import { describe, expect, it } from 'vitest';
import { Rental, RentalStatus } from '../entities/rental.entity.js';
import { TransitionError } from './rental-transition.js';
import {
  conflict,
  toRentalView,
  toTransitionHttpException,
} from './rental-transition-http.js';

describe('toTransitionHttpException', () => {
  it('answers 404 with the same body as a rental that does not exist', () => {
    const exception = toTransitionHttpException(new TransitionError('NOT_PARTY', 'Rental not found'));
    expect(exception.getStatus()).toBe(404);
    expect(exception.getResponse()).toEqual({
      message: 'Rental not found',
      error: 'Not Found',
      statusCode: 404,
    });
  });

  it('answers 403 with a code when the actor is wrong', () => {
    const exception = toTransitionHttpException(
      new TransitionError('WRONG_ACTOR', 'You cannot do this on this rental'),
    );
    expect(exception.getStatus()).toBe(403);
    expect(exception.getResponse()).toEqual({
      statusCode: 403,
      error: 'Forbidden',
      message: 'You cannot do this on this rental',
      code: 'WRONG_ACTOR',
    });
  });

  it('answers 409 INVALID_TRANSITION when the move does not exist', () => {
    const exception = toTransitionHttpException(
      new TransitionError('NOT_ALLOWED', 'A ACCEPTED rental cannot become ACCEPTED'),
    );
    expect(exception.getStatus()).toBe(409);
    expect(exception.getResponse()).toMatchObject({ code: 'INVALID_TRANSITION' });
  });

  it('answers 409 REQUEST_EXPIRED when the deadline has passed', () => {
    const exception = toTransitionHttpException(
      new TransitionError('REQUEST_EXPIRED', 'The time to answer this request has passed'),
    );
    expect(exception.getStatus()).toBe(409);
    expect(exception.getResponse()).toMatchObject({ code: 'REQUEST_EXPIRED' });
  });
});

describe('conflict', () => {
  it('builds a 409 with a message and a code', () => {
    const exception = conflict('ITEM_STILL_OUT', 'The item has not been returned yet');
    expect(exception.getStatus()).toBe(409);
    expect(exception.getResponse()).toEqual({
      statusCode: 409,
      error: 'Conflict',
      message: 'The item has not been returned yet',
      code: 'ITEM_STILL_OUT',
    });
  });
});

describe('toRentalView', () => {
  const rental = Object.assign(new Rental(), {
    id: 'rental-1',
    itemId: 'item-1',
    renterId: 'renter-1',
    ownerId: 'owner-1',
    status: RentalStatus.REJECTED,
    startAt: new Date('2026-12-21T10:00:00Z'),
    endAt: new Date('2026-12-21T15:00:00Z'),
    dailyRate: '1000.00',
    rentTotal: '750.00',
    deposit: '5000.00',
    respondBy: new Date('2026-12-21T04:00:00Z'),
    closeReason: 'Not available that week',
    closedBy: 'owner-1',
    rules: { cancel_policy: 'MODERATE' },
  });

  it('returns the status, the times, the money and the reason', () => {
    expect(toRentalView(rental)).toEqual({
      id: 'rental-1',
      itemId: 'item-1',
      status: 'REJECTED',
      startAt: rental.startAt,
      endAt: rental.endAt,
      dailyRate: '1000.00',
      rentTotal: '750.00',
      deposit: '5000.00',
      respondBy: rental.respondBy,
      closeReason: 'Not available that week',
    });
  });

  it('never includes the party ids, who closed it, or the rules', () => {
    const view = toRentalView(rental) as Record<string, unknown>;
    for (const field of ['renterId', 'ownerId', 'closedBy', 'rules']) {
      expect(view).not.toHaveProperty(field);
    }
  });
});