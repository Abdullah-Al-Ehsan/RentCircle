import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '../../users/entities/user.entity.js';
import type { AuthUser } from '../decorators/current-user.decorator.js';
import { Roles } from '../decorators/roles.decorator.js';
import { RolesGuard } from './roles.guard.js';

class SampleController {
  open() {}

  @Roles()
  emptyRoles() {}

  @Roles(UserRole.ADMIN)
  adminOnly() {}
}

@Roles(UserRole.ADMIN)
class AdminController {
  inherited() {}

  @Roles(UserRole.USER, UserRole.ADMIN)
  anyone() {}
}

// A minimal fake of what Nest passes to a guard.
function contextFor(instance: object, method: string, user?: AuthUser): ExecutionContext {
  const handler = (instance as Record<string, unknown>)[method];
  return {
    getHandler: () => handler,
    getClass: () => instance.constructor,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  const guard = new RolesGuard(new Reflector());
  const admin: AuthUser = { id: 'a1', role: UserRole.ADMIN, emailVerified: true };
  const user: AuthUser = { id: 'u1', role: UserRole.USER, emailVerified: true };
  const sample = new SampleController();
  const adminController = new AdminController();

  it('allows any request on a route without @Roles, even with no user', () => {
    expect(guard.canActivate(contextFor(sample, 'open'))).toBe(true);
  });

  it('allows any request when @Roles() is empty', () => {
    expect(guard.canActivate(contextFor(sample, 'emptyRoles', user))).toBe(true);
  });

  it('allows an ADMIN on an admin-only route', () => {
    expect(guard.canActivate(contextFor(sample, 'adminOnly', admin))).toBe(true);
  });

  it('forbids a USER on an admin-only route', () => {
    expect(() => guard.canActivate(contextFor(sample, 'adminOnly', user))).toThrow(
      ForbiddenException,
    );
  });

  it('forbids a request with no user on an admin-only route', () => {
    expect(() => guard.canActivate(contextFor(sample, 'adminOnly'))).toThrow(ForbiddenException);
  });

  it('applies a class-level @Roles to methods without their own', () => {
    expect(guard.canActivate(contextFor(adminController, 'inherited', admin))).toBe(true);
    expect(() => guard.canActivate(contextFor(adminController, 'inherited', user))).toThrow(
      ForbiddenException,
    );
  });

  it('lets a method-level @Roles override the class-level one', () => {
    expect(guard.canActivate(contextFor(adminController, 'anyone', user))).toBe(true);
  });
});