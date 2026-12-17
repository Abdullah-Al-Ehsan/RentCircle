
import { HttpException, HttpStatus } from '@nestjs/common';
import type { Rental } from '../entities/rental.entity.js';
import type { RentQuote } from '../pricing/rent-pricing.js';
import type { RentalRequestError, RentalRequestErrorCode } from './rental-request.js';

const BAD_REQUEST = { status: HttpStatus.BAD_REQUEST, error: 'Bad Request' };
const FORBIDDEN = { status: HttpStatus.FORBIDDEN, error: 'Forbidden' };
const CONFLICT = { status: HttpStatus.CONFLICT, error: 'Conflict' };

// Which HTTP status each reason for refusing a request gets.
const MAPPING: Record<RentalRequestErrorCode, { status: HttpStatus; error: string }> = {
  INVALID_DATES: BAD_REQUEST,
  START_IN_PAST: BAD_REQUEST,
  TOO_SHORT: BAD_REQUEST,
  TOO_LONG: BAD_REQUEST,
  ITEM_NOT_RENTABLE: CONFLICT,
  OWN_ITEM: FORBIDDEN,
  TRUST_TOO_LOW: FORBIDDEN,
};

// The same body shape as the other guarded errors: a message for people, a code for the frontend.
export function toHttpException(error: RentalRequestError): HttpException {
  const { status, error: name } = MAPPING[error.code];
  return new HttpException(
    { statusCode: status, error: name, message: error.message, code: error.code },
    status,
  );
}

// What the renter gets back. Built field by field, so the owner's id, the rules and the
// timestamps of the row never leak by accident.
export function toRentalRequestResponse(rental: Rental, quote: RentQuote) {
  return {
    id: rental.id,
    itemId: rental.itemId,
    status: rental.status,
    startAt: rental.startAt,
    endAt: rental.endAt,
    dailyRate: rental.dailyRate,
    rentTotal: rental.rentTotal,
    deposit: rental.deposit,
    respondBy: rental.respondBy,
    cancelPolicy: String(rental.rules.cancel_policy),
    pricing: {
      hours: quote.hours,
      basis: quote.basis,
      fullDays: quote.fullDays,
      extraHours: quote.extraHours,
      daysCharge: quote.daysCharge,
      extraCharge: quote.extraCharge,
    },
  };
}