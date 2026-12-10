-- ---------------------------------------------------------------------------
-- 029: a six-month membership term, applied by every path that grants one.
--
-- Three separate RPCs decided how long a membership lasted, and two of them
-- hard-coded one year, so the Super Admin "Membership term" setting only ever
-- affected application approvals. This makes the setting the single authority
-- and moves the term to six months.
--
-- Existing memberships are deliberately left alone. Nobody loses time they
-- have already been given; the new term applies to approvals, payments and
-- renewals from here on. No membership row is read or written by this file.
--
-- Transactional and safe to run again: the functions are rewritten from what
-- is deployed, and a second run finds the work already done and skips it.
-- ---------------------------------------------------------------------------
BEGIN;

-- ---------------------------------------------------------------------------
-- The term, in one place.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.membership_term_months()
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  -- Clamped to the same 1-60 range the Super Admin form accepts, so a bad
  -- stored value can never produce a membership that ends in the past.
  SELECT greatest(1, least(60, coalesce(
    (SELECT (value->>'months')::int FROM public.app_settings WHERE key = 'membership_term_months'),
    6)));
$$;
REVOKE ALL ON FUNCTION public.membership_term_months() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.membership_term_months() TO authenticated;

-- Set the term to six months, but never overwrite a value an administrator
-- has deliberately chosen since: only the old 12-month default is replaced.
INSERT INTO public.app_settings (key, value)
VALUES ('membership_term_months', '{"months": 6}')
ON CONFLICT (key) DO UPDATE
  SET value = '{"months": 6}'::jsonb
  WHERE public.app_settings.value->>'months' = '12';

-- ---------------------------------------------------------------------------
-- Rewrite the granting functions to read the setting.
--
-- Each is rebuilt from the definition actually deployed, so whatever else has
-- changed in it is preserved and only the term is touched. A function that
-- matches no expected pattern aborts the migration rather than being left
-- quietly on a one-year term.
-- ---------------------------------------------------------------------------
DO $do$
DECLARE
  target   record;
  original text;
  patched  text;
  changed  int := 0;
  skipped  int := 0;
BEGIN
  FOR target IN
    SELECT p.oid, p.proname
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('review_application', 'review_enrollment_payment', 'admin_save_membership')
  LOOP
    original := pg_get_functiondef(target.oid);

    IF original LIKE '%membership_term_months()%' THEN
      skipped := skipped + 1;
      CONTINUE;  -- already reads the setting; nothing to do
    END IF;

    patched := original;
    -- 008 and 020: a hard-coded year.
    patched := replace(patched, 'interval ''1 year''', 'make_interval(months => public.membership_term_months())');
    -- 005: read the setting, but fall back to twelve months.
    patched := replace(patched, 'COALESCE((value->>''months'')::int, 12)', 'public.membership_term_months()');
    patched := replace(patched, 'COALESCE(v_months, 12)', 'public.membership_term_months()');
    -- The member is told the length; it must match what they were given.
    patched := replace(patched,
      '''Your qualifying course payment has activated your one-year FSP membership.''',
      '''Your qualifying course payment has activated your '' || public.membership_term_months() || ''-month FSP membership.''');

    IF patched = original THEN
      RAISE EXCEPTION
        'public.%() does not set a membership term in any form this migration recognises; review it by hand rather than leaving it on a one-year term.',
        target.proname;
    END IF;

    EXECUTE patched;
    changed := changed + 1;
  END LOOP;

  IF changed + skipped < 3 THEN
    RAISE EXCEPTION 'Expected three membership functions, found %. Run migrations 005, 008 and 020 first.', changed + skipped;
  END IF;

  RAISE NOTICE '029: % function(s) moved to the shared term, % already using it.', changed, skipped;
END
$do$;

-- ---------------------------------------------------------------------------
-- Prove it before committing: every path must now agree with the setting.
-- ---------------------------------------------------------------------------
DO $check$
DECLARE
  stale text;
BEGIN
  SELECT string_agg(p.proname, ', ')
  INTO stale
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname IN ('review_application', 'review_enrollment_payment', 'admin_save_membership')
    AND pg_get_functiondef(p.oid) NOT LIKE '%membership_term_months()%';

  IF stale IS NOT NULL THEN
    RAISE EXCEPTION 'These still set their own membership term: %', stale;
  END IF;
END
$check$;

NOTIFY pgrst, 'reload schema';
COMMIT;
