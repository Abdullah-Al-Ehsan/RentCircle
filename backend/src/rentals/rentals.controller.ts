import {
  Body,
  Controller,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AuthUser } from '../auth/decorators/current-user.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { VerifiedEmailGuard } from '../auth/guards/verified-email.guard.js';
import { CreateRentalDto } from './dto/create-rental.dto.js';
import { RejectRentalDto } from './dto/reject-rental.dto.js';
import { RentalTransitionsService } from './rental-transitions.service.js';
import { RentalsService } from './rentals.service.js';

// Every route here needs a logged-in user with a verified email, in that order.
@Controller('rentals')
@UseGuards(JwtAuthGuard, VerifiedEmailGuard)
export class RentalsController {
  constructor(
    private readonly rentals: RentalsService,
    private readonly transitions: RentalTransitionsService,
  ) {}

  // Ask to rent an item.
  @Post()
  request(@CurrentUser() current: AuthUser, @Body() dto: CreateRentalDto, @Req() req: Request) {
    return this.rentals.requestRental(current.id, dto, { ip: req.ip });
  }

  // The owner says yes.
  @Patch(':id/accept')
  accept(
    @CurrentUser() current: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.transitions.accept(current, id, { ip: req.ip });
  }

  // The owner says no, with an optional reason.
  @Patch(':id/reject')
  reject(
    @CurrentUser() current: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectRentalDto,
    @Req() req: Request,
  ) {
    return this.transitions.reject(current, id, dto.reason, { ip: req.ip });
  }
}