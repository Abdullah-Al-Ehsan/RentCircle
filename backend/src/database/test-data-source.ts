import { config } from 'dotenv';
import { DataSource } from 'typeorm';

// Configure the test environment.
config({ path: '.env', quiet: true });
config({ path: '.env.test', override: true, quiet: true });


export default new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT ?? 5432),
  username: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  migrations: ['src/database/migrations/*.ts'],
});