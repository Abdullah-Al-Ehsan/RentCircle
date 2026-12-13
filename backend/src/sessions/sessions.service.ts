import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { Session } from './entities/session.entity.js';




@Injectable()
export class SessionsService {
  constructor(@InjectRepository(Session) private readonly sessions: Repository<Session>) { }



  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }


  async create(userId: string, familyId: string, ttlDays: number, device: string | null) {
    const token = randomBytes(48).toString('base64url');
    const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);
    await this.sessions.insert({
      userId,
      familyId,
      device,
      expiresAt,
      tokenHash: this.hashToken(token),
    });
    return { token, expiresAt };
  }



  findByToken(token: string) {
    return this.sessions.findOneBy({ tokenHash: this.hashToken(token) });
  }



  // Returns true only for the one caller that actually revoked it.

  async revokeIfActive(id: string): Promise<boolean> {
    const result = await this.sessions.update(
      { id, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
    return result.affected === 1;
  }

  async revokeFamily(familyId: string): Promise<void> {
    await this.sessions.update({ familyId, revokedAt: IsNull() }, { revokedAt: new Date() });
  }


  // Ends every login of one user, on every device.
  async revokeAllForUser(userId: string): Promise<void> {
    await this.sessions.update({ userId, revokedAt: IsNull() }, { revokedAt: new Date() });
  }


}