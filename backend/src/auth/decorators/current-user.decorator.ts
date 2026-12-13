
import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { UserRole } from '../../users/entities/user.entity.js';

export interface AuthUser {
  id: string;
  role: UserRole;
  emailVerified: boolean;
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser => {
    const request = ctx.switchToHttp().getRequest<{ user: AuthUser }>();
    return request.user;
  },
);