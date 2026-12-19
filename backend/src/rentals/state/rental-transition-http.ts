import { ConflictException, HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import type { Rental } from '../entities/rental.entity.js';
import type { TransitionError } from './rental-transition.js';

// A 409 with the same body shape as the other guarded errors: a message and a code.
export function conflict(code: string, message: string): ConflictException {
  return new ConflictException({ statusCode: 409, error: 'Conflict', message, code });
}

export function toTransitionHttpException(error: TransitionError): HttpException {
  switch (error.code) {
    case 'NOT_PARTY':
      // The same answer as a rental that does not exist.
      return new NotFoundException('Rental not found');
    case 'WRONG_ACTOR':
      return new HttpException(
        {
          statusCode: HttpStatus.FORBIDDEN,
          error: 'Forbidden',
          message: error.message,
          code: 'WRONG_ACTOR',
        },
        HttpStatus.FORBIDDEN,
      );
    case 'NOT_ALLOWED':
      return conflict('INVALID_TRANSITION', error.message);
    case 'REQUEST_EXPIRED':
      return conflict('REQUEST_EXPIRED', error.message);
  }
}

// What the parties get back after a status change. Built field by field, like the request answer.
export function toRentalView(rental: Rental) {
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
    closeReason: rental.closeReason,
  };
}