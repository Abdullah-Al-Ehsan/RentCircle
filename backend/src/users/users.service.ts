import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from './entities/user.entity.js';



@Injectable()
export class UsersService {
  constructor(@InjectRepository(User) private readonly users: Repository<User>) { }

  findByEmail(email: string) {
    return this.users.findOneBy({ email });
  }

  findByPhone(phone: string) {
    return this.users.findOneBy({ phone });
  }

  findById(id: string) {
    return this.users.findOneBy({ id });
  }

  create(data: Partial<User>) {
    return this.users.save(this.users.create(data));
  }

  markEmailVerified(id: string) {
    return this.users.update({ id }, { emailVerifiedAt: new Date() });
  }


  updatePasswordHash(id: string, passwordHash: string) {
    return this.users.update({ id }, { passwordHash });
  }


  async getProfile(id: string) {
    const user = await this.findById(id);
    if (!user) throw new NotFoundException('User not found');
    return this.toProfile(user);
  }

  async updateProfile(id: string, dto: { name?: string }) {
    if (dto.name !== undefined) {
      await this.users.update({ id }, { name: dto.name });
    }
    return this.getProfile(id);
  }

  private toProfile(user: User) {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      trustLevel: user.trustLevel,
      rating: Number(user.rating),
      reviewCount: user.reviewCount,
      rentalsDone: user.rentalsDone,
      cancelStrikes: user.cancelStrikes,
      emailVerified: user.emailVerifiedAt !== null,
      phoneVerified: user.phoneVerifiedAt !== null,
      createdAt: user.createdAt,
    };
  }
}