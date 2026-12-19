import { RentalStatus } from '../entities/rental.entity.js';
import { quoteCancellationFee } from '../fees/cancellation.js';
import { parseCancelPolicy } from '../fees/fee-rules.js';
import { toMinor } from '../pricing/money.js';
import type { RentalActor } from './rental-state/rental-state.js';



export interface CancellationPlanInput {
  rental: {
    status: RentalStatus;
    startAt: Date;
    dailyRate: string;
    rentTotal: string;
    rules: Record<string, unknown>;
  };
  actor: Exclude<RentalActor, 'SYSTEM'>;
  now: Date;
}

export interface CancellationPlan {
  fee: string; // "0.00" when nothing is owed
  chargesFee: boolean; // true: a CANCEL_FEE charge (renter owes the owner) must be saved
  strike: boolean; // true: the owner gets a cancel strike
  hoursBeforeStart: number | null; // set only when the policy was used
}

const FREE: CancellationPlan = { fee: '0.00', chargesFee: false, strike: false, hoursBeforeStart: null };




// What a cancellation costs and who pays for it. The caller has already checked that this
// actor may cancel this rental (see decideTransition).
//  - The owner cancels: free, but it counts as a strike against the owner.
//  - An admin cancels: free. Money questions are an admin's to decide, through disputes.
//  - The renter cancels a request nobody accepted yet: free, nothing was agreed.
//  - The renter cancels an accepted rental: the policy copied into the rental decides the fee.
export function planCancellation(input: CancellationPlanInput): CancellationPlan {
  const { rental, actor, now } = input;

  if (actor === 'OWNER') return { ...FREE, strike: true };
  if (actor === 'ADMIN' || rental.status !== RentalStatus.ACCEPTED) return { ...FREE };

  const policy = parseCancelPolicy(rental.rules.cancel_policy_rule, 'cancel policy saved in the rental');
  const quote = quoteCancellationFee(policy, {
    startAt: rental.startAt,
    cancelledAt: now,
    dailyRate: rental.dailyRate,
    rentTotal: rental.rentTotal,
  });
  return {
    fee: quote.fee,
    chargesFee: toMinor(quote.fee) > 0,
    strike: false,
    hoursBeforeStart: quote.hoursBeforeStart,
  };
}