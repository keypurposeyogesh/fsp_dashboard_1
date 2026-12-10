-- ---------------------------------------------------------------------------
-- 033: the community as a digest of days.
--
-- 032 made the community readable day by day, but one busy day still filled
-- the whole page: twenty-five reflections on Day 1 and you never saw Day 2.
--
-- get_challenge_community_digest() returns a run of days, each with only its
-- newest few reflections and the number it actually holds. Ten days fit on a
-- screen instead of one, and "Show all 25" opens that day on its own page
-- (which is served by get_challenge_community with p_day, already in 032).
--
--   [ { "day_number": 1, "day_total": 25, "posts": [ newest, next ] },
--     { "day_number": 2, "day_total": 4,  "posts": [ newest, next ] }, ... ]
--
-- Days climb, so p_after_day pages forward through them: ask for the days
-- after 10 and you get 11 onward. Paging on the day number, not on a row
-- offset, means a reflection posted while someone reads cannot shift a day
-- onto two pages.
--
-- Visibility is unchanged and is spelled out once, in the same shape 032
-- uses: only shared reflections, only from active FSP-30DC enrollments of
-- active members.
-- ---------------------------------------------------------------------------
BEGIN;

CREATE OR REPLACE FUNCTION public.get_challenge_community_digest(
  p_days      integer DEFAULT 10,
  p_after_day integer DEFAULT NULL,
  p_per_day   integer DEFAULT 2
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id = auth.uid() AND is_active) THEN
    RAISE EXCEPTION 'Please sign in with an active account.' USING ERRCODE = '42501';
  END IF;

  IF p_days IS NULL OR p_days < 1 OR p_days > 30
     OR p_per_day IS NULL OR p_per_day < 1 OR p_per_day > 10
     OR (p_after_day IS NOT NULL AND p_after_day NOT BETWEEN 1 AND 30) THEN
    RAISE EXCEPTION 'Invalid digest page.' USING ERRCODE = '22023';
  END IF;

  WITH visible AS (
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
      AND (p_after_day IS NULL OR t.day_number > p_after_day)
  ), ranked AS (
    -- Newest first inside each day, and the day's real size alongside it.
    -- Both are computed over every visible row, so cutting to p_per_day
    -- below cannot make a day look smaller than it is.
    SELECT v.*,
           row_number() OVER (PARTITION BY v.day_number ORDER BY v.created_at DESC, v.post_id DESC) AS rank,
           count(*)    OVER (PARTITION BY v.day_number)::integer AS day_total
    FROM visible v
  ), days AS (
    -- The run of days this page covers, chosen before any post is dropped.
    SELECT DISTINCT day_number, day_total FROM ranked ORDER BY day_number LIMIT p_days
  )
  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'day_number', d.day_number,
      'day_total',  d.day_total,
      'posts', (
        SELECT coalesce(jsonb_agg(to_jsonb(p) - 'rank' - 'day_total' ORDER BY p.rank), '[]'::jsonb)
        FROM ranked p WHERE p.day_number = d.day_number AND p.rank <= p_per_day
      ))
    ORDER BY d.day_number), '[]'::jsonb)
  INTO v_result
  FROM days d;

  RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.get_challenge_community_digest(integer,integer,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_challenge_community_digest(integer,integer,integer) TO authenticated;

NOTIFY pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- Prove it before committing.
-- ---------------------------------------------------------------------------
DO $check$
BEGIN
  IF to_regprocedure('public.get_challenge_community_digest(integer,integer,integer)') IS NULL THEN
    RAISE EXCEPTION 'get_challenge_community_digest() was not created.';
  END IF;
  -- The day page it links to is served by 032's function.
  IF to_regprocedure('public.get_challenge_community(integer,timestamptz,uuid,integer,text,integer)') IS NULL THEN
    RAISE EXCEPTION 'Run 032_community_by_day.sql first: the digest links to the day page it serves.';
  END IF;
  RAISE NOTICE '033: the community reads as a digest of days.';
END
$check$;

COMMIT;
