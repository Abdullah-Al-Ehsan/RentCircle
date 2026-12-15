import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, LessThan, MoreThan, Repository } from 'typeorm';
import { BlockedDate } from '../items/entities/blocked-date.entity.js';
import { Rental, RentalStatus } from './entities/rental.entity.js';

// Only these rentals take the item's time (the same set as the rentals_no_overlap constraint).
const BLOCKING_STATUSES = [RentalStatus.ACCEPTED, RentalStatus.ACTIVE];

export type ConflictType = 'RENTAL' | 'BLOCKED_DATE';

// For server-side use. It carries ids, so it must not be sent to the public as it is.
export interface Conflict {
  type: ConflictType;
  id: string;
  startAt: Date;
  endAt: Date;
}

export interface AvailabilityResult {
  available: boolean;
  conflicts: Conflict[];
}

// The public view for a calendar: when the item is out of reach, and nothing else.
export interface UnavailableRange {
  kind: 'BOOKED' | 'BLOCKED';
  startAt: Date;
  endAt: Date;
}

function assertRange(startAt: Date, endAt: Date): void {
  const start = startAt.getTime();
  const end = endAt.getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) throw new RangeError('The dates are not valid');
  if (end <= start) throw new RangeError('The end must be after the start');
}

@Injectable()
export class AvailabilityService {
  constructor(
    @InjectRepository(Rental) private readonly rentals: Repository<Rental>,
    @InjectRepository(BlockedDate) private readonly blockedDates: Repository<BlockedDate>,
  ) {}

  // Can the item be rented for [startAt, endAt)? Lists everything in the way.
  // This gives an early, friendly answer. The database constraint is still the final guard.
  async checkAvailability(itemId: string, startAt: Date, endAt: Date): Promise<AvailabilityResult> {
    const conflicts = await this.findConflicts(itemId, startAt, endAt);
    return { available: conflicts.length === 0, conflicts };
  }

  // What a calendar shows for a window: the booked and blocked ranges that touch it.
  async listUnavailable(itemId: string, from: Date, to: Date): Promise<UnavailableRange[]> {
    const conflicts = await this.findConflicts(itemId, from, to);
    return conflicts.map(({ type, startAt, endAt }) => ({
      kind: type === 'RENTAL' ? 'BOOKED' : 'BLOCKED',
      startAt,
      endAt,
    }));
  }

  // An ACTIVE rental that is past its end time but not returned yet: the item is still out.
  // The database can't see this, so the engine asks before an owner accepts a request.
  async findOverdueRental(itemId: string, now: Date = new Date()): Promise<Rental | null> {
    if (Number.isNaN(now.getTime())) throw new RangeError('now is not a valid date');

    return this.rentals.findOne({
      where: { itemId, status: RentalStatus.ACTIVE, endAt: LessThan(now) },
      order: { endAt: 'ASC' },
    });
  }

  private async findConflicts(itemId: string, startAt: Date, endAt: Date): Promise<Conflict[]> {
    assertRange(startAt, endAt);

    // Half-open ranges [start, end) overlap when each one starts before the other ends.
    // Back-to-back ranges (one ends exactly when the next starts) do not overlap.
    const [rentals, blocked] = await Promise.all([
      this.rentals.find({
        where: {
          itemId,
          status: In(BLOCKING_STATUSES),
          startAt: LessThan(endAt),
          endAt: MoreThan(startAt),
        },
      }),
      this.blockedDates.find({
        where: { itemId, startAt: LessThan(endAt), endAt: MoreThan(startAt) },
      }),
    ]);

    const conflicts: Conflict[] = [
      ...rentals.map((rental) => ({
        type: 'RENTAL' as const,
        id: rental.id,
        startAt: rental.startAt,
        endAt: rental.endAt,
      })),
      ...blocked.map((block) => ({
        type: 'BLOCKED_DATE' as const,
        id: block.id,
        startAt: block.startAt,
        endAt: block.endAt,
      })),
    ];
    return conflicts.sort(
      (a, b) => a.startAt.getTime() - b.startAt.getTime() || a.endAt.getTime() - b.endAt.getTime(),
    );
  }
}