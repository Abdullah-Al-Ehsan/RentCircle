
import { config } from 'dotenv';

config({ path: '.env.test', override: true, quiet: true });

process.env.CORS_ORIGINS = 'http://localhost:3001,http://localhost:3002';