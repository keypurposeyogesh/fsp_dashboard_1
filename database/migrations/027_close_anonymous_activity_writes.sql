-- Failed sign-ins are recorded by Supabase Auth, never trusted client telemetry.
-- Keep historical records and authenticated application activity intact.
BEGIN;
ALTER TABLE public.member_activity_logs ENABLE ROW LEVEL SECURITY;
REVOKE INSERT ON public.member_activity_logs FROM PUBLIC,anon;
DROP POLICY IF EXISTS "Allow anonymous failed login logs" ON public.member_activity_logs;
DROP POLICY IF EXISTS block_untrusted_failed_login_activity ON public.member_activity_logs;
CREATE POLICY block_untrusted_failed_login_activity ON public.member_activity_logs
  AS RESTRICTIVE FOR INSERT TO anon,authenticated
  WITH CHECK (auth.uid() IS NOT NULL AND action <> 'AUTH_LOGIN_FAILED');
NOTIFY pgrst,'reload schema';
COMMIT;
