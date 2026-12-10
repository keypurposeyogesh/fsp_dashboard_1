# 30-day challenge reward process

## Activate the database rules

Run these in the Supabase SQL Editor as postgres, in order, after migration 016 and the existing enrollment setup:

1. `database/migrations/022_challenge_rewards.sql` — the 40-day window and the redemption ledger.
2. `database/migrations/023_challenge_reflections.sql` and `024_single_task_explanation.sql` — the task explanation saved with each completion.
3. `database/migrations/028_challenge_points_v2.sql` — the staged points model, the missed-day deduction, milestone confirmation, and the profile requirement.

Each file is transactional and can be run again without resetting a window, deleting completions, or moving a confirmation timestamp.

The application can show task progress before 028 is applied, but points, confirmations and discount recording remain unavailable. No local configuration value enables or fabricates redeemable points.

## Confirmed rules

### What a task is worth

| Tasks | Points each | Block total | Running total | Confirmed when |
|---|---|---|---|---|
| 1–10 | 50 | 500 | 500 | task 10 is saved |
| 11–20 | 50 | 500 | 1,000 | task 20 is saved |
| 21–30 | 100 | 1,000 | 2,000 | task 30 is saved |

- Only the offering with code `FSP-30DC` earns challenge discount points.
- Confirmation is automatic. The same transaction that saves task 10, 20 or 30 writes a row to `challenge_point_confirmations`, so the member sees it at once and an admin can see exactly when it happened. Nobody approves it by hand.
- Points earned past a milestone are shown as **pending** until the next milestone confirms them. At 15 tasks a member has earned 750 and confirmed 500.
- A confirmed milestone is never taken away, by a deduction or by anything else.
- Task order and ownership are enforced by the existing completion RPC, so a task count always implies which days are done. There is no one-task-per-calendar-day restriction; completing several sequential tasks on one day remains allowed.

### Missed days

- Every India-time day inside the 40-day window that ends with no saved task deducts **50 points**.
- Today is never counted. A day only counts once it has ended, so a member is never penalised for a day they can still act on.
- Deductions stop on the day the 30th task is saved, and never accrue past day 40. The most any member can lose is 2,000 points, over 40 empty days.
- **The net balance is allowed to go negative** — earned minus deductions minus redemptions, shown as it really is. A member who stops after two tasks and misses ten days sees &minus;400. This is deliberate: the figure is only useful if it tells the truth.
- The redeemable balance is a different number and never goes below zero.
- Missing days does not erase tasks or restart the window. After day 40 the calendar hides, but completion history, points and the ability to finish remaining tasks stay available.

### Redemption

- All 30 tasks must be saved before any points can be redeemed. Partial progress has earned and confirmed points but no usable discount balance.
- Redeemable = confirmed &minus; deductions &minus; already redeemed, floored at zero. A member who finished all 30 but missed five days has 1,750 of 2,000 available.
- There is no automatic money conversion. Admins apply discounts manually and record the points used against a unique invoice/discount reference under **Management → Task Progress → expand a member**.
- Both admin roles can record usage. Members can only read their own balances. The database rejects insufficient balances and repeated deductions for the same request or reference.
- The 40-day deadline no longer changes the entitlement. The old 3,000-on-time / 1,500-late split is retired, because the per-day deduction now prices lateness directly and in proportion. The deadline still closes the calendar.

### The profile requirement

- A member must fill in every required profile field before the rest of the dashboard opens. Until then, every member route redirects to `/profile/edit?reason=profile_incomplete`; only the profile form, settings and the auth routes stay reachable, so the redirect cannot loop.
- Four fields are required, the ones marked `required` in `src/lib/profile.ts`: first name, phone, profile photo and occupation. Last name, the whole address block and company/workplace are optional and never hold anyone back. `public.profile_is_complete()` checks exactly these four, and a test fails if the two lists drift apart.
- The photo is the only required field with no text box, so the gate notice names it and says what the upload accepts (JPG, PNG or WebP, up to 2 MB) and what to do with a photo that is too large.
- This is enforced in three places, so it cannot be worked around: the sidebar hides the gated links, `src/proxy.ts` redirects the request server-side, and `public.profile_is_complete()` makes `complete_daily_task()` refuse to save a task. Calling the RPC directly fails the same way.
- Administrative accounts are never gated; they have no member profile to fill in.

## Where points are visible

| Screen | Shows |
|---|---|
| Member overview | tasks done, points earned, confirmed, redeemable, the points ladder, the deduction notice, the 40-day calendar |
| Management → Task Progress | the same figures per enrollment, plus the dated task history, the confirmation timestamps, the redemption history and the form that records a discount |
| Management → Challenge Points | every member in one sortable table: name, tasks completed, points, and the date of their last task, then confirmed, deducted, redeemed and stage — with search, stage filters and CSV export |
| Super Admin → Challenge Points | the same table, from the Super Admin section. Both routes render one component, so the two sections cannot quote different figures for the same member |

## Verification

1. Sign in as a member with an incomplete profile. Confirm every dashboard link redirects to the profile form with an explanation, and that saving the last field returns you to the dashboard with the navigation restored.
2. Approve a payment under Admin → Payments. Confirm an active `FSP-30DC` enrollment appears at the top of the member overview with a 40-day calendar.
3. Complete the next task. Confirm the task count rises once and earned points rise by 50 (or by 100 from task 21 onwards); retrying the same task must not award again.
4. Reach task 10. Confirm 500 points move from pending to confirmed, with a timestamp, and that the redeemable balance is still zero.
5. Leave a day empty and check the following day. Confirm the deduction notice appears with the right day count, and that confirmed points are unchanged.
6. Confirm another member cannot read or update this enrollment's points.
7. Expand the enrollment in Admin → Task Progress. Confirm the count, deadline, earned/confirmed/deducted/redeemable figures, and the dated task history.
8. Once all 30 are complete, manually apply a discount and record its used points and unique reference. Confirm both the member and admin balances decrease, and the usage history contains the reference once.
9. Open Management → Challenge Points as an admin, and Super Admin → Challenge Points as a super admin. Confirm every member with a challenge is listed with their name, tasks completed, points and last task date; that both screens show the same figures for the same member; that the stage filters select the right people; and that the CSV export matches what is on screen.

Pure calendar, points and UI tests:

```powershell
node --test tests/challenge-points.cjs tests/challenge-points-pages.cjs tests/challenge-calendar.cjs tests/challenge-rewards-ui.cjs tests/challenge-front.cjs tests/admin-task-progress.cjs tests/task-completion-form.cjs
```

The profile gate, across the sidebar, the server gate and the auth provider:

```powershell
node --test tests/auth-routing.cjs tests/profile-requirements.cjs
```

Isolated PostgreSQL integration tests (no Supabase account or remote data):

```powershell
npm ci
node --test tests/challenge-rewards-sql.cjs tests/challenge-points-sql.cjs
```

PGlite is a required development dependency installed by npm ci; a missing engine fails the test run instead of silently skipping it.

`challenge-rewards-sql.cjs` executes migrations 016 and 022 and covers the window, permissions, duplicate completion handling, redemption idempotency and overdraft rejection.

`challenge-points-sql.cjs` executes 016, 022, 023, 024 and 028 and covers the points schedule, the 10/20/30 confirmations and their backfill, repeat application, the missed-day deduction including the negative balance and the day-40 cap, the profile requirement, the admin overview's access control, and that a member cannot write their own points.
