import type { INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { EmailAdapter } from '../../src/adapters/email.adapter.js';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/common/configure-app.js';
import { RedisService } from '../../src/redis/redis.service.js';

export interface SentEmail {
  to: string;
  subject: string;
  body: string;
}


export async function createTestApp(extraModules: Type[] = []) {
  const sent: SentEmail[] = [];
  const moduleRef = await Test.createTestingModule({ imports: [AppModule, ...extraModules] })
    .overrideProvider(EmailAdapter)
    .useValue({
      send: (to: string, subject: string, body: string) => {
        sent.push({ to, subject, body });
        return Promise.resolve();
      },
    })
    .compile();

  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  return { app, sent };
}

// Empties users, sessions and Redis. Refuses to run on a non-test database.
export async function resetState(app: INestApplication, sent: SentEmail[]) {
  const dataSource = app.get(DataSource);
  const dbName = String(dataSource.options.database);
  if (!dbName.endsWith('_test')) {
    throw new Error(`Refusing to wipe database "${dbName}": its name must end with _test`);
  }
  await dataSource.query('TRUNCATE TABLE users RESTART IDENTITY CASCADE');
  await app.get(RedisService).client.flushdb();
  sent.length = 0;
}