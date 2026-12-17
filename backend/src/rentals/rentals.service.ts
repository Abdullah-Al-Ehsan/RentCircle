
import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit/audit.service.js';
import { Category } from '../categories/entities/category.entity.js';
import { Item } from '../items/entities/item.entity.js';
import { SettingsService } from '../settings/settings.service.js';
import { UsersService } from '../users/users.service.js';
import { AvailabilityService } from './availability.service.js';
import type { CreateRentalDto } from './dto/create-rental.dto.js';
import { Rental, RentalStatus } from './entities/rental.entity.js';
import { cancelPolicySettingKey } from './fees/fee-rules.js';
import { parseInstant } from './request/parse-instant.js';
import { planRentalRequest, RentalRequestError } from './request/rental-request.js';
import { toHttpException, toRentalRequestResponse } from './request/rental-request-http.js';
import type { RentalRequestPlan } from './request/rental-request.js';

export interface RequestContext {
  ip?: string | null;
  now?: Date; // only tests set this
}

function setting(all: Record<string, unknown>, key: string): unknown {
  if (!(key in all)) throw new Error(`Setting "${key}" is missing. Has the settings migration run?`);
  return all[key];
}

@Injectable()
export class RentalsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly users: UsersService,
    private readonly settings: SettingsService,
    private readonly availability: AvailabilityService,
    private readonly audit: AuditService,
  ) {}

  // A renter asks for an item. Nothing is booked yet: the owner has to accept.
  async requestRental(renterId: string, dto: CreateRentalDto, context: RequestContext = {}) {
    const now = context.now ?? new Date();

    const renter = await this.users.findById(renterId);
    if (!renter) throw new UnauthorizedException('Account is not active');

    const item = await this.dataSource.manager.findOneBy(Item, { id: dto.itemId });
    if (!item) throw new NotFoundException('Item not found');
    const category = await this.dataSource.manager.findOneBy(Category, { id: item.categoryId });
    if (!category) throw new Error(`Item ${item.id} has no category`);

    const all = await this.settings.getAll();
    let plan: RentalRequestPlan;
    try {
      plan = planRentalRequest({
        item: {
          id: item.id,
          ownerId: item.ownerId,
          status: item.status,
          priceDay: item.priceDay,
          priceHour: item.priceHour,
          priceWeek: item.priceWeek,
          minRentalDays: item.minRentalDays,
          maxRentalDays: item.maxRentalDays,
          deposit: item.deposit,
          cancelPolicy: item.cancelPolicy,
          categoryMinTrust: category.minTrust,
          categoryEnabled: category.enabled,
        },
        renter: { id: renter.id, trustLevel: renter.trustLevel },
        startAt: parseInstant(dto.startAt),
        endAt: parseInstant(dto.endAt),
        now,
        settings: {
          maxRentalDays: setting(all, 'max_rental_days'),
          requestExpiryHours: setting(all, 'request_expiry_hours'),
          lateGraceMinutes: setting(all, 'late_grace_minutes'),
          lateFeeRule: setting(all, 'late_fee_rule'),
          cancelPolicyRule: setting(all, cancelPolicySettingKey(item.cancelPolicy)),
        },
      });
    } catch (error) {
      if (error instanceof RentalRequestError) throw toHttpException(error);
      throw error;
    }

    // An early, friendly answer. Only accepted and active rentals and blocked dates count:
    // several requests may overlap, and the first one the owner accepts wins.
    const { available } = await this.availability.checkAvailability(
      item.id,
      plan.rental.startAt,
      plan.rental.endAt,
    );
    if (!available) {
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        message: 'The item is not available for these dates',
        code: 'ITEM_NOT_AVAILABLE',
      });
    }

    // The rental and its audit line are saved together, or not at all.
    const rental = await this.dataSource.transaction(async (manager) => {
      const saved = await manager.save(
        Rental,
        manager.create(Rental, { ...plan.rental, status: RentalStatus.REQUESTED }),
      );
      await this.audit.record(manager, {
        actorType: 'RENTER',
        actorId: renter.id,
        action: 'rental.requested',
        entity: 'rental',
        entityId: saved.id,
        meta: {
          itemId: item.id,
          startAt: plan.rental.startAt.toISOString(),
          endAt: plan.rental.endAt.toISOString(),
          rentTotal: plan.rental.rentTotal,
        },
        ip: context.ip,
      });
      return saved;
    });

    return toRentalRequestResponse(rental, plan.quote);
  }
}