import { z } from 'zod';



const schema = z.object({

  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(3000),
  DB_HOST: z.string().min(1),
  DB_PORT: z.coerce.number().default(5432),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string().min(1),
  DB_NAME: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().default(900),
  REFRESH_TTL_DAYS: z.coerce.number().default(30),
  REDIS_URL: z.string().default('redis://127.0.0.1:16379'),
  OTP_HMAC_SECRET: z.string().min(32),
  APP_BASE_URL: z.url().default('http://localhost:3001'),
  CORS_ORIGINS: z.string().optional(),

});



export type Env = z.infer<typeof schema>;


export function validateEnv(config: Record<string, unknown>): Env {
  return schema.parse(config);
}