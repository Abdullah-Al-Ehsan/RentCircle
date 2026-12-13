import { Controller, Get, Module, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../src/auth/guards/jwt-auth.guard.js';
import { VerifiedEmailGuard } from '../../src/auth/guards/verified-email.guard.js';
import { UsersModule } from '../../src/users/users.module.js';




//Test-only route. It exists so the e2e test can exercise the real guards end to end. The real app never loads it.
@Controller('probe')
class ProbeController {
  @Get('verified-only')
  @UseGuards(JwtAuthGuard, VerifiedEmailGuard)
  verifiedOnly() {
    return { ok: true };
  }
}

@Module({ imports: [UsersModule], controllers: [ProbeController] })
export class ProbeModule {}