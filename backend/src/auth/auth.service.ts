import { ConflictException, ForbiddenException, Injectable, UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { hash, verify } from 'argon2';
import { UsersService } from '../users/users.service.js';
import { User, UserStatus } from '../users/entities/user.entity.js';
import { RegisterDto } from './dto/register.dto.js';
import { LoginDto } from './dto/login.dto.js';



@Injectable()
export class AuthService {
  constructor(
    private readonly users: UsersService,
    private readonly jwt: JwtService,
  ) {}

  async register(dto: RegisterDto) {
    const email = dto.email.trim().toLowerCase();
    const phone = this.normalizePhone(dto.phone);

    if (await this.users.findByEmail(email)) {
      throw new ConflictException('Email already registered');
    }
    if (await this.users.findByPhone(phone)) {
      throw new ConflictException('Phone already registered');
    }

    const passwordHash = await hash(dto.password);
    try {
      const user = await this.users.create({
        name: dto.name.trim(),
        email,
        phone,
        passwordHash,
      });
      return this.publicUser(user);
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        throw new ConflictException('Email or phone already registered');
      }
      throw err;
    }
  }

  async login(dto: LoginDto) {
    const user = await this.users.findByEmail(dto.email.trim().toLowerCase());
    const passwordOk = user ? await verify(user.passwordHash, dto.password) : false;

    if (!user || !passwordOk) {
      throw new UnauthorizedException('Invalid email or password');
    }
    if (user.status !== UserStatus.ACTIVE) {
      throw new ForbiddenException('Account is not active');
    }

    const accessToken = await this.jwt.signAsync({ sub: user.id, role: user.role });
    return { accessToken, user: this.publicUser(user) };
  }

  private normalizePhone(phone: string): string {
    let digits = phone.replace(/\D/g, '');
    if (digits.startsWith('880')) digits = digits.slice(3);
    if (digits.startsWith('0')) digits = digits.slice(1);
    return `+880${digits}`;
  }

  private publicUser(user: User) {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      trustLevel: user.trustLevel,
      emailVerified: user.emailVerifiedAt !== null,
    };
  }
}