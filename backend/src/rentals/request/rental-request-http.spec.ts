import { describe, expect, it } from 'vitest';
import { Rental, RentalStatus } from '../entities/rental.entity.js';
import type { RentQuote } from '../pricing/rent-pricing.js';
import { RentalRequestError, type RentalRequestErrorCode } from './rental-request.js';
import { toHttpException, toRentalRequestResponse } from './rental-request-http.js';

describe('toHttpException', () => {
  it.each([
    ['INVALID_DATES', 400],
    ['START_IN_PAST', 400],
    ['TOO_SHORT', 400],
    ['TOO_LONG', 400],
    ['ITEM_NOT_RENTABLE', 409],
    ['OWN_ITEM', 403],
    ['TRUST_TOO_LOW', 403],
  ] as [RentalRequestErrorCode, number][])('turns %s into HTTP %i', (code, status) => {
    const exception = toHttpException(new RentalRequestError(code, 'a message'));
    expect(exception.getStatus()).toBe(status);
    expect(exception.getResponse()).toMatchObject({ statusCode: status, code });
  });

  it('gives the body a message for people and a code for the frontend', () => {
    const exception = toHttpException(
      new RentalRequestError('TOO_LONG', 'The longest rental for this item is 7 days'),
    );
    expect(exception.getResponse()).toEqual({
      statusCode: 400,
      error: 'Bad Request',
      message: 'The longest rental for this item is 7 days',
      code: 'TOO_LONG',
    });
  });
});

describe('toRentalRequestResponse', () => {
  const rental = Object.assign(new Rental(), {
    id: 'rental-1',
    itemId: 'item-1',
    renterId: 'renter-1',
    ownerId: 'owner-1',
    status: RentalStatus.REQUESTED,
    startAt: new Date('2026-12-21T10:00:00Z'),
    endAt: new Date('2026-12-21T15:00:00Z'),
    dailyRate: '1000.00',
    rentTotal: '750.00',
    deposit: '5000.00',
    respondBy: new Date('2026-12-21T04:00:00Z'),
    rules: { cancel_policy: 'MODERATE', late_fee_rule: { secret: 'internal' } },
    createdAt: new Date('2026-12-20T04:00:00Z'),
  });
  const quote: RentQuote = {
    hours: 5,
    fullDays: 0,
    extraHours: 5,
    basis: 'DAILY_AND_HOURLY',
    daysCharge: '0.00',
    extraCharge: '750.00',
    total: '750.00',
    dailyRate: '1000.00',
  };

  it('returns the price, the deadline and the price breakdown', () => {
    expect(toRentalRequestResponse(rental, quote)).toEqual({
      id: 'rental-1',
      itemId: 'item-1',
      status: 'REQUESTED',
      startAt: rental.startAt,
      endAt: rental.endAt,
      dailyRate: '1000.00',
      rentTotal: '750.00',
      deposit: '5000.00',
      respondBy: rental.respondBy,
      cancelPolicy: 'MODERATE',
      pricing: {
        hours: 5,
        basis: 'DAILY_AND_HOURLY',
        fullDays: 0,
        extraHours: 5,
        daysCharge: '0.00',
        extraCharge: '750.00',
      },
    });
  });

  it('never includes the owner, the renter id, the rules or the row timestamps', () => {
    const body = toRentalRequestResponse(rental, quote) as Record<string, unknown>;
    for (const field of ['ownerId', 'renterId', 'rules', 'createdAt', 'updatedAt']) {
      expect(body).not.toHaveProperty(field);
    }
  });
});