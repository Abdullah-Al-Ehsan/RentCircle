# My RentCircle notes (personal, casual)


## Starting my day
- Open Docker Desktop, wait until the engine is running
- `docker start rentcircle-redis`, check with `docker exec -it rentcircle-redis redis-cli ping` (should say PONG)
- PostgreSQL runs on its own. If psql can't connect, start the `postgresql-x64-18` service from Services
- If psql isn't found: `$env:Path += ";C:\Program Files\PostgreSQL\18\bin"`
- `cd D:\Projects\RentCircle\RentCircle\backend` then `npm run start:dev`
- Open http://localhost:3000/health, should say db up and redis up
- OTP code (dev): read the server terminal, the console email adapter prints it there
- Handy: `psql -U postgres -d rentcircle -P pager=off -c "select ..."`
- Manual requests: `backend/http/auth.http` (VS Code REST Client, click Send Request)
- Tests: `npm run test:e2e` (Docker + Redis must be running)



## Where things are
- Repo root: `D:\Projects\RentCircle\RentCircle` (changed, chat 1 said D:\Projects\RentCircle). Repo Abdullah-Al-Ehsan/RentCircle, branch main
- `backend` = NestJS, ESM (relative imports end in .js). `frontend` = README only for now
- `.github/workflows/ci.yml` and `docs/MY-NOTES.md` live at the repo ROOT
- PostgreSQL 18.6 at `C:\Program Files\PostgreSQL\18`, port 5432, user postgres, with PostGIS 3.7, pg_trgm, btree_gist
- Two databases: `rentcircle` (my dev data) and `rentcircle_test` (tests wipe it every test)
- Redis: Docker container `rentcircle-redis` on 127.0.0.1:16379, volume `rentcircle-redis-data`. Tests use Redis db 1 (via `.env.test`)
- API on localhost:3000, routes under `/api/v1`, `/health` outside the prefix
- `backend/src/`: config/env.ts, common/configure-app.ts, database/ (data-source.ts, test-data-source.ts, migrations/), users/, sessions/, auth/ (guards, decorators, dto, email-otp.service.ts), adapters/ (changed, chat 1 said notify/), redis/, health/
- `backend/test/`: app.e2e-spec.ts, auth-register.e2e-spec.ts, setup-env.ts, helpers/test-app.ts
- Env files: `.env` and `.env.test` are never committed, `.env.example` is
- Keys added later: OTP_HMAC_SECRET, REFRESH_TTL_DAYS
- npm scripts: start:dev, build, lint (oxlint), test, test:e2e, migration:run, migration:revert, migration:show, migration:run:test
- Test user: test@example.com / Password123 / 01712345678 (stored as +8801712345678)




## How it works (my words)
- env.ts (zod): app refuses to start if a .env value is missing, so I find out right away
- Database changes only through migrations, `synchronize` is false, so laptop, CI and production end up identical
- `/health` returns 503 if Postgres or Redis is down
- `configureApp()` (prefix, cookie parser, validation pipe) is shared by main.ts and the tests, so tests behave like the real app
- Register: email lowercased, phone turned into +880..., password hashed with argon2id (test confirms the hash starts with $argon2id$), a 6-digit code is sent. If sending fails, signup still works
- Login: same error for wrong email or wrong password. Gives a 15-min access token in the body and a refresh token in an httpOnly cookie (path /api/v1/auth)
- Refresh: only the SHA-256 hash is stored, each token works once. An old token used again means maybe stolen, so the whole family is revoked
- OTP: lives only in Redis as an HMAC. Dies after 10 min, 5 wrong guesses or one use. 1 send per 60s, 5 per hour. Answers never reveal if an email is registered
- JwtAuthGuard reads the user from the DB every request, so a suspended account is locked out instantly (cost: one extra query per request)
- RolesGuard + `@Roles()`: must run after JwtAuthGuard. No route uses it yet
- PATCH /users/me accepts only `name`, so nobody can send `role: ADMIN`
- Adapters: code asks for EmailAdapter and doesn't care what's behind it. Swap a provider with one line in `adapters.module.ts` (changed, chat 1 said notify.module.ts)
- Background work (planned): cron jobs that look at DB state, not a queue, so a restart just picks up the same rows
- Tests: emails are captured in memory (helpers/test-app.ts) so a test can read the OTP. Before every test the test DB and Redis db 1 are wiped. The wipe refuses to run on any database not named `*_test`
- CI: every push installs clean, lints, builds, runs migrations on an empty PostGIS 18 DB, then runs the e2e tests




## Why I decided things
- PostgreSQL 18, not 16: PostGIS 3.7 works with it. Cost: CI must use a 18 image
- Redis in Docker, Postgres native: matches CI. Cost: Docker Desktop must be open, port 16379 because Windows reserves 6354-6753
- OTP in Redis, not a table: schema stays 24 tables. Cost: Redis down means OTP and rate limits stop
- No BullMQ, cron with @nestjs/schedule instead. Cost: no automatic retries (failed email isn't resent), two servers would run each cron twice until a Redis lock exists, every job must be safe to run twice. Escape hatch: outbox table or BullMQ later
- Emails and image processing run inline. Matching nearby owners for "Looking to rent" runs as an event handler
- No online payments in v1: cash at handover, system only records amounts
- Admin is the only staff role. Roles are USER and ADMIN. Status ACTIVE / SUSPENDED / BANNED
- Only `name` editable on /users/me. Phone change needs re-verification, postponed until SMS exists
- Test before building more, so bugs can't hide under new code
- Test stack: Vitest 4 + Supertest (checked, it is installed), Playwright later. Removed vite-tsconfig-paths because I use no path aliases
- Separate test database, because tests create and delete users constantly




## Step journal
Setup phase
- Read proposal v3.1, repo and backend/frontend pushed, Hello World, ESM chosen
- Found Postgres 18.6, created `rentcircle` with 3 extensions, PostGIS 3.7 confirmed
- Packages, .env, env.ts, TypeORM connection, health module, migration tooling, Extensions migration
- Users and sessions entities + migration (commit 1e841e0)
- Register, login, refresh rotation, logout code
- Redis: Docker, then port fix. ioredis, RedisService, health check shows redis up and down

Auth phase 
- Checked state, ran 12 auth requests (register, login, refresh, reuse, logout), all passed
- Adapters (console email and SMS), email OTP in Redis, all tests passed
- JwtAuthGuard, RolesGuard, @CurrentUser, GET/PATCH /users/me, all passed incl. suspended-account check
- README and dump script

Testing and CI phase 
- Test Step 1: SWC for Vitest, shared `configureApp`, removed starter controller, health e2e test (3 tests)
- Test Step 2: GitHub Actions CI (PostGIS 18 + Redis). Fixed lockfile failure, CI on Node 24. Runs green
- Test Step 3: separate `rentcircle_test` DB, `.env.test`, test helpers, register e2e tests (11 tests total), bumped actions to v5. CI green
- Set up these notes
