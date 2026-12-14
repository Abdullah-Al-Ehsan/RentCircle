
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Rental } from './entities/rental.entity.js';

@Module({
  imports: [TypeOrmModule.forFeature([Rental])],
})
export class RentalsModule {}