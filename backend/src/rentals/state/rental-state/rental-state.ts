import { RentalStatus } from '../../entities/rental.entity.js';

// Who is acting on a rental.
// RENTER and OWNER are the two parties of this one rental.
// ADMIN is staff who is NOT a party. SYSTEM is the scheduler (cron jobs).
export type RentalActor = 'RENTER' | 'OWNER' | 'ADMIN' | 'SYSTEM';

type TransitionTable = Record<
  RentalStatus,
  Partial<Record<RentalStatus, readonly RentalActor[]>>
>;

// TRANSITIONS[from][to] = who may make that move. A missing entry means the move is not allowed.
export const TRANSITIONS: TransitionTable = {
  [RentalStatus.REQUESTED]: {
    [RentalStatus.ACCEPTED]: ['OWNER'],
    [RentalStatus.REJECTED]: ['OWNER'],
    [RentalStatus.EXPIRED]: ['SYSTEM'],
    [RentalStatus.CANCELLED]: ['RENTER', 'ADMIN'],
  },
  [RentalStatus.ACCEPTED]: {
    [RentalStatus.ACTIVE]: ['RENTER', 'OWNER'],
    [RentalStatus.CANCELLED]: ['RENTER', 'OWNER', 'ADMIN'],
  },
  [RentalStatus.ACTIVE]: {
    [RentalStatus.RETURNED]: ['RENTER', 'OWNER'],
    [RentalStatus.DISPUTED]: ['RENTER', 'OWNER'],
  },
  [RentalStatus.RETURNED]: {
    [RentalStatus.COMPLETED]: ['RENTER', 'OWNER', 'SYSTEM'],
    [RentalStatus.DISPUTED]: ['RENTER', 'OWNER'],
  },
  [RentalStatus.DISPUTED]: {
    [RentalStatus.COMPLETED]: ['ADMIN'],
  },
  // End states: nothing leaves them.
  [RentalStatus.REJECTED]: {},
  [RentalStatus.EXPIRED]: {},
  [RentalStatus.CANCELLED]: {},
  [RentalStatus.COMPLETED]: {},
};

export type TransitionCheck =
  | { ok: true }
  // NOT_ALLOWED: no such move from this status (later mapped to 409).
  // WRONG_ACTOR: the move exists but not for this actor (later mapped to 403).
  | { ok: false; reason: 'NOT_ALLOWED' | 'WRONG_ACTOR' };

export function checkTransition(
  from: RentalStatus,
  to: RentalStatus,
  actor: RentalActor,
): TransitionCheck {
  const actors = TRANSITIONS[from][to];
  if (!actors) return { ok: false, reason: 'NOT_ALLOWED' };
  if (!actors.includes(actor)) return { ok: false, reason: 'WRONG_ACTOR' };
  return { ok: true };
}

// The statuses this actor may move the rental to from `from`, in enum order.
export function nextStatuses(from: RentalStatus, actor: RentalActor): RentalStatus[] {
  return Object.values(RentalStatus).filter((to) => TRANSITIONS[from][to]?.includes(actor));
}

export function isTerminal(status: RentalStatus): boolean {
  return Object.keys(TRANSITIONS[status]).length === 0;
}

// Turns a logged-in user into the actor for ONE rental. SYSTEM is never returned here,
// because it only comes from the scheduler, never from a request.
// A party always acts as a party, even an admin: nobody gets staff powers on their own rental.
export function actorFor(
  rental: { renterId: string; ownerId: string },
  user: { userId: string; isAdmin: boolean },
): Exclude<RentalActor, 'SYSTEM'> | null {
  if (user.userId === rental.renterId) return 'RENTER';
  if (user.userId === rental.ownerId) return 'OWNER';
  if (user.isAdmin) return 'ADMIN';
  return null;
}