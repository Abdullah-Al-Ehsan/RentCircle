import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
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
  const throttle = {
    begin: vi.fn(() => Promise.resolve()),
    recordSuccess: vi.fn(() => Promise.resolve()),
  };
  const service = new AuthService(
    users as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    throttle as never,
  );
  await service.onModuleInit();
  return { service, users, throttle };
}

const IP = '203.0.113.7';
const credentials = { email: 'Someone@Example.com', password: 'Password123' } as LoginDto;

describe('AuthService.login', () => {
  beforeEach(() => {
    vi.mocked(verify).mockClear();
  });

  it('still runs a password check for an unknown email, against the dummy hash', async () => {
    vi.mocked(verify).mockResolvedValue(false);
    const { service } = await makeService(null);

    await expect(service.login(credentials, null, IP)).rejects.toThrow(UnauthorizedException);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify).toHaveBeenCalledWith('dummy-hash', 'Password123');
  });

  it('checks the real hash for a known email and gives the same error on a wrong password', async () => {
    vi.mocked(verify).mockResolvedValue(false);
    const { service } = await makeService({
      passwordHash: 'real-hash',
      status: UserStatus.ACTIVE,
    });

    await expect(service.login(credentials, null, IP)).rejects.toThrow(
      'Invalid email or password',
    );
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify).toHaveBeenCalledWith('real-hash', 'Password123');
  });

  it('checks the password before the account status', async () => {
    vi.mocked(verify).mockResolvedValue(true);
    const { service } = await makeService({
      passwordHash: 'real-hash',
      status: UserStatus.SUSPENDED,
    });

    await expect(service.login(credentials, null, IP)).rejects.toThrow(ForbiddenException);
    expect(verify).toHaveBeenCalledTimes(1);
  });

  it('counts the attempt first, using the lowercased email', async () => {
    vi.mocked(verify).mockResolvedValue(false);
    const { service, throttle } = await makeService(null);

    await service.login(credentials, null, IP).catch(() => undefined);

    expect(throttle.begin).toHaveBeenCalledWith(IP, 'someone@example.com');
  });

  it('stops at the throttle: no user lookup, no password check', async () => {
    const { service, users, throttle } = await makeService(null);
    throttle.begin.mockRejectedValueOnce(
      new HttpException('Too many', HttpStatus.TOO_MANY_REQUESTS),
    );

    await expect(service.login(credentials, null, IP)).rejects.toThrow(HttpException);
    expect(users.findByEmail).not.toHaveBeenCalled();
    expect(verify).not.toHaveBeenCalled();
  });

  it('gives attempts back only when the password was right', async () => {
    vi.mocked(verify).mockResolvedValue(false);
    const wrong = await makeService({ passwordHash: 'h', status: UserStatus.ACTIVE });
    await wrong.service.login(credentials, null, IP).catch(() => undefined);
    expect(wrong.throttle.recordSuccess).not.toHaveBeenCalled();

    vi.mocked(verify).mockResolvedValue(true);
    const right = await makeService({ passwordHash: 'h', status: UserStatus.SUSPENDED });
    await right.service.login(credentials, null, IP).catch(() => undefined);
    expect(right.throttle.recordSuccess).toHaveBeenCalledWith(IP, 'someone@example.com');
  });
});