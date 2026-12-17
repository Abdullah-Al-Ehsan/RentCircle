
import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AuthUser } from '../auth/decorators/current-user.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { VerifiedEmailGuard } from '../auth/guards/verified-email.guard.js';
import { CreateRentalDto } from './dto/create-rental.dto.js';
import { RentalsService } from './rentals.service.js';

@Controller('rentals')
export class RentalsController {
  constructor(private readonly rentals: RentalsService) {}

  // Ask to rent an item. The guards run in this order: logged in, then email verified.
  @Post()
  @UseGuards(JwtAuthGuard, VerifiedEmailGuard)
  request(@CurrentUser() current: AuthUser, @Body() dto: CreateRentalDto, @Req() req: Request) {
    return this.rentals.requestRental(current.id, dto, { ip: req.ip });
  }
}