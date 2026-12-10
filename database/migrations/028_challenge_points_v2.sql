-- Requires 022, 023 and 024. Replaces the flat 100-points-per-task model with
-- a staged one, adds a missed-day penalty, records milestone confirmations in
-- an auditable ledger, and gates task completion on a complete profile.
--
--   tasks  1-10    50 points each  ->   500   confirmed at task 10
--   tasks 11-20    50 points each  ->   500   confirmed at task 20
--   tasks 21-30   100 points each  -> 1,000   confirmed at task 30, redeemable
--                          total   = 2,000
--
-- Every India-time day inside the 40-day window that passes with no saved task
-- deducts 50 points. The net balance is allowed to go negative so a member can
-- see the real cost of stopping; the redeemable balance still floors at zero
-- and stays locked until all 30 tasks are saved.
BEGIN;

-- ---------------------------------------------------------------------------
-- Points schedule. One definition, used by display, the ledger and redemption.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.challenge_task_points(p_day integer)
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path=public AS $$
  SELECT CASE
    WHEN p_day BETWEEN 1 AND 20 THEN 50
    WHEN p_day BETWEEN 21 AND 30 THEN 100
    ELSE 0 END;
$$;
COMMENT ON FUNCTION public.challenge_task_points(integer) IS
  'Points for one challenge task day: 50 for days 1-20, 100 for days 21-30.';

-- Cumulative points confirmed once a milestone is reached. Tasks can only be
-- saved in order (complete_daily_task), so a count implies which days are done.
CREATE OR REPLACE FUNCTION public.challenge_confirmed_points(p_count integer)
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path=public AS $$
  SELECT CASE
    WHEN coalesce(p_count,0) >= 30 THEN 2000
    WHEN p_count >= 20 THEN 1000
    WHEN p_count >= 10 THEN 500
    ELSE 0 END;
$$;

CREATE OR REPLACE FUNCTION public.challenge_penalty_per_day() RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path=public AS $$ SELECT 50 $$;

-- ---------------------------------------------------------------------------
-- Milestone ledger. The balance is always recomputed from saved completions;
-- this table exists so an admin can see WHEN 500 / 1,000 / 2,000 points were
-- confirmed, and so the confirmation is auditable rather than inferred.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.challenge_point_confirmations (
  enrollment_id uuid NOT NULL REFERENCES public.offering_enrollments(id),
  milestone integer NOT NULL CHECK(milestone IN (10,20,30)),
  points integer NOT NULL CHECK(points BETWEEN 1 AND 2000),
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(enrollment_id,milestone)
);
ALTER TABLE public.challenge_point_confirmations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.challenge_point_confirmations FROM PUBLIC, anon, authenticated;

-- Existing members keep the milestones they have already earned, timed from the
-- task that crossed each one rather than from this migration.
INSERT INTO public.challenge_point_confirmations(enrollment_id,milestone,points,confirmed_at)
SELECT c.enrollment_id, m.milestone, public.challenge_confirmed_points(m.milestone), c.completed_at
FROM (VALUES(10),(20),(30)) AS m(milestone)
CROSS JOIN LATERAL (
  SELECT x.enrollment_id, x.completed_at,
         row_number() OVER (PARTITION BY x.enrollment_id ORDER BY t.day_number) AS n
  FROM public.offering_task_completions x
  JOIN public.offering_daily_tasks t ON t.id=x.task_id AND t.day_number BETWEEN 1 AND 30
  JOIN public.offerings o ON o.id=t.offering_id AND o.code='FSP-30DC'
) c
WHERE c.n = m.milestone
ON CONFLICT(enrollment_id,milestone) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Profile completeness. Mirrors the required fields in src/lib/profile.ts.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.profile_is_complete(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
  SELECT EXISTS(
    SELECT 1 FROM public.members m
    WHERE m.user_id = p_user_id
      -- These four, and only these four, must be filled in. They mirror the
      -- fields marked required in src/lib/profile.ts; name, address and the
      -- rest are optional and are deliberately not checked here.
      AND btrim(coalesce(m.first_name,''))  <> ''
      AND btrim(coalesce(m.phone,''))       <> ''
      AND btrim(coalesce(m.avatar_url,''))  <> ''
      AND btrim(coalesce(m.occupation,''))  <> ''
  );
$$;
REVOKE ALL ON FUNCTION public.profile_is_complete(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.profile_is_complete(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- The balance. A pure function so display, the admin view and redemption can
-- never disagree about a member's points.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._challenge_points_values(
  p_count integer, p_earned integer, p_missed integer,
  p_finished timestamptz, p_deadline timestamptz, p_now timestamptz, p_redeemed integer
) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=public AS $$
  WITH v AS (
    SELECT least(30,greatest(0,coalesce(p_count,0)))      AS done,
           greatest(0,coalesce(p_earned,0))               AS earned,
           greatest(0,coalesce(p_missed,0))               AS missed,
           greatest(0,coalesce(p_redeemed,0))             AS redeemed
  ), t AS (
    SELECT v.*, public.challenge_confirmed_points(v.done) AS confirmed,
           v.missed * public.challenge_penalty_per_day()  AS penalty
    FROM v
  )
  SELECT jsonb_build_object(
    'completed_tasks',   t.done,
    'earned_points',     t.earned,
    'confirmed_points',  t.confirmed,
    'pending_points',    greatest(0, t.earned - t.confirmed),
    'missed_days',       t.missed,
    'penalty_points',    t.penalty,
    'net_points',        t.earned - t.penalty - t.redeemed,
    'redeemed_points',   t.redeemed,
    -- Confirmed points only unlock once every task is saved.
    'eligible_points',   CASE WHEN t.done = 30 THEN greatest(0, t.confirmed - t.penalty) ELSE 0 END,
    'redeemable_points', CASE WHEN t.done = 30 THEN greatest(0, t.confirmed - t.penalty - t.redeemed) ELSE 0 END,
    -- Legacy key: the admin redemption form and older clients read this.
    'available_points',  CASE WHEN t.done = 30 THEN greatest(0, t.confirmed - t.penalty - t.redeemed) ELSE 0 END,
    'next_milestone',    CASE WHEN t.done < 10 THEN 10 WHEN t.done < 20 THEN 20 WHEN t.done < 30 THEN 30 ELSE NULL END,
    'blocks', jsonb_build_array(
      jsonb_build_object('milestone',10,'from',1,'to',10,'per_task',50,'points',500,
        'completed',least(10,t.done),'confirmed',t.done>=10),
      jsonb_build_object('milestone',20,'from',11,'to',20,'per_task',50,'points',500,
        'completed',least(10,greatest(0,t.done-10)),'confirmed',t.done>=20),
      jsonb_build_object('milestone',30,'from',21,'to',30,'per_task',100,'points',1000,
        'completed',least(10,greatest(0,t.done-20)),'confirmed',t.done>=30)
    ),
    'on_time',      t.done = 30 AND p_finished IS NOT NULL AND p_finished < p_deadline,
    'window_open',  p_now < p_deadline,
    'completed_at', CASE WHEN t.done = 30 THEN p_finished ELSE NULL END
  ) FROM t;
$$;
REVOKE ALL ON FUNCTION public._challenge_points_values(integer,integer,integer,timestamptz,timestamptz,timestamptz,integer)
  FROM PUBLIC, anon, authenticated;

-- Missed India-time days inside the window, counted only for days that have
-- already ended. Penalties stop on the day the 30th task is saved and never
-- accrue past day 40.
CREATE OR REPLACE FUNCTION public._challenge_missed_days(
  p_started timestamptz, p_now timestamptz, p_count integer,
  p_finished timestamptz, p_completion_dates jsonb
) RETURNS integer LANGUAGE sql STABLE SET search_path=public AS $$
  WITH b AS (
    SELECT (p_started AT TIME ZONE 'Asia/Kolkata')::date AS first_day,
           least(
             ((p_now AT TIME ZONE 'Asia/Kolkata')::date - 1),
             (p_started AT TIME ZONE 'Asia/Kolkata')::date + 39,
             CASE WHEN coalesce(p_count,0) >= 30 AND p_finished IS NOT NULL
                  THEN (p_finished AT TIME ZONE 'Asia/Kolkata')::date
                  ELSE ((p_now AT TIME ZONE 'Asia/Kolkata')::date - 1) END
           ) AS last_day
  ), active AS (
    SELECT count(DISTINCT ((value #>> '{}')::timestamptz AT TIME ZONE 'Asia/Kolkata')::date) AS days
    FROM jsonb_array_elements(coalesce(p_completion_dates,'[]'::jsonb)) AS value, b
    WHERE ((value #>> '{}')::timestamptz AT TIME ZONE 'Asia/Kolkata')::date BETWEEN b.first_day AND b.last_day
  )
  SELECT greatest(0, greatest(0, (b.last_day - b.first_day) + 1) - coalesce(active.days,0))::integer
  FROM b LEFT JOIN active ON true;
$$;
REVOKE ALL ON FUNCTION public._challenge_missed_days(timestamptz,timestamptz,integer,timestamptz,jsonb)
  FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The read model. Same contract as 022 (a member sees their own rows, an admin
-- sees every active challenge), with the new points fields added.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_challenge_rewards(p_enrollment_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_now timestamptz := clock_timestamp(); v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=auth.uid() AND is_active) THEN
    RAISE EXCEPTION 'Please sign in with an active account.' USING ERRCODE='42501';
  END IF;
  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'enrollment_id',    e.id,
      'member_id',        m.id,
      'started_at',       w.started_at,
      'deadline_at',      w.deadline_at,
      'server_now',       v_now,
      'completion_dates', c.dates,
      'redemptions',      r.history,
      'confirmations',    f.history
    ) || public._challenge_points_values(
      c.total, c.points,
      public._challenge_missed_days(w.started_at, v_now, c.total, c.finished, c.dates),
      c.finished, w.deadline_at, v_now, r.total
    )
  ), '[]'::jsonb)
  INTO v_result
  FROM public.challenge_reward_windows w
  JOIN public.offering_enrollments e ON e.id=w.enrollment_id
  JOIN public.members m ON m.id=e.member_id
  CROSS JOIN LATERAL (
    SELECT count(*)::integer AS total,
           coalesce(sum(public.challenge_task_points(t.day_number)),0)::integer AS points,
           max(x.completed_at) AS finished,
           coalesce(jsonb_agg(x.completed_at ORDER BY x.completed_at),'[]'::jsonb) AS dates
    FROM public.offering_task_completions x
    JOIN public.offering_daily_tasks t ON t.id=x.task_id AND t.offering_id=e.offering_id AND t.day_number BETWEEN 1 AND 30
    WHERE x.enrollment_id=e.id
  ) c
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(points),0)::integer AS total,
           coalesce(jsonb_agg(jsonb_build_object('id',id,'points',points,'note',note,'created_at',created_at) ORDER BY created_at DESC),'[]'::jsonb) AS history
    FROM public.challenge_point_redemptions WHERE enrollment_id=e.id
  ) r
  CROSS JOIN LATERAL (
    SELECT coalesce(jsonb_agg(jsonb_build_object('milestone',milestone,'points',points,'confirmed_at',confirmed_at) ORDER BY milestone),'[]'::jsonb) AS history
    FROM public.challenge_point_confirmations WHERE enrollment_id=e.id
  ) f
  WHERE e.status='active' AND (m.user_id=auth.uid() OR public.is_admin())
    AND (p_enrollment_id IS NULL OR p_enrollment_id=e.id);
  RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.get_challenge_rewards(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_challenge_rewards(uuid) TO authenticated;

-- The 022 helper is superseded; drop it so nothing reads the old flat rate.
DROP FUNCTION IF EXISTS public._challenge_reward_values(integer,timestamptz,timestamptz,timestamptz,integer);

-- ---------------------------------------------------------------------------
-- Admin and super-admin overview: who holds points, and what they have done.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_challenge_points_overview()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_rows jsonb;
BEGIN
  IF NOT coalesce(public.is_admin(),false) OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=auth.uid() AND is_active) THEN
    RAISE EXCEPTION 'Administrator access required.' USING ERRCODE='42501';
  END IF;
  SELECT coalesce(jsonb_agg(entry ORDER BY (entry->>'net_points')::integer DESC, entry->>'name'), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT reward || jsonb_build_object(
      'member_id',      m.id,
      'member_number',  m.member_number,
      'name',           coalesce(nullif(btrim(coalesce(m.first_name,'') || ' ' || coalesce(m.last_name,'')),''), u.name, u.email, 'Member'),
      'email',          u.email,
      'is_active',      u.is_active,
      'offering_title', o.title,
      'last_task_at',   (SELECT max(completed_at) FROM public.offering_task_completions WHERE enrollment_id=e.id),
      'profile_complete', public.profile_is_complete(m.user_id)
    ) AS entry
    FROM jsonb_array_elements(public.get_challenge_rewards(NULL)) AS reward
    JOIN public.offering_enrollments e ON e.id = (reward->>'enrollment_id')::uuid
    JOIN public.members m ON m.id = e.member_id
    JOIN public.users u ON u.id = m.user_id
    JOIN public.offerings o ON o.id = e.offering_id
  ) s;
  RETURN v_rows;
END $$;
REVOKE ALL ON FUNCTION public.get_challenge_points_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_challenge_points_overview() TO authenticated;

-- ---------------------------------------------------------------------------
-- Redemption. Unchanged rules; the cap now comes from the staged balance.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.redeem_challenge_points(p_enrollment_id uuid,p_points integer,p_note text,p_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_summary jsonb; v_old public.challenge_point_redemptions;
BEGIN
  IF NOT coalesce(public.is_admin(),false) OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=auth.uid() AND is_active) THEN
    RAISE EXCEPTION 'Administrator access required.' USING ERRCODE='42501';
  END IF;
  IF p_request_id IS NULL OR p_points IS NULL OR p_points<1 OR p_points>3000
    OR p_note IS NULL OR char_length(btrim(p_note)) NOT BETWEEN 3 AND 1000 THEN
    RAISE EXCEPTION 'Enter valid points and a discount reference.' USING ERRCODE='22023';
  END IF;
  PERFORM 1 FROM public.challenge_reward_windows WHERE enrollment_id=p_enrollment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Challenge reward not found.' USING ERRCODE='P0002'; END IF;
  SELECT * INTO v_old FROM public.challenge_point_redemptions WHERE id=p_request_id;
  IF FOUND THEN
    IF v_old.enrollment_id<>p_enrollment_id OR v_old.points<>p_points OR v_old.note<>btrim(p_note) THEN
      RAISE EXCEPTION 'This request reference was already used for another redemption.' USING ERRCODE='22023';
    END IF;
    RETURN jsonb_build_object('success',true,'id',v_old.id,'duplicate',true);
  END IF;
  SELECT * INTO v_old FROM public.challenge_point_redemptions
    WHERE enrollment_id=p_enrollment_id AND lower(btrim(note))=lower(btrim(p_note));
  IF FOUND THEN
    IF v_old.points<>p_points THEN RAISE EXCEPTION 'This discount reference was already recorded with different points.' USING ERRCODE='22023'; END IF;
    RETURN jsonb_build_object('success',true,'id',v_old.id,'duplicate',true);
  END IF;
  v_summary := public.get_challenge_rewards(p_enrollment_id)->0;
  IF v_summary IS NULL OR p_points>(v_summary->>'redeemable_points')::integer THEN
    RAISE EXCEPTION 'Not enough redeemable points. All 30 tasks must be confirmed, and missed-day deductions reduce the balance.' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.challenge_point_redemptions(id,enrollment_id,points,note,redeemed_by)
  VALUES(p_request_id,p_enrollment_id,p_points,btrim(p_note),auth.uid());
  PERFORM public._audit('challenge discount recorded','offering_enrollments',p_enrollment_id,
    jsonb_build_object('redemption_id',p_request_id,'points',p_points,'reference',btrim(p_note)));
  RETURN jsonb_build_object('success',true,'id',p_request_id,'duplicate',false);
END $$;
REVOKE ALL ON FUNCTION public.redeem_challenge_points(uuid,integer,text,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_challenge_points(uuid,integer,text,uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- Completion: require a finished profile, then confirm milestones in the same
-- transaction that saves the task, so points and the ledger cannot drift.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.complete_daily_task(p_enrollment_id uuid,p_task_id uuid,p_reflection text,p_learning text,p_share boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE e public.offering_enrollments; next_task uuid; total integer; v_challenge boolean; v_post uuid;
        v_milestone integer; v_confirmed integer;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=auth.uid() AND is_active) THEN
    RAISE EXCEPTION 'Please sign in with an active account.' USING ERRCODE='42501';
  END IF;
  -- The dashboard blocks this too; enforced here so the gate cannot be skipped.
  IF NOT public.profile_is_complete(auth.uid()) THEN
    RAISE EXCEPTION 'Complete your member profile before saving a task.' USING ERRCODE='42501';
  END IF;
  SELECT x.* INTO e FROM public.offering_enrollments x JOIN public.members m ON m.id=x.member_id
    WHERE x.id=p_enrollment_id AND m.user_id=auth.uid() FOR UPDATE OF x;
  IF NOT FOUND OR e.status<>'active' THEN RAISE EXCEPTION 'An active course enrollment is required.' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.offering_daily_tasks WHERE id=p_task_id AND offering_id=e.offering_id) THEN
    RAISE EXCEPTION 'Task not found for this course.' USING ERRCODE='22023';
  END IF;
  SELECT code='FSP-30DC' INTO v_challenge FROM public.offerings WHERE id=e.offering_id;
  IF NOT EXISTS(SELECT 1 FROM public.offering_task_completions WHERE enrollment_id=e.id AND task_id=p_task_id) THEN
    IF v_challenge AND (p_reflection IS NULL OR char_length(btrim(p_reflection)) NOT BETWEEN 20 AND 2000
      OR (p_learning IS NOT NULL AND char_length(btrim(p_learning)) NOT BETWEEN 20 AND 2000) OR p_share IS NULL) THEN
      RAISE EXCEPTION 'Explain how you completed this task in 20 to 2,000 characters and choose community visibility.' USING ERRCODE='22023';
    END IF;
    SELECT t.id INTO next_task FROM public.offering_daily_tasks t WHERE t.offering_id=e.offering_id
      AND NOT EXISTS(SELECT 1 FROM public.offering_task_completions c WHERE c.enrollment_id=e.id AND c.task_id=t.id)
      ORDER BY t.day_number LIMIT 1;
    IF next_task IS DISTINCT FROM p_task_id THEN RAISE EXCEPTION 'Complete the current task before moving to the next task.' USING ERRCODE='22023'; END IF;
    INSERT INTO public.offering_task_completions(enrollment_id,task_id) VALUES(e.id,p_task_id);
    IF v_challenge THEN
      INSERT INTO public.challenge_task_reflections(enrollment_id,task_id,reflection,learning,shared)
      VALUES(e.id,p_task_id,btrim(p_reflection),btrim(p_learning),p_share) RETURNING id INTO v_post;
    END IF;
    PERFORM public._audit('daily task completed','offering_enrollments',e.id,
      jsonb_build_object('task_id',p_task_id,'reflection_id',v_post,'shared',coalesce(p_share,false)));
  END IF;
  SELECT count(*) INTO total FROM public.offering_task_completions c
    JOIN public.offering_daily_tasks t ON t.id=c.task_id AND t.day_number BETWEEN 1 AND 30
    WHERE c.enrollment_id=e.id;
  IF v_challenge AND total IN (10,20,30) THEN
    v_milestone := total;
    v_confirmed := public.challenge_confirmed_points(v_milestone);
    INSERT INTO public.challenge_point_confirmations(enrollment_id,milestone,points)
    VALUES(e.id,v_milestone,v_confirmed) ON CONFLICT(enrollment_id,milestone) DO NOTHING;
    IF FOUND THEN
      PERFORM public._audit('challenge points confirmed','offering_enrollments',e.id,
        jsonb_build_object('milestone',v_milestone,'confirmed_points',v_confirmed,
          'redeemable',v_milestone=30));
    END IF;
  END IF;
  RETURN jsonb_build_object('completed',total,'task_id',p_task_id,
    'milestone',v_milestone,'confirmed_points',public.challenge_confirmed_points(total));
END $$;
REVOKE ALL ON FUNCTION public.complete_daily_task(uuid,uuid,text,text,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_daily_task(uuid,uuid,text,text,boolean) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
