import {
  Body,
  Controller,
  Get,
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
import { CancelRentalDto } from './dto/cancel-rental.dto.js';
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

  // What cancelling would cost right now. Nothing changes.
  @Get(':id/cancellation-quote')
  cancellationQuote(
    @CurrentUser() current: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.transitions.quoteCancellation(current, id);
  }

  // Either side cancels (an admin too). The renter may owe a fee, the owner earns a strike.
  @Patch(':id/cancel')
  cancel(
    @CurrentUser() current: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelRentalDto,
    @Req() req: Request,
  ) {
    return this.transitions.cancel(current, id, dto.reason, { ip: req.ip });
  }
}