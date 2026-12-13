import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { verify } from 'argon2';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserStatus } from '../users/entities/user.entity.js';
import { AuthService } from './auth.service.js';
import type { LoginDto } from './dto/login.dto.js';

vi.mock('argon2', () => ({
  hash: vi.fn(() => Promise.resolve('dummy-hash')),
  verify: vi.fn(() => Promise.resolve(false)),
}));

async function makeService(user: unknown) {
  const users = { findByEmail: vi.fn(() => Promise.resolve(user)) };
  const service = new AuthService(
    users as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  await service.onModuleInit();
  return service;
}

const credentials = { email: 'Someone@Example.com', password: 'Password123' } as LoginDto;

describe('AuthService.login', () => {
  beforeEach(() => {
    vi.mocked(verify).mockClear();
  });

  it('still runs a password check for an unknown email, against the dummy hash', async () => {
    vi.mocked(verify).mockResolvedValue(false);
    const service = await makeService(null);

    await expect(service.login(credentials, null)).rejects.toThrow(UnauthorizedException);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify).toHaveBeenCalledWith('dummy-hash', 'Password123');
  });

  it('checks the real hash for a known email and gives the same error on a wrong password', async () => {
    vi.mocked(verify).mockResolvedValue(false);
    const service = await makeService({ passwordHash: 'real-hash', status: UserStatus.ACTIVE });

    await expect(service.login(credentials, null)).rejects.toThrow('Invalid email or password');
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify).toHaveBeenCalledWith('real-hash', 'Password123');
  });

  it('checks the password before the account status', async () => {
    vi.mocked(verify).mockResolvedValue(true);
    const service = await makeService({ passwordHash: 'real-hash', status: UserStatus.SUSPENDED });

    await expect(service.login(credentials, null)).rejects.toThrow(ForbiddenException);
    expect(verify).toHaveBeenCalledTimes(1);
  });
});