import { describe, expect, it, vi } from 'vitest';
import type { BlockedDate } from '../items/entities/blocked-date.entity.js';
import { AvailabilityService } from './availability.service.js';
import type { Rental } from './entities/rental.entity.js';

const at = (iso: string) => new Date(iso);
const START = at('2026-12-20T10:00:00Z');
const END = at('2026-12-22T10:00:00Z');

type FindOptions = { where: Record<string, unknown>; order?: Record<string, unknown> };

function makeService(rentals: Partial<Rental>[] = [], blocked: Partial<BlockedDate>[] = []) {
  const rentalRepo = {
    find: vi.fn((_options: FindOptions) => Promise.resolve(rentals)),
    findOne: vi.fn((_options: FindOptions) => Promise.resolve(null)),
  };
  const blockedRepo = { find: vi.fn((_options: FindOptions) => Promise.resolve(blocked)) };
  const service = new AvailabilityService(rentalRepo as never, blockedRepo as never);
  return { service, rentalRepo, blockedRepo };
}

const rental = (id: string, start: string, end: string): Partial<Rental> => ({
  id,
  startAt: at(start),
  endAt: at(end),
});
const block = (id: string, start: string, end: string): Partial<BlockedDate> => ({
  id,
  startAt: at(start),
  endAt: at(end),
});

describe('AvailabilityService', () => {
  it('says the item is available when nothing is in the way', async () => {
    const { service } = makeService();

    await expect(service.checkAvailability('i1', START, END)).resolves.toEqual({
      available: true,
      conflicts: [],
    });
  });

  it('lists rentals and blocked dates together, sorted by start', async () => {
    const { service } = makeService(
      [rental('r2', '2026-12-23T10:00:00Z', '2026-12-24T10:00:00Z'), rental('r1', '2026-12-20T10:00:00Z', '2026-12-22T10:00:00Z')],
      [block('b1', '2026-12-22T10:00:00Z', '2026-12-23T10:00:00Z')],
    );

    const result = await service.checkAvailability('i1', at('2026-12-19T10:00:00Z'), at('2026-12-25T10:00:00Z'));

    expect(result.available).toBe(false);
    expect(result.conflicts.map((c) => [c.type, c.id])).toEqual([
      ['RENTAL', 'r1'],
      ['BLOCKED_DATE', 'b1'],
      ['RENTAL', 'r2'],
    ]);
  });

  it('gives the calendar view only a kind and the dates, no ids', async () => {
    const { service } = makeService(
      [rental('r1', '2026-12-20T10:00:00Z', '2026-12-22T10:00:00Z')],
      [block('b1', '2026-12-23T10:00:00Z', '2026-12-24T10:00:00Z')],
    );

    const ranges = await service.listUnavailable('i1', START, at('2026-12-30T10:00:00Z'));

    expect(ranges).toEqual([
      { kind: 'BOOKED', startAt: at('2026-12-20T10:00:00Z'), endAt: at('2026-12-22T10:00:00Z') },
      { kind: 'BLOCKED', startAt: at('2026-12-23T10:00:00Z'), endAt: at('2026-12-24T10:00:00Z') },
    ]);
  });

  it('rejects an end that is not after the start, or an invalid date, without asking the database', async () => {
    const { service, rentalRepo, blockedRepo } = makeService();

    for (const [start, end] of [
      [END, START],
      [START, START],
      [START, new Date('nope')],
      [new Date('nope'), END],
    ]) {
      await expect(service.checkAvailability('i1', start, end)).rejects.toThrow(RangeError);
      await expect(service.listUnavailable('i1', start, end)).rejects.toThrow(RangeError);
    }
    expect(rentalRepo.find).not.toHaveBeenCalled();
    expect(blockedRepo.find).not.toHaveBeenCalled();
  });

  it('looks only at ACCEPTED and ACTIVE rentals of that item', async () => {
    const { service, rentalRepo, blockedRepo } = makeService();

    await service.checkAvailability('i1', START, END);

    const rentalWhere = rentalRepo.find.mock.calls[0][0].where;
    expect(rentalWhere.itemId).toBe('i1');
    expect((rentalWhere.status as { value: string[] }).value).toEqual(['ACCEPTED', 'ACTIVE']);
    expect(blockedRepo.find.mock.calls[0][0].where.itemId).toBe('i1');
  });

  it('asks for the oldest ACTIVE rental that ended before now', async () => {
    const { service, rentalRepo } = makeService();
    const now = at('2026-12-22T13:00:00Z');

    await expect(service.findOverdueRental('i1', now)).resolves.toBeNull();

    const options = rentalRepo.findOne.mock.calls[0][0];
    expect(options.where.itemId).toBe('i1');
    expect(options.where.status).toBe('ACTIVE');
    expect((options.where.endAt as { value: Date }).value).toEqual(now);
    expect(options.order).toEqual({ endAt: 'ASC' });
  });

  it('rejects an invalid now', async () => {
    const { service } = makeService();

    await expect(service.findOverdueRental('i1', new Date('nope'))).rejects.toThrow(RangeError);
  });
});