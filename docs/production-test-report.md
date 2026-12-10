# Production security follow-up — 19 November 2026

## Provenance

The supplied production report states that 62 checks passed, including four public pages, 49 anonymous protected-route redirects, anonymous API rejection, server-only service credentials, and HSTS. It also reports an actual `AUTH_LOGIN_FAILED` activity row with metadata email `probe@example.test`.

Those are supplied observations, not new live checks performed in this follow-up. No production URL or signed-in test accounts were provided with this report. No failed-login write probes or deletion requests were sent to production during this work.

## Confirmed in source

- The Next.js configuration did not define the reported security headers.
- `/api/activity` accepted `AUTH_LOGIN_FAILED` without a session.
- The baseline schema and migration 018 also allowed anonymous INSERTs directly into `member_activity_logs`. An API-only throttle would leave that direct Supabase path open.

## Changes

- All responses receive `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, a permissions policy, and a restrictive CSP fallback.
- HTML receives a fresh script nonce and a nonce-based CSP from the proxy. Production script policy does not allow `unsafe-inline` or `unsafe-eval`. Browser API/WebSocket connections are scoped to the configured Supabase origin. External HTTPS images/media remain supported; inline styles remain allowed for the existing React charts/progress styles.
- Auth redirects retain their CSP and no-store headers. Cookie refresh preserves the forwarded request headers.
- Root layout rendering is dynamic so Next.js can attach request nonces to runtime/bootstrap scripts. HTML is private/no-store; this trades static/shared HTML caching for nonce protection. Static assets remain cacheable.
- `/api/activity` requires a session for all supported actions. It does not accept client-authored failed-authentication records, even from a signed-in caller. The browser helper no longer sends failed-login email telemetry. Supabase Auth logs remain the source for rejected sign-ins.
- Migration `027_close_anonymous_activity_writes.sql` revokes anonymous table INSERT, drops the old permissive policy, and adds a restrictive insertion policy. It preserves historical rows and normal authenticated activity. The restrictive policy also blocks anonymous inserts if a broad grant/permissive policy is accidentally restored.

## Deployment steps

1. Apply migration 027 in Supabase SQL Editor. Until applied, the direct database write path is not certified closed on the live project.
2. Deploy these application changes. A local passing build does not update the running Vercel deployment.
3. Check response headers on the actual production URL and test real sign-in, OAuth, recovery, Resources, task completion and admin flows. Migration 026 and live member-to-member RLS isolation remain separate verification items.

## Reported probe cleanup

No row was deleted automatically. A database owner can first inspect the reported probe:

```sql
SELECT id, created_at
FROM public.member_activity_logs
WHERE action = 'AUTH_LOGIN_FAILED'
  AND metadata->>'email' = 'probe@example.test';
```

Confirm the matching ID and timestamp against the original probe before deleting only that confirmed test record. Do not remove unrelated authentication history.

## Verification

The automated suite includes isolated API tests proving unauthenticated failed-login requests cannot insert rows, signed-in activity remains scoped, and disabled profiles cannot write. PostgreSQL tests exercise migration 027 against actual RLS/privileges, preserved history, repeat application, and accidental grant restoration. Browser checks verify headers on public pages, protected redirects and API errors, unique/noncacheable nonces, working hydration, and blocking of untrusted inline scripts.

Final local results: **126 unit/SQL tests passed, none skipped; 48 browser checks passed** across Chromium, WebKit, and 360px/768px viewports. The production build, TypeScript, zero-warning lint, and secret scan passed. An initial database-test process exhausted memory while the build was running; the complete post-build test rerun passed.

Live authenticated flows and the current production migration state remain unverified until the owner completes the deployment steps above. These changes have not been pushed or deployed by this follow-up.
