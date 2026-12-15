import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BlockedDate } from '../items/entities/blocked-date.entity.js';
import { AvailabilityService } from './availability.service.js';
import { Rental } from './entities/rental.entity.js';

@Module({
  imports: [TypeOrmModule.forFeature([Rental, BlockedDate])],
  providers: [AvailabilityService],
  exports: [AvailabilityService],
})
export class RentalsModule {}