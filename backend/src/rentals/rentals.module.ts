import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditModule } from '../audit/audit.module.js';
import { BlockedDate } from '../items/entities/blocked-date.entity.js';
import { SettingsModule } from '../settings/settings.module.js';
import { UsersModule } from '../users/users.module.js';
import { AvailabilityService } from './availability.service.js';
import { Charge } from './entities/charge.entity.js';
import { Rental } from './entities/rental.entity.js';
import { RentalTransitionsService } from './rental-transitions.service.js';
import { RentalsController } from './rentals.controller.js';
import { RentalsService } from './rentals.service.js';

@Module({
  // UsersModule: the login guard needs UsersService. JwtService comes from the global JwtModule.
  imports: [TypeOrmModule.forFeature([Rental, BlockedDate, Charge]), UsersModule, SettingsModule, AuditModule],
  controllers: [RentalsController],
  providers: [AvailabilityService, RentalsService, RentalTransitionsService],
  exports: [AvailabilityService],
})
export class RentalsModule {}