import { RentalStatus } from '../entities/rental.entity.js';
import { actorFor, checkTransition, type RentalActor } from './rental-state/rental-state.js';

export type TransitionErrorCode = 'NOT_PARTY' | 'NOT_ALLOWED' | 'WRONG_ACTOR' | 'REQUEST_EXPIRED';

// Why a status change is refused. The service turns the code into an HTTP answer.
export class TransitionError extends Error {
  constructor(
    readonly code: TransitionErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'TransitionError';
  }
}

export interface TransitionInput {
  rental: { status: RentalStatus; renterId: string; ownerId: string; respondBy: Date };
  user: { userId: string; isAdmin: boolean };
  to: RentalStatus;
  now: Date;
}

export interface TransitionDecision {
  actor: Exclude<RentalActor, 'SYSTEM'>;
  from: RentalStatus;
}

// Decides if this user may move this rental to the new status right now. It only looks at the
// rental row it is given. Checks that need the database (calendar, item) are done by the service.
export function decideTransition(input: TransitionInput): TransitionDecision {
  const { rental, user, to, now } = input;

  // Someone who is not part of the rental must not even learn that it exists.
  const actor = actorFor(rental, user);
  if (actor === null) throw new TransitionError('NOT_PARTY', 'Rental not found');

  const check = checkTransition(rental.status, to, actor);
  if (!check.ok) {
    if (check.reason === 'WRONG_ACTOR') {
      throw new TransitionError('WRONG_ACTOR', 'You cannot do this on this rental');
    }
    throw new TransitionError('NOT_ALLOWED', `A ${rental.status} rental cannot become ${to}`);
  }

  // An owner may still say no after the deadline, but may not say yes.
  if (to === RentalStatus.ACCEPTED && now.getTime() > rental.respondBy.getTime()) {
    throw new TransitionError('REQUEST_EXPIRED', 'The time to answer this request has passed');
  }

  return { actor, from: rental.status };
}