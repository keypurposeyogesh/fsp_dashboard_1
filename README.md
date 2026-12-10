# FSP Dashboard

Member, admin and super-admin portal built with Next.js, React and Supabase.

## Run locally

1. Install dependencies with `npm ci`.
2. Copy `.env.example` to `.env.local` and enter the Supabase project URL and public key.
3. Run `npm run dev` and open http://localhost:3000.

All accounts use `/login`. Members open the member dashboard, admins open `/admin`, and super admins open `/super-admin` according to their trusted database role. New members can register at `/signup`.

## Production

```bash
npm run build -- --webpack
npm start
```

Configure the same environment variables on your hosting provider. Configure Supabase Authentication redirect URLs for the deployed domain, including `/auth/callback`.

## Supabase setup

Database changes are maintained in `database/migrations/` and applied separately through Supabase; pushing this repository does not apply SQL automatically. For an existing installation, apply missing numbered migrations in order. Review the relevant guide in `docs/` before setting up a new database.

- `020_admin_membership_management.sql`: registered users, membership assignment, one-year terms and change history.
- `021_retire_organizations.sql`: disables the retired organization feature while preserving existing records.
- `026_resource_read_permissions.sql`: restores resource/course SELECT grants while retaining row policies and blocking disabled profiles. Run in Supabase SQL Editor after the base schema and security migrations if the Resources page reports a permission error. Existing resources are preserved.
- `027_close_anonymous_activity_writes.sql`: removes anonymous activity-log insertion and blocks client-authored failed-login events. Failed sign-ins remain in Supabase Auth logs. Apply after earlier migrations, including 018; existing activity history is preserved.
- `028_challenge_points_v2.sql`: the staged challenge points model — 50 points a task for tasks 1-20 and 100 for 21-30, confirmed at task 10, 20 and 30 (up to 2,000), less 50 for every day of the 40-day window that ends with no saved task. Also adds the milestone ledger, the admin points overview, and the requirement that a member complete their profile before saving a task. Apply after 022, 023 and 024. Existing completions, windows and recorded discounts are preserved, and milestones already earned are backfilled with the timestamp of the task that crossed them. See [Challenge rewards](docs/challenge-rewards.md).
- `029_membership_term_six_months.sql`: sets the membership term to six months and makes every path that grants one — application approval, qualifying-course payment approval and the admin assign/renew screen — read the Super Admin `membership_term_months` setting instead of hard-coding a year. Apply after 005, 008 and 020. Existing memberships keep the dates they already have; no membership row is read or written.
- `030_shorten_existing_memberships.sql`: **optional and destructive.** Recalculates every *active* membership as start date + the term, so memberships already granted come onto the six-month term too. Members who started more than six months ago become expired immediately and lose access. Open-ended, cancelled, pending and undated memberships are left alone, and a term is never extended. Every change is written to `audit_logs`. Run the preview query in the file header before applying it; re-running changes nothing. Requires 029.
- `031_real_30_day_task_plan.sql`: replaces the thirty placeholder daily tasks from 016 with the real FSP 30-day plan. Updates the rows in place, so every member keeps the progress they have already saved; day numbers and task ids do not change. Safe to re-run.
- `032_community_by_day.sql`: lets the community be read day by day. `get_challenge_community()` gains `p_day` and `p_order` (`day` or `latest`), keyset-paged on (day_number, created_at, id). The 3-argument function is dropped and replaced so the PostgREST call stays unambiguous. Visibility is unchanged.
- `033_community_day_digest.sql`: adds `get_challenge_community_digest()`, which returns a run of days with only each day's newest few reflections plus the number it really holds, so one busy day cannot bury the rest. "Show more" links to `/challenge-community/day/N`, served by 032's function. Requires 032.
- [Challenge rewards and points](docs/challenge-rewards.md)
- [Account and organization retirement](docs/account-settings-and-organization-retirement.md)
- [Membership administration](docs/admin-membership-management.md)
- [Registration and sign-in](docs/signup-process.md)
- [Program publishing](docs/program-publishing-setup.md)
- [Route map](docs/route-map.md)

The optional service-role key is used only by server-side account administration. Never prefix it with `NEXT_PUBLIC_` or commit it to Git. Local environment files, build outputs and dependencies are ignored.

## Checks

```bash
npm test
npx tsc --noEmit
npm run lint
```

Some tests use isolated authentication stubs. Database permission tests live in `database/tests/` and require the corresponding migration state. Browser sign-in, email delivery, uploads and database writes also need verification against the configured Supabase project.

## Browser tests and release

Build the app, install browsers with `npx playwright install chromium webkit`, then run `npm run test:e2e` for the production-server public browser checks. For real accounts and live database isolation checks, configure the ignored `.env.e2e.local` using `.env.e2e.example`, then run `npm run test:e2e:live`. Missing account/fixture configuration fails the live suite; it is not considered a passing release.

See the [production release runbook](docs/production-release.md) for database preflight, staging accounts, CI, backups, deployment, and rollback. `npm run check:release` includes both public and live checks. `.github/workflows/ci.yml` runs normal checks on pushes and pull requests; live checks have a separate manual workflow.
