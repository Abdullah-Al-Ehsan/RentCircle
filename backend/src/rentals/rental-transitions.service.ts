import { Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, QueryFailedError, type EntityManager } from 'typeorm';
import { AuditService } from '../audit/audit/audit.service.js';
import type { AuthUser } from '../auth/decorators/current-user.decorator.js';
import { Item, ItemStatus } from '../items/entities/item.entity.js';
import { User, UserRole } from '../users/entities/user.entity.js';
import { AvailabilityService } from './availability.service.js';
import { Charge, ChargeKind, ChargeStatus } from './entities/charge.entity.js';
import { Rental, RentalStatus } from './entities/rental.entity.js';
import { planCancellation, type CancellationPlan } from './state/plan-cancellation.js';
import {
  decideTransition,
  TransitionError,
  type TransitionDecision,
} from './state/rental-transition.js';
import {
  conflict,
  toRentalView,
  toTransitionHttpException,
} from './state/rental-transition-http.js';

export interface TransitionContext {
  ip?: string | null;
  now?: Date; // only tests set this
}

// Postgres says 23P01 when the exclusion constraint (no double booking) refuses a row.
function isExclusionViolation(error: unknown): boolean {
  return (
    error instanceof QueryFailedError &&
    (error.driverError as { code?: string } | undefined)?.code === '23P01'
  );
}

const notAvailable = () =>
  conflict('ITEM_NOT_AVAILABLE', 'The item is not available for these dates');

// Every change of a rental's status goes through here: lock the row, ask the state machine,
// check what needs the database, update, and write the audit line, all in one transaction.
@Injectable()
export class RentalTransitionsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly availability: AvailabilityService,
    private readonly audit: AuditService,
  ) {}

  async accept(user: AuthUser, rentalId: string, context: TransitionContext = {}) {
    const { rental } = await this.transition(user, rentalId, RentalStatus.ACCEPTED, context);
    return toRentalView(rental);
  }

  async reject(
    user: AuthUser,
    rentalId: string,
    reason: string | undefined,
    context: TransitionContext = {},
  ) {
    const { rental } = await this.transition(user, rentalId, RentalStatus.REJECTED, context, reason);
    return toRentalView(rental);
  }

  async cancel(
    user: AuthUser,
    rentalId: string,
    reason: string | undefined,
    context: TransitionContext = {},
  ) {
    const { rental, cancellation } = await this.transition(
      user,
      rentalId,
      RentalStatus.CANCELLED,
      context,
      reason,
    );
    return { ...toRentalView(rental), cancellationFee: cancellation?.fee ?? '0.00' };
  }

  // What cancelling would cost right now, before anyone confirms. It changes nothing.
  async quoteCancellation(user: AuthUser, rentalId: string, context: TransitionContext = {}) {
    const now = context.now ?? new Date();
    const rental = await this.dataSource.manager.findOneBy(Rental, { id: rentalId });
    if (!rental) throw new NotFoundException('Rental not found');

    const decision = this.decide(rental, user, RentalStatus.CANCELLED, now);
    const plan = planCancellation({ rental, actor: decision.actor, now });
    // Whole hundredths of an hour are plenty for a screen.
    const hoursBeforeStart =
      plan.hoursBeforeStart === null ? null : Math.round(plan.hoursBeforeStart * 100) / 100;
    return { fee: plan.fee, strike: plan.strike, hoursBeforeStart };
  }

  // Asks the state machine, and turns a refusal into the HTTP answer.
  private decide(
    rental: Rental,
    user: AuthUser,
    to: RentalStatus,
    now: Date,
  ): TransitionDecision {
    try {
      return decideTransition({
        rental,
        user: { userId: user.id, isAdmin: user.role === UserRole.ADMIN },
        to,
        now,
      });
    } catch (error) {
      if (error instanceof TransitionError) throw toTransitionHttpException(error);
      throw error;
    }
  }

  private async transition(
    user: AuthUser,
    rentalId: string,
    to: RentalStatus,
    context: TransitionContext,
    reason?: string,
  ): Promise<{ rental: Rental; cancellation: CancellationPlan | null }> {
    const now = context.now ?? new Date();

    return this.dataSource.transaction(async (manager) => {
      // The lock makes two people acting on the same rental at the same moment take turns.
      const current = await manager.findOne(Rental, {
        where: { id: rentalId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!current) throw new NotFoundException('Rental not found');

      const decision = this.decide(current, user, to, now);

      if (to === RentalStatus.ACCEPTED) await this.assertCanAccept(manager, current, now);
      const cancellation =
        to === RentalStatus.CANCELLED
          ? planCancellation({ rental: current, actor: decision.actor, now })
          : null;

      const closing = to === RentalStatus.REJECTED || to === RentalStatus.CANCELLED;
      const changes = closing
        ? { status: to, closedBy: user.id, closeReason: reason ?? null }
        : { status: to };
      try {
        await manager.update(Rental, { id: current.id }, changes);
      } catch (error) {
        // Two owners accepted overlapping requests at the same moment: the database lets one win.
        if (isExclusionViolation(error)) throw notAvailable();
        throw error;
      }

      if (cancellation?.chargesFee) {
        // The renter owes the owner, in cash. The system only records it.
        await manager.save(
          Charge,
          manager.create(Charge, {
            rentalId: current.id,
            kind: ChargeKind.CANCEL_FEE,
            amount: cancellation.fee,
            payerId: current.renterId,
            payeeId: current.ownerId,
            status: ChargeStatus.OWED,
          }),
        );
      }
      if (cancellation?.strike) {
        await manager.increment(User, { id: current.ownerId }, 'cancelStrikes', 1);
      }

      await this.audit.record(manager, {
        actorType: decision.actor,
        actorId: user.id,
        action: 'rental.status_changed',
        entity: 'rental',
        entityId: current.id,
        meta: {
          from: decision.from,
          to,
          ...(reason ? { reason } : {}),
          ...(cancellation?.chargesFee ? { cancellationFee: cancellation.fee } : {}),
          ...(cancellation?.strike ? { strike: true } : {}),
        },
        ip: context.ip,
      });

      return { rental: Object.assign(current, changes), cancellation };
    });
  }

  // What the database cannot see by itself, checked just before a request becomes a booking.
  private async assertCanAccept(manager: EntityManager, rental: Rental, now: Date): Promise<void> {
    const item = await manager.findOneBy(Item, { id: rental.itemId });
    if (!item || item.status !== ItemStatus.ACTIVE) {
      throw conflict('ITEM_NOT_RENTABLE', 'This item cannot be rented right now');
    }
    if (await this.availability.findOverdueRental(rental.itemId, now)) {
      throw conflict('ITEM_STILL_OUT', 'The item has not been returned yet');
    }
    const { available } = await this.availability.checkAvailability(
      rental.itemId,
      rental.startAt,
      rental.endAt,
    );
    if (!available) throw notAvailable();
  }
}