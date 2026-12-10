-- ---------------------------------------------------------------------------
-- 031: the real FSP 30-day task plan.
--
-- 016 seeded thirty placeholder tasks. This replaces their wording with the
-- plan FSP actually runs: "FSP - 30 Days | 30-Minute Daily Task Plan".
--
-- It UPDATES the existing rows rather than deleting and re-inserting them.
-- offering_task_completions references offering_daily_tasks(id), so replacing
-- the rows would either fail on the foreign key or silently detach every
-- member's saved progress. Day numbers and ids are untouched: a member who
-- has saved days 1-5 still has days 1-5 saved, now against the real wording.
--
-- The title no longer repeats "Day N": every screen that shows a task already
-- shows the day number beside it ("UP NEXT - DAY 7", the "Day 7" badge), so
-- the stored prefix read as "Day 7 / Day 7: ...".
--
-- Safe to re-run. Transactional.
-- ---------------------------------------------------------------------------
BEGIN;

INSERT INTO public.offering_daily_tasks(offering_id, day_number, title, instructions)
SELECT o.id, s.day_number, s.title, s.instructions
FROM public.offerings o
CROSS JOIN (VALUES

-- ---- Week 1: identity, self-awareness and energy ----
(1, 'Your facilitator identity',
 E'Write your one-line facilitator identity.\n\nWrite 5 lines on why you chose facilitation (Soft Skills training) as a career.'),

(2, 'Skills you have, skills you need',
 E'List 3 facilitation skills you already have.\n\nList 3 facilitation skills you need to improve in the next 6 months.'),

(3, 'One-minute self-introduction video',
 E'Record a 1-minute self-introduction video.\n\nWatch it and write one improvement point.'),

(4, 'Advice giver or facilitator?',
 E'List 3 situations where you acted as an advice giver instead of a facilitator.\n\nWrite how you would respond as a facilitator if the same situation happens again.'),

(5, 'Manage your facilitator energy',
 E'Answer the following:\n\n1. What do I need to do before a session to maintain my energy?\n2. What do I need to do during a session to manage my energy?\n3. What do I need to do after a session to recharge?'),

-- Days 6, 7 and 10 rate the member against an FSP model taught in the live
-- session. The model's own letters are deliberately not spelled out here: the
-- session owns that, and inventing it on screen would teach the wrong thing.
-- What the task does say is exactly what to produce.
(6, 'Rate yourself: BEST',
 E'Rate yourself against the BEST model from your FSP session.\n\n1. Give yourself a score for each letter of BEST.\n2. For every letter, write one real example from a session you facilitated that explains the score you gave yourself.\n3. Take your two weakest letters and write one improvement action point for each - something you will actually do in your next session, not a general intention.\n\nSubmit the scores, the examples and the action points together.'),

(7, 'Rate yourself: COACH',
 E'Rate yourself against the COACH model from your FSP session.\n\n1. Give yourself a score for each letter of COACH.\n2. For every letter, write one real example that explains the score you gave yourself.\n3. Take your two weakest letters and write one improvement action point for each - something you will actually do in your next session.\n\nSubmit the scores, the examples and the action points together.'),

-- ---- Week 2: facilitation, communication and activities ----
(8, 'Write a letter to your future self',
 E'Write a letter to yourself, dated one year from today.\n\nCover:\n\n- The facilitator you intend to be by then\n- What you will have stopped doing\n- The one session you most want to have run\n\nKeep the letter somewhere you will find it. You will read it again on Day 30.'),

(9, 'Difficult participant situations',
 E'For each situation below, write the situation as you have seen it, then write your facilitator-style response.\n\nSituation 1 - The dominating participant, the "I already know this" voice\nSituation 2 - The participant who keeps checking their mobile\nSituation 3 - The participant who joins late'),

(10, 'Rate yourself: IDEEA',
 E'Rate yourself against the IDEEA model from your FSP session.\n\n1. Give yourself a score for each letter of IDEEA.\n2. For every letter, write one real example that explains the score you gave yourself.\n3. Take your two weakest letters and write one improvement action point for each - something you will actually do in your next session.\n\nSubmit the scores, the examples and the action points together.'),

(11, 'Connect an activity to the workplace',
 E'Using the same activity, connect it to workplace scenarios.\n\nWrite 5 connections with examples.\n\nIf you are a technical trainer, do not worry if you do not use team-building games. Even a simple instruction-based activity counts.'),

(12, 'Find 5 new activities',
 E'List 5 new team-building or leadership activities from YouTube (not party games).\n\nIf you are a technical trainer, these do not have to be team-building games. They can be practical demonstrations, problem-solving challenges, case studies, simulations, hands-on learning exercises, safety activities, or quality improvement activities.'),

(13, 'Build a case study activity',
 E'Create one case study-based activity.\n\nWrite briefing and debriefing points.\n\nIf you are a technical trainer, base the case study on a real workplace problem, equipment issue, safety incident, quality concern, customer complaint, or process improvement.'),

(14, 'BAD: briefing and debriefing',
 E'Take the BAD structure from your FSP session and apply it to one activity you run.\n\n1. Write 3 briefing points - word for word, what you say to the group before the activity starts.\n2. Write 3 debriefing points - the questions you ask once it ends.\n\nWrite them as you would say them out loud, not as a summary of them.'),

-- ---- Week 3: profile, proposal and pitching ----
(15, 'Ten powerful debriefing questions',
 E'Create 10 powerful debriefing questions.\n\nWrite questions that make a participant think, not ones they can close with a yes or a no. Spread them across:\n\n- What actually happened in the activity\n- What it felt like while it was happening\n- What it means for their real work on Monday\n\nKeep the ten in one list you can carry into any session.'),

(16, 'Your training photo and video library',
 E'Create a photo folder.\n\nArrange 20 training photos and 20 training videos.'),

(17, 'One-page professional profile',
 E'Create your one-page professional profile. One page, no more.\n\nInclude:\n\n- Who you are and what you facilitate\n- The programs you offer\n- Your experience and credentials\n- A photograph, and how someone reaches you'),

(18, 'Detailed long-page profile',
 E'Create a detailed long-page profile with photos and video links.'),

(19, 'Refine your long-page profile',
 E'Refine and improve the long-page profile.\n\nCheck it with 3 members and note what they tell you.'),

(20, 'Write a training proposal',
 E'Identify one corporate challenge.\n\nCreate a training proposal for it - a 3-hour or a 1-day proposal.'),

(21, 'Study 5 profiles in your field',
 E'Identify 5 profiles in the same field.\n\nAnalyse their LinkedIn, Instagram and website.\n\nWrite 3 key learnings from each profile.'),

-- ---- Week 4: visibility, outreach and your roadmap ----
(22, 'LinkedIn profile optimisation',
 E'Optimise your LinkedIn profile. Work through it section by section:\n\n- Headline: what you facilitate, not just a job title\n- About: who you help, and what changes for them\n- Profile photo and banner\n- Featured: your profile and your videos\n- Experience: written as outcomes, not duties'),

(23, 'Create and schedule LinkedIn posts',
 E'Create 3 to 5 LinkedIn content posts using your photos (training and personal).\n\nSchedule all the posts.'),

(24, 'Share your content and ask for feedback',
 E'Share your LinkedIn content in 5 to 10 WhatsApp groups.\n\nAsk 3 members what they thought of your post.'),

(25, 'Create 2 reels',
 E'Create 2 reels with simple editing and post them in the group.'),

(26, 'Professional introduction video on YouTube',
 E'Create a professional introduction video about:\n\n- Who you are\n- What you do\n- What programs you offer\n- Your future vision\n\nUpload the video on YouTube.'),

(27, 'Build your bio link page',
 E'Attach the YouTube video link to your profile.\n\nCreate a bio link page and attach all your important links:\n\n- YouTube\n- LinkedIn\n- Facebook\n- Instagram\n- Website (if available)\n- Other professional links'),

(28, 'Send your profile and proposal to 5 people',
 E'Send your profile and proposal to at least 5 people from your known circle, HR contacts, friends, professional network, or business contacts.\n\nExplore opportunities to conduct a training program.'),

(29, 'Your 6-month facilitator roadmap',
 E'Create your 6-month Facilitator Roadmap.\n\nUse AI tools such as ChatGPT, Claude or Gemini if they help.\n\nClearly define your learning, branding, networking and business goals.'),

(30, 'Present your 30-day journey',
 E'Read the letter you wrote to yourself on Day 8.\n\nDiscuss your 30-day journey and roadmap with your accountability partner, and refine it.\n\nPrepare a final presentation (PPT or video) showcasing your 30-day challenge journey:\n\n- What you did\n- Before vs after\n- Key learnings\n- Achievements\n- Your next 6-month roadmap\n\nPresent your 30-Day Facilitator Growth Journey.')

) AS s(day_number, title, instructions)
WHERE o.code = 'FSP-30DC'
ON CONFLICT (offering_id, day_number) DO UPDATE
  SET title        = EXCLUDED.title,
      instructions = EXCLUDED.instructions;

-- ---------------------------------------------------------------------------
-- Prove it before committing.
-- ---------------------------------------------------------------------------
DO $check$
DECLARE
  v_offering uuid;
  v_days     int;
  v_stale    int;
BEGIN
  SELECT id INTO v_offering FROM public.offerings WHERE code = 'FSP-30DC';
  IF v_offering IS NULL THEN
    RAISE EXCEPTION 'The FSP-30DC offering does not exist. Apply the earlier migrations first.';
  END IF;

  SELECT count(*) INTO v_days
  FROM public.offering_daily_tasks WHERE offering_id = v_offering;
  IF v_days <> 30 THEN
    RAISE EXCEPTION 'Expected 30 daily tasks, found %.', v_days;
  END IF;

  -- Nothing from the 016 placeholder plan may survive, and no title may carry
  -- the old "Day N:" prefix the screens already supply.
  SELECT count(*) INTO v_stale
  FROM public.offering_daily_tasks
  WHERE offering_id = v_offering
    AND (title LIKE 'Day %:%'
      OR title IN ('Set your intention', 'Observe a group', 'Practice listening',
                   'Complete your reflection'));
  IF v_stale > 0 THEN
    RAISE EXCEPTION '% task(s) still carry the placeholder wording.', v_stale;
  END IF;

  RAISE NOTICE '031: 30 daily tasks now carry the real FSP plan. Saved progress untouched.';
END
$check$;

COMMIT;
