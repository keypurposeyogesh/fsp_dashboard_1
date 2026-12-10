-- ---------------------------------------------------------------------------
-- 032: read the community by challenge day, not only by clock time.
--
-- 023 served one newest-first feed. That answers "what happened recently"; it
-- does not answer "how did everyone handle Day 4", which is the question a
-- member on Day 4 is actually asking.
--
-- get_challenge_community() gains two things:
--   p_day   - show one day only (1-30), or NULL for every day
--   p_order - 'day'    : Day 1 first, and inside a day the earliest first,
--                        so the page reads as a journal
--             'latest' : the existing newest-first feed, unchanged
--
-- Paging stays keyset, never OFFSET, so a post written while someone reads
-- cannot push a row onto two pages. The key matches the order:
--   'latest' -> (created_at, id) descending
--   'day'    -> (day_number, created_at, id) ascending
--
-- The 3-argument function is dropped and replaced rather than overloaded:
-- two functions of the same name would make the PostgREST call ambiguous.
-- Existing callers pass p_limit/p_before/p_before_id by name and keep working,
-- because the new arguments default to the old behaviour.
--
-- Each post also carries day_total: how many reflections that day holds in
-- all. A heading can then say "20 of 57" instead of counting its own page.
--
-- Visibility is unchanged: only shared reflections, only from active FSP-30DC
-- enrollments of active members.
-- ---------------------------------------------------------------------------
BEGIN;

DROP FUNCTION IF EXISTS public.get_challenge_community(integer, timestamptz, uuid);
-- An earlier draft of this file added a per-day post count for a day-number
-- picker. The picker was dropped, so the function goes with it rather than
-- sitting in the schema with nothing calling it.
DROP FUNCTION IF EXISTS public.get_challenge_community_days();

CREATE OR REPLACE FUNCTION public.get_challenge_community(
  p_limit      integer     DEFAULT 20,
  p_before     timestamptz DEFAULT NULL,
  p_before_id  uuid        DEFAULT NULL,
  p_day        integer     DEFAULT NULL,
  p_order      text        DEFAULT 'latest',
  p_cursor_day integer     DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_result jsonb; v_order text := lower(coalesce(p_order, 'latest'));
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id = auth.uid() AND is_active) THEN
    RAISE EXCEPTION 'Please sign in with an active account.' USING ERRCODE = '42501';
  END IF;

  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 50
     OR (p_before IS NULL) <> (p_before_id IS NULL)
     OR v_order NOT IN ('latest', 'day')
     OR (p_day IS NOT NULL AND p_day NOT BETWEEN 1 AND 30)
     -- Day order pages on (day, created_at, id); all three travel together.
     OR (v_order = 'day' AND p_before IS NOT NULL AND p_cursor_day IS NULL)
     OR (v_order = 'latest' AND p_cursor_day IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid feed page.' USING ERRCODE = '22023';
  END IF;

  WITH visible AS (
    -- Every reflection this reader is allowed to see. The visibility rules
    -- live here once, so the page and the per-day total can never disagree.
    SELECT r.id AS post_id,
           coalesce(nullif(btrim(concat_ws(' ', m.first_name, m.last_name)), ''), nullif(u.name, ''), 'FSP Member') AS author_name,
           t.day_number, t.title AS task_title, r.reflection, r.learning, r.created_at,
           (m.user_id = auth.uid() OR public.is_admin()) AS can_hide
    FROM public.challenge_task_reflections r
    JOIN public.offering_enrollments e ON e.id = r.enrollment_id AND e.status = 'active'
    JOIN public.offerings o ON o.id = e.offering_id AND o.code = 'FSP-30DC'
    JOIN public.members m ON m.id = e.member_id
    JOIN public.users u ON u.id = m.user_id AND u.is_active
    JOIN public.offering_daily_tasks t ON t.id = r.task_id AND t.offering_id = e.offering_id
    WHERE r.shared
      AND (p_day IS NULL OR t.day_number = p_day)
  ), counted AS (
    -- How many reflections that day holds in total, counted BEFORE the page
    -- is cut. A day with 57 reflections says 57 on every page of it, instead
    -- of each page claiming the day holds only the twenty it happens to show.
    SELECT v.*, count(*) OVER (PARTITION BY v.day_number)::integer AS day_total
    FROM visible v
  )
  SELECT coalesce(jsonb_agg(to_jsonb(posts) ORDER BY sort_day, sort_at, sort_id), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT c.post_id, c.author_name, c.day_number, c.task_title, c.reflection,
           c.learning, c.created_at, c.can_hide, c.day_total,
           -- One ordering expression for both modes, so the rows come back in
           -- the same order they were selected in.
           CASE WHEN v_order = 'day' THEN c.day_number ELSE 0 END                        AS sort_day,
           CASE WHEN v_order = 'day' THEN c.created_at ELSE '-infinity'::timestamptz END AS sort_at,
           CASE WHEN v_order = 'day' THEN c.post_id ELSE NULL END                        AS sort_id
    FROM counted c
    WHERE p_before IS NULL
       OR (v_order = 'latest' AND (c.created_at, c.post_id) < (p_before, p_before_id))
       OR (v_order = 'day'    AND (c.day_number, c.created_at, c.post_id) > (p_cursor_day, p_before, p_before_id))
    ORDER BY
      CASE WHEN v_order = 'day' THEN c.day_number END ASC,
      CASE WHEN v_order = 'day' THEN c.created_at END ASC,
      CASE WHEN v_order = 'day' THEN c.post_id END ASC,
      CASE WHEN v_order = 'latest' THEN c.created_at END DESC,
      CASE WHEN v_order = 'latest' THEN c.post_id END DESC
    LIMIT p_limit
  ) posts;

  RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.get_challenge_community(integer,timestamptz,uuid,integer,text,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_challenge_community(integer,timestamptz,uuid,integer,text,integer) TO authenticated;

NOTIFY pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- Prove it before committing.
-- ---------------------------------------------------------------------------
DO $check$
BEGIN
  -- Exactly one get_challenge_community, or PostgREST cannot choose.
  IF (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'get_challenge_community') <> 1 THEN
    RAISE EXCEPTION 'get_challenge_community is overloaded; the PostgREST call would be ambiguous.';
  END IF;
  IF to_regprocedure('public.get_challenge_community_days()') IS NOT NULL THEN
    RAISE EXCEPTION 'get_challenge_community_days() should have been dropped.';
  END IF;
  RAISE NOTICE '032: the community can be read day by day.';
END
$check$;

COMMIT;
