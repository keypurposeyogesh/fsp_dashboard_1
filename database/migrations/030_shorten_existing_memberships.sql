-- ---------------------------------------------------------------------------
-- 030: bring memberships already granted onto the six-month term.
--
-- 029 changed the term for every membership granted from then on. This file
-- applies it backwards: every active membership is recalculated as
--   end_date = start_date + public.membership_term_months()
--
-- THIS SHORTENS REAL MEMBERSHIPS, AND IT CANNOT BE UNDONE BY RE-RUNNING IT.
-- A member who started more than six months ago becomes expired the moment
-- this commits, and loses access to the dashboard. Read the preview below and
-- know what it will do before you run it.
--
-- To see the effect first, without changing anything, run only this:
--
--   SELECT m.member_number, ms.start_date, ms.end_date AS now_ends,
--          (ms.start_date + make_interval(months => public.membership_term_months()))::date AS would_end,
--          CASE WHEN (ms.start_date + make_interval(months => public.membership_term_months()))::date < CURRENT_DATE
--               THEN 'EXPIRES IMMEDIATELY' ELSE 'shortened' END AS effect
--   FROM public.memberships ms JOIN public.members m ON m.id = ms.member_id
--   WHERE ms.status = 'active' AND ms.start_date IS NOT NULL AND ms.end_date IS NOT NULL
--   ORDER BY would_end;
--
-- What it deliberately leaves alone:
--   * memberships that are not active (expired, cancelled, pending, suspended)
--   * open-ended memberships, where end_date IS NULL: those were granted with
--     no expiry on purpose, and a term must not invent one
--   * any membership already ending on or before the calculated date, so a
--     term is never extended and a second run changes nothing
--
-- Every change is written to audit_logs with the old and new dates.
-- Requires 029. Transactional: either all of it applies, or none of it.
-- ---------------------------------------------------------------------------
BEGIN;

DO $do$
DECLARE
  shortened int := 0;
  expired   int := 0;
BEGIN
  IF to_regprocedure('public.membership_term_months()') IS NULL THEN
    RAISE EXCEPTION 'Run 029_membership_term_six_months.sql first: there is no agreed term to apply.';
  END IF;

  -- Record what each row looked like before, so the audit entry is truthful.
  CREATE TEMP TABLE _retermed ON COMMIT DROP AS
  SELECT ms.id,
         ms.member_id,
         ms.start_date,
         ms.end_date AS old_end,
         ms.status::text AS old_status,
         (ms.start_date + make_interval(months => public.membership_term_months()))::date AS new_end
  FROM public.memberships ms
  WHERE ms.status = 'active'
    AND ms.start_date IS NOT NULL
    AND ms.end_date IS NOT NULL
    AND ms.end_date > (ms.start_date + make_interval(months => public.membership_term_months()))::date;

  UPDATE public.memberships ms
     SET end_date   = r.new_end,
         -- 'active' with a past end date already reads as expired everywhere
         -- (membership_effective_status), but store it so reports agree.
         status     = CASE WHEN r.new_end < CURRENT_DATE THEN 'expired'::public.membership_status
                           ELSE ms.status END,
         updated_at = now(),
         updated_by = auth.uid()
    FROM _retermed r
   WHERE ms.id = r.id;

  SELECT count(*) FILTER (WHERE new_end >= CURRENT_DATE),
         count(*) FILTER (WHERE new_end <  CURRENT_DATE)
    INTO shortened, expired
    FROM _retermed;

  PERFORM public._audit(
    'MEMBERSHIP_UPDATED', 'memberships', r.id,
    jsonb_build_object(
      'reason',    'Membership term shortened to ' || public.membership_term_months() || ' months (migration 030)',
      'old_value', jsonb_build_object('end_date', r.old_end,  'status', r.old_status),
      'new_value', jsonb_build_object('end_date', r.new_end,
                                      'status', CASE WHEN r.new_end < CURRENT_DATE THEN 'expired' ELSE r.old_status END),
      'member_id', r.member_id))
  FROM _retermed r;

  RAISE NOTICE '030: % membership(s) shortened, % of them now expired.', shortened + expired, expired;
END
$do$;

-- ---------------------------------------------------------------------------
-- Prove it before committing.
-- ---------------------------------------------------------------------------
DO $check$
DECLARE
  wrong int;
BEGIN
  -- No active membership may still outlast the term. Rows this file left
  -- alone on purpose (cancelled, pending, suspended, open-ended) are not
  -- active, so they are not caught here.
  SELECT count(*) INTO wrong
  FROM public.memberships
  WHERE status = 'active'
    AND start_date IS NOT NULL AND end_date IS NOT NULL
    AND end_date > (start_date + make_interval(months => public.membership_term_months()))::date;

  IF wrong > 0 THEN
    RAISE EXCEPTION '% active membership(s) still run longer than the term.', wrong;
  END IF;
END
$check$;

COMMIT;
