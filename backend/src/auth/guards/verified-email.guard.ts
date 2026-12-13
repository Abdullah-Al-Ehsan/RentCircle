import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { AuthUser } from '../decorators/current-user.decorator.js';

// Must run after JwtAuthGuard: @UseGuards(JwtAuthGuard, VerifiedEmailGuard).
@Injectable()
export class VerifiedEmailGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const { user } = context.switchToHttp().getRequest<{ user?: AuthUser }>();

    // No user at all (guard order wrong) is also refused: fail closed.
    if (!user?.emailVerified) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        message: 'Email not verified',
        code: 'EMAIL_NOT_VERIFIED',
      });
    }
    return true;
  }
}