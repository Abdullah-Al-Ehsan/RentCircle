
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
- Before every commit, inside `backend`:
  - `npm run lint`
  - `npx tsc --noEmit` (only thing that type-checks test files, CI doesn't)
  - `npm test` (unit tests, no Docker needed)
  - `npm run test:e2e` (needs Docker + Redis + Postgres)
- Run one e2e file: `npx vitest run --config ./vitest.config.e2e.ts test/users-me.e2e-spec.ts`
- New migration: run BOTH `npm run migration:run` and `npm run migration:run:test`
- Commit from the repo ROOT: `cd ..`, `git status --short` (no .env or .env.test in the list), `git add .`, `git commit -m "..."`, `git push`, `cd backend`
- Share code with Claude: from the repo root run `powershell -ExecutionPolicy Bypass -File .\make-dump.ps1`, upload `project-dump.txt`. Top of it lists what was skipped
- Quick fixes:
  - "cannot find the file specified" docker pipe error = Docker Desktop not open
  - `ECONNREFUSED 127.0.0.1:16379` or health test gives 503 = Redis container not running
  - psql not found at D:\PostgreSQL: it is on C:
  - Docker "ports not available" on 6379: Windows reserves 6354-6753, that's why Redis uses 16379 (check: `netsh interface ipv4 show excludedportrange protocol=tcp`)
  - Failed container blocks the name: `docker rm -f rentcircle-redis`
  - psql `\d users` cut off: add `-P pager=off`
  - 409 Phone already registered in manual tests: old test user, use a fresh phone/email
  - REST Client keeps cookies by itself, add `# @no-cookie-jar` to test "no cookie"
  - `New-Item` and `npx` use the folder I'm in. In the repo root, a test file lands outside backend and Vitest silently skips it. Check the number of test files in the run output
  - `npx tsc` outside `backend` offers to download a fake `tsc` package. Answer n, `cd backend` first
  - `git add .` only adds the folder I'm in
  - EBADENGINE warnings: my Node is 24.13.0, packages want 24.15+. Harmless
  - Git LF/CRLF warning, psql code page warning: harmless
  - Red squiggle in the editor after a new file: Ctrl+Shift+P, TypeScript: Restart TS Server

## Where things are
- Repo root: `D:\Projects\RentCircle\RentCircle`. Repo Abdullah-Al-Ehsan/RentCircle, branch main
- `backend` = NestJS, ESM (relative imports end in .js). `frontend` = README only for now
- At the repo ROOT: `.github/workflows/ci.yml`, `docs/MY-NOTES.md`, `make-dump.ps1`, `project-dump.txt` (ignored by git)
- PostgreSQL 18.6 at `C:\Program Files\PostgreSQL\18`, port 5432, user postgres, with PostGIS 3.7, pg_trgm, btree_gist
- Two databases: `rentcircle` (my dev data) and `rentcircle_test` (tests wipe it every test)
- Redis: Docker container `rentcircle-redis` on 127.0.0.1:16379, volume `rentcircle-redis-data`. Tests use Redis db 1
- API on localhost:3000, routes under `/api/v1`, `/health` outside the prefix
- `backend/src/`: config/env.ts, common/configure-app.ts, database/ (data-source.ts, test-data-source.ts, migrations/), users/, sessions/, auth/ (guards, decorators, dto, email-otp.service.ts), adapters/, redis/, health/
- `backend/test/`: app, auth-register, auth-otp, auth-session, users-me (all `*.e2e-spec.ts`), setup-env.ts, helpers/test-app.ts
- Unit tests live next to the code as `*.spec.ts`. First one: `src/auth/guards/roles.guard.spec.ts`
- `vitest.config.ts` = unit (`*.spec.ts`). `vitest.config.e2e.ts` = e2e (`*.e2e-spec.ts`), loads `test/setup-env.ts`, one file at a time
- Env files: `.env` and `.env.test` are never committed, `.env.example` is
- `.env.test` only overrides `DB_NAME=rentcircle_test` and `REDIS_URL=...16379/1`, the rest comes from `.env`
- Keys: OTP_HMAC_SECRET, REFRESH_TTL_DAYS and the usual DB, JWT and Redis ones
- npm scripts: start:dev, build, lint (oxlint), test, test:e2e, migration:run, migration:revert, migration:show, migration:run:test
- Test user (manual): test@example.com / Password123 / 01712345678 (stored as +8801712345678)

## How it works (my words)
- env.ts (zod): app refuses to start if a .env value is missing
- Database changes only through migrations, `synchronize` is false, so laptop, CI and production end up identical
- `/health` returns 503 if Postgres or Redis is down
- `configureApp()` (prefix, cookie parser, validation pipe) is shared by main.ts and the tests, so tests behave like the real app
- Register: email lowercased, phone turned into +880..., password hashed with argon2id, a 6-digit code is sent. If sending fails, signup still works
- Login: same error for wrong email or wrong password. Gives a 15-min access token in the body and a refresh token in an httpOnly cookie (path /api/v1/auth, 30 days)
- Refresh: only the SHA-256 hash is stored, each token works once. An old token used again means maybe stolen, so the whole family is revoked. Two refreshes at the same time: exactly one wins. Logout revokes one family, other devices stay logged in
- OTP: lives only in Redis as an HMAC. Dies after 10 min, 5 wrong guesses or one use. 1 send per 60s, 5 per hour. Answers never reveal if an email is registered
- JwtAuthGuard reads the user from the DB every request. The role inside the token is ignored, a role change or suspension applies on the very next request with the same token
- RolesGuard + `@Roles()`: must run after JwtAuthGuard. No route uses it yet, only the unit test
- PATCH /users/me accepts only `name`. UpdateMeDto uses `@ValidateIf(value !== undefined)` instead of `@IsOptional()`, so `{"name": null}` is a 400 and not a database crash (IsOptional lets null through)
- Adapters: code asks for EmailAdapter and doesn't care what's behind it. Swap a provider with one line in `adapters.module.ts`
- Background work (planned): cron jobs that look at DB state, not a queue, so a restart just picks up the same rows
- Tests: emails are captured in memory (helpers/test-app.ts) so a test can read the OTP. Before every test the test DB and Redis db 1 are wiped, and the wipe refuses any database not named `*_test`. To skip the 60s OTP cooldown, tests delete the Redis key `otp:email:cooldown:<email>`
- Unit tests = fake input, call the function, check output, no DB. E2E = real app + DB + Redis
- CI order: install, lint, build, `npm test`, migrations on an empty PostGIS 18 DB, e2e. Runs on Node 24 with Postgres and Redis service containers

## Why I decided things
- PostgreSQL 18, not 16: PostGIS 3.7 works with it. Cost: CI must use a 18 image
- Redis in Docker, Postgres native: matches CI. Cost: Docker Desktop must be open, port 16379
- OTP in Redis, not a table: schema stays 24 tables. Cost: Redis down means OTP and rate limits stop
- No BullMQ, cron with @nestjs/schedule instead. Cost: no automatic retries, two servers would run each cron twice until a Redis lock exists, every job must be safe to run twice. Escape hatch: outbox table or BullMQ later
- Emails and image processing run inline. Matching nearby owners for "Looking to rent" runs as an event handler
- No online payments in v1: cash at handover, system only records amounts
- Admin is the only staff role. Roles are USER and ADMIN. Status ACTIVE / SUSPENDED / BANNED
- Only `name` editable on /users/me. Phone change needs re-verification, postponed until SMS exists
- Kept `backend` / `frontend` names (not api / web)
- Console email adapter for now. Cost: real users can't get OTP until a real provider is wired (Week 11)
- Test stack: Vitest 4 + Supertest, Playwright later. SWC plugin needed because esbuild breaks Nest injection
- Removed vite-tsconfig-paths: I use no path aliases, and it broke `npm ci` in CI
- Separate test database, because tests create and delete users constantly
- Unit tests for pure logic (pricing, fees), e2e for flows
- Run tests locally before pushing (fast, private), CI repeats them on a clean machine
- Dump script asks git for the file list instead of a hand-written list, so new files can't be missed
- Commit from the repo root so changes outside `backend` aren't left behind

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
- Test Step 4: OTP and verify-email e2e tests (24 tests total). CI green
- Test Step 5: login, refresh and logout e2e tests (46 tests total). CI green
- Test Step 6: `/users/me` and guard e2e tests, first unit test (RolesGuard), fixed null-name bug, `npm test` added to CI (expected 7 unit + 72 e2e, confirm they passed)
- Replaced the dump script with one that lists every file git knows (root `make-dump.ps1`)