import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from './entities/user.entity.js';

@Injectable()
export class UsersService {
  constructor(@InjectRepository(User) private readonly users: Repository<User>) {}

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

}