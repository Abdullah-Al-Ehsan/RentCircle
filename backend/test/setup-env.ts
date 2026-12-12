import { config } from 'dotenv';

// Runs before every e2e test file. Missing file is fine (CI has no .env.test).
config({ path: '.env.test', override: true, quiet: true });