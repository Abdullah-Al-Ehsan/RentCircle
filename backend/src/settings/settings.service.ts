
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Setting } from './entities/setting.entity.js';

@Injectable()
export class SettingsService {
  constructor(@InjectRepository(Setting) private readonly settings: Repository<Setting>) {}

  async getAll(): Promise<Record<string, unknown>> {
    const rows = await this.settings.find();
    return Object.fromEntries(rows.map((row) => [row.key, row.value]));
  }

  // A missing setting means the migration did not run, so this throws loudly.
  async get<T = unknown>(key: string): Promise<T> {
    const row = await this.settings.findOneBy({ key });
    if (!row) throw new Error(`Setting "${key}" is missing. Has the settings migration run?`);
    return row.value as T;
  }
}
