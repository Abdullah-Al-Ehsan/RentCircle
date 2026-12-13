import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { UserRole } from '../../users/entities/user.entity.js';
import type { AuthUser } from '../decorators/current-user.decorator.js';
import { VerifiedEmailGuard } from './verified-email.guard.js';

function contextFor(user?: AuthUser): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

function caught(fn: () => unknown): unknown {
  try {
    fn();
  } catch (err) {
    return err;
  }
  return undefined;
}

describe('VerifiedEmailGuard', () => {
  const guard = new VerifiedEmailGuard();

  it('allows a user whose email is verified', () => {
    const user: AuthUser = { id: 'u1', role: UserRole.USER, emailVerified: true };
    expect(guard.canActivate(contextFor(user))).toBe(true);
  });

  it('forbids an unverified user with the code EMAIL_NOT_VERIFIED', () => {
    const user: AuthUser = { id: 'u1', role: UserRole.USER, emailVerified: false };
    const err = caught(() => guard.canActivate(contextFor(user)));

    expect(err).toBeInstanceOf(ForbiddenException);
    expect((err as ForbiddenException).getResponse()).toMatchObject({
      message: 'Email not verified',
      code: 'EMAIL_NOT_VERIFIED',
    });
  });

  it('forbids a request with no user at all (fails closed)', () => {
    expect(() => guard.canActivate(contextFor())).toThrow(ForbiddenException);
  });
});